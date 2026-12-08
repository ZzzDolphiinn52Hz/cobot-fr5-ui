"""Phase 3.2 Supervised MoveJ, Out-of-Band Stop, and Stationary Verification tests (Fake SDK only)."""
from __future__ import annotations

import threading
import time
import types
import unittest
from unittest.mock import patch
import xmlrpc.client

from fastapi.testclient import TestClient

from backend.config import ROOT, is_physical_movej_unlocked, load_config
from backend.motion_manager import MotionError, MotionManager, PhysicalMotionBlockedError
from backend.motion_models import MotionRequestCreate
from backend.robot_service import RobotService
from drivers.fairino_sdk_driver import FairinoSDKDriver, SDKTransportError
from web_api.main import create_app


class _SupervisedFakeSDK:
    """Fake SDK supporting CNDE frame_cnt, SoftLimits, ForwardKin, MoveJ(blendT=0), and StopMove."""

    def __init__(self, initial_joints=None):
        self.joints = list(initial_joints or [10.0, -85.0, -90.0, -60.0, 90.0, -45.0])
        self.enabled = 1
        self.robot_state = 1
        self.motion_done = 1
        self.frame_cnt = 1
        self.movej_calls: list[dict] = []
        self.stop_calls: list[str] = []
        self.blocked_calls: list[str] = []
        self.movej_rc = 0
        self.stop_rc = 0
        self.auto_arrive = True

    def GetSDKVersion(self):
        return 0, ('SDK:V2.3.2-fake', 'Robot:V4.0.2-fake')

    def GetActualJointPosDegree(self, flag=1):
        return 0, list(self.joints)

    def GetActualTCPPose(self, flag=1):
        return 0, [-100.0, 350.0, 400.0, -90.0, 0.0, 45.0]

    def GetJointSoftLimitDeg(self, flag=1):
        # Return tighter soft limits on J1: [-170, 170]
        return 0, [-170.0, 170.0, -260.0, 80.0, -158.0, 158.0, -260.0, 80.0, -170.0, 170.0, -170.0, 170.0]

    def GetForwardKin(self, joint_pos):
        return 0, [-100.0, 350.0, 400.0, -90.0, 0.0, 45.0]

    def GetSafetyCode(self):
        return 0

    def GetRobotRealTimeState(self):
        self.frame_cnt = (self.frame_cnt + 1) % 255
        pkt = types.SimpleNamespace(
            frame_cnt=self.frame_cnt,
            program_state=1,
            robot_state=self.robot_state,
            robot_mode=1,
            rbtEnableState=self.enabled,
            motion_done=self.motion_done,
            EmergencyStop=0,
            collisionState=0,
            safety_stop0_state=0,
            safety_stop1_state=0,
            main_code=0,
            sub_code=0,
            tool=0,
            user=0,
            jt_cur_pos=list(self.joints),
            tl_cur_pos=[-100.0, 350.0, 400.0, -90.0, 0.0, 45.0],
            flange_cur_pos=[-100.0, 350.0, 400.0, -90.0, 0.0, 45.0],
            toolCoord=[0.0] * 6,
            wobjCoord=[0.0] * 6,
        )
        return 0, pkt

    def MoveJ(self, joint_pos, tool, user, vel=10.0, blendT=0.0):
        self.movej_calls.append({'joint_pos': list(joint_pos), 'tool': tool, 'user': user, 'vel': vel, 'blendT': blendT})
        if self.movej_rc != 0:
            return self.movej_rc
        if self.auto_arrive:
            self.joints = list(joint_pos)
            self.robot_state = 1
            self.motion_done = 1
        else:
            self.robot_state = 2
            self.motion_done = 0
        return 0

    def StopMove(self):
        self.stop_calls.append('StopMove')
        self.robot_state = 1
        self.motion_done = 1
        return self.stop_rc

    def StopMotion(self):
        self.stop_calls.append('StopMotion')
        return 0

    def MoveL(self, *a, **kw):
        self.blocked_calls.append('MoveL')
        raise AssertionError('MoveL MUST stay locked in Phase 3.2!')

    def StartJOG(self, *a, **kw):
        self.blocked_calls.append('StartJOG')
        raise AssertionError('StartJOG MUST stay locked in Phase 3.2!')

    def RobotEnable(self, *a, **kw):
        self.blocked_calls.append('RobotEnable')
        raise AssertionError('RobotEnable MUST stay locked in Phase 3.2!')

    def CloseRPC(self):
        return 0


class Phase32SupervisedMotionTests(unittest.TestCase):
    def test_default_config_keeps_physical_movej_locked_and_clamps_caps(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        self.assertTrue(cfg['read_only'])
        self.assertFalse(cfg['motion']['physical_movej_enabled'])
        self.assertEqual(cfg['motion']['max_step_deg'], 5.0)
        self.assertEqual(cfg['motion']['max_speed_pct'], 10.0)
        self.assertFalse(is_physical_movej_unlocked(cfg))

    def test_supervised_caps_require_stationary_check_step_speed_and_servo_enable(self):
        sdk = _SupervisedFakeSDK()
        drv = FairinoSDKDriver(
            '127.0.0.1',
            motion_config={'physical_movej_enabled': True, 'max_step_deg': 5.0, 'max_speed_pct': 10.0},
            read_only=False,
        )
        fake_mod = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: sdk))
        with patch.dict('sys.modules', {'fairino': fake_mod}):
            mm = MotionManager(
                physical_movej_enabled=True,
                require_stationary_check=True,
                max_step_deg=5.0,
                max_speed_pct=10.0,
            )
            svc = RobotService(drv, motion_manager=mm)
            svc.connect()

            # 1. Blocked until stationary verification completes
            with self.assertRaises(MotionError) as ctx_stat:
                svc.request_motion(
                    MotionRequestCreate(
                        command_type='move_j',
                        requested_speed_pct=5.0,
                        target={'joints_deg': [12.0, -85.0, -90.0, -60.0, 90.0, -45.0]},
                    )
                )
            self.assertIn('stationary_safety_verification', str(ctx_stat.exception))

            # Run stationary probe (checks CNDE liveliness, soft limits, ForwardKin, StopMove TCP 8080)
            report = svc.verify_stationary()
            self.assertTrue(report['verified'])
            self.assertTrue(report['stop_channel_ok'])
            self.assertEqual(report['cnde_liveliness'], 'cnde_frame_cnt_advancing')
            self.assertIsNotNone(report['controller_soft_limits_deg'])
            self.assertEqual(sdk.movej_calls, [])

            # 2. Step > 5.0 deg rejected
            with self.assertRaises(MotionError) as ctx_step:
                svc.request_motion(
                    MotionRequestCreate(
                        command_type='move_j',
                        requested_speed_pct=5.0,
                        target={'joints_deg': [18.0, -85.0, -90.0, -60.0, 90.0, -45.0]},
                    )
                )
            self.assertIn('supervised_step_delta_cap', str(ctx_step.exception))

            # 3. Speed > 10% rejected
            with self.assertRaises(MotionError) as ctx_spd:
                svc.request_motion(
                    MotionRequestCreate(
                        command_type='move_j',
                        requested_speed_pct=25.0,
                        target={'joints_deg': [12.0, -85.0, -90.0, -60.0, 90.0, -45.0]},
                    )
                )
            self.assertIn('speed_validity', str(ctx_spd.exception))

            # 4. Servo disabled rejected
            sdk.enabled = 0
            with self.assertRaises(MotionError) as ctx_srv:
                svc.request_motion(
                    MotionRequestCreate(
                        command_type='move_j',
                        requested_speed_pct=5.0,
                        target={'joints_deg': [12.0, -85.0, -90.0, -60.0, 90.0, -45.0]},
                    )
                )
            self.assertIn('servo_enable_state', str(ctx_srv.exception))
            sdk.enabled = 1

            # 5. Valid supervised micro-step MoveJ executes cleanly via non-blocking blendT=0.0
            req = svc.request_motion(
                MotionRequestCreate(
                    command_type='move_j',
                    requested_speed_pct=8.0,
                    target={'joints_deg': [13.0, -85.0, -90.0, -60.0, 90.0, -45.0]},
                )
            )
            self.assertEqual(req['lifecycle_state'], 'pending')
            self.assertEqual(sdk.movej_calls, [])  # Never executes before approval

            approved = svc.approve_motion(req['command_id'])
            self.assertEqual(len(sdk.movej_calls), 1)
            self.assertEqual(sdk.movej_calls[0]['blendT'], 0.0)
            self.assertEqual(approved['lifecycle_state'], 'completed')
            self.assertEqual(approved['actual_completion_state'], 'confirmed')
            self.assertEqual(sdk.blocked_calls, [])

    def test_out_of_band_stop_bypasses_locked_robot_service_rlock(self):
        sdk = _SupervisedFakeSDK()
        sdk.auto_arrive = False
        drv = FairinoSDKDriver(
            '127.0.0.1',
            motion_config={'physical_movej_enabled': True},
            read_only=False,
        )
        fake_mod = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: sdk))
        with patch.dict('sys.modules', {'fairino': fake_mod}):
            mm = MotionManager(physical_movej_enabled=True, require_stationary_check=False)
            svc = RobotService(drv, motion_manager=mm)
            svc.connect()
            cmd = svc.request_motion(
                MotionRequestCreate(
                    command_type='move_j',
                    requested_speed_pct=5.0,
                    target={'joints_deg': [12.0, -85.0, -90.0, -60.0, 90.0, -45.0]},
                )
            )
            svc.approve_motion(cmd['command_id'])

            # Simulate another thread holding RobotService.lock; OOB stop must still fire immediately!
            lock_held = threading.Event()
            release_lock = threading.Event()

            def _holder():
                with svc.lock:
                    lock_held.set()
                    release_lock.wait(timeout=2.0)

            t = threading.Thread(target=_holder, daemon=True)
            t.start()
            self.assertTrue(lock_held.wait(timeout=1.0))
            try:
                t0 = time.monotonic()
                stop_res = svc.stop_motion_oob()
                elapsed = time.monotonic() - t0
                self.assertLess(elapsed, 0.5)
                self.assertIn('StopMove', sdk.stop_calls)
                self.assertEqual(stop_res['lifecycle_state'], 'stop_requested')
            finally:
                release_lock.set()
                t.join(timeout=1.0)

    def test_rest_api_stationary_and_supervised_movej_vs_locked_fairino(self):
        sdk = _SupervisedFakeSDK()
        fake_mod = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: sdk))

        # Unlocked supervised config via FakeSDK
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        cfg['driver'] = 'fairino'
        cfg['read_only'] = False
        cfg['motion']['physical_movej_enabled'] = True
        cfg['app']['bridge_port'] = 0

        with patch.dict('sys.modules', {'fairino': fake_mod}):
            app = create_app(config=cfg, start_bridge=False)
            with TestClient(app) as client:
                sys_info = client.get('/api/v1/system/info').json()
                self.assertFalse(sys_info['read_only'])
                self.assertTrue(sys_info['physical_motion_enabled'])

                client.post('/api/v1/robot/connect')
                verify = client.post('/api/v1/motion/verify-stationary')
                self.assertEqual(verify.status_code, 200)
                self.assertTrue(verify.json()['report']['verified'])

                req = client.post(
                    '/api/v1/motion/requests',
                    json={
                        'command_type': 'move_j',
                        'requested_speed_pct': 8.0,
                        'target': {'joints_deg': [12.0, -85.0, -90.0, -60.0, 90.0, -45.0]},
                    },
                )
                self.assertEqual(req.status_code, 201)
                cmd_id = req.json()['command']['command_id']
                app_resp = client.post(f'/api/v1/motion/requests/{cmd_id}/approve')
                self.assertEqual(app_resp.status_code, 200)
                self.assertEqual(app_resp.json()['command']['lifecycle_state'], 'completed')

    def test_connect_rejects_silent_cnde_failure_and_recovers_on_retry(self):
        class _FakeCndeClient:
            def __init__(self, connected: bool):
                self._tcp_socket = object() if connected else None
                self.closed = False

            def close(self):
                self.closed = True
                self._tcp_socket = None
                return 0

        class _FakeRPCWrapper:
            def __init__(self, cnde_ok: bool):
                self.robot = xmlrpc.client.ServerProxy('http://127.0.0.1:20003')
                self.is_connect = cnde_ok
                self.reconnect_flag = False
                self._com_err_flag = [0]
                self._cnde_client = _FakeCndeClient(cnde_ok)
                self.stop_event = threading.Event()
                self.robot_state_pkg = types.SimpleNamespace(
                    frame_cnt=1 if cnde_ok else 0,
                    program_state=1 if cnde_ok else 0,
                    robot_state=1 if cnde_ok else 0,
                    robot_mode=0 if cnde_ok else 0,
                    rbtEnableState=1 if cnde_ok else 0,
                    motion_done=1 if cnde_ok else 0,
                    EmergencyStop=0,
                    collisionState=0,
                    safety_stop0_state=0,
                    safety_stop1_state=0,
                    main_code=0,
                    sub_code=0,
                    tool=0,
                    user=0,
                    jt_cur_pos=[10.0, -85.0, -90.0, -60.0, 90.0, -45.0] if cnde_ok else [0.0] * 6,
                    tl_cur_pos=[-100.0, 350.0, 400.0, -90.0, 0.0, 45.0] if cnde_ok else [0.0] * 6,
                )

            def GetSDKVersion(self):
                if not self.is_connect:
                    return -4
                return 0, ['SDK:V2.3.2', 'Robot:V4.0.2']

            def CloseRPC(self):
                # Mirror vendor @xmlrpc_timeout returning -4 when is_connect is False
                if not self.is_connect:
                    return -4
                self._cnde_client.close()
                return 0

        class _FakeBoundedProxy:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def GetActualJointPosDegree(self, flag=1):
                return [0, 10.0, -85.0, -90.0, -60.0, 90.0, -45.0]

            def GetActualTCPPose(self, flag=1):
                return [0, -100.0, 350.0, 400.0, -90.0, 0.0, 45.0]

        # 1. Both attempts fail CNDE silently -> must raise SDKTransportError and clean up
        created_fail: list[_FakeRPCWrapper] = []

        def _rpc_always_fail(ip, **kw):
            inst = _FakeRPCWrapper(cnde_ok=False)
            created_fail.append(inst)
            return inst

        fake_mod_fail = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=_rpc_always_fail))
        drv_fail = FairinoSDKDriver('192.0.2.1', read_only=False, motion_config={'physical_movej_enabled': True})
        with patch.dict('sys.modules', {'fairino': fake_mod_fail}), patch('drivers.fairino_sdk_driver.time.sleep'):
            with self.assertRaises(SDKTransportError) as ctx:
                drv_fail.connect()
        self.assertIn('20005', str(ctx.exception))
        self.assertIsNone(drv_fail.robot)
        self.assertEqual(len(created_fail), 2)
        self.assertTrue(all(inst.stop_event.is_set() for inst in created_fail))

        # 2. First attempt fails CNDE silently, second succeeds -> recovers cleanly
        attempts = {'n': 0}

        def _rpc_flaky(ip, **kw):
            attempts['n'] += 1
            return _FakeRPCWrapper(cnde_ok=attempts['n'] >= 2)

        fake_mod_ok = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=_rpc_flaky))
        drv_ok = FairinoSDKDriver('192.0.2.1', read_only=False, motion_config={'physical_movej_enabled': True})
        with (
            patch.dict('sys.modules', {'fairino': fake_mod_ok}),
            patch.object(drv_ok, '_new_bounded_proxy', return_value=_FakeBoundedProxy()),
            patch('drivers.fairino_sdk_driver.time.sleep'),
        ):
            drv_ok.connect()
            st = drv_ok.get_status(fast=True)
            self.assertTrue(st.connected)
            self.assertEqual(st.telemetry_source, 'cnde_cache')
            self.assertEqual(st.robot_state, 'stopped')
            self.assertTrue(st.enabled)
            self.assertEqual(st.sdk_version, 'SDK:V2.3.2')
            drv_ok.disconnect()
            self.assertIsNone(drv_ok.sdk_version)

    def test_verify_stationary_rejects_missing_cnde_realtime_state(self):
        class _XmlRpcOnlyFakeSDK(_SupervisedFakeSDK):
            def GetRobotRealTimeState(self):
                # Unpopulated CNDE packet -> robot_state/motion_complete/enabled all None
                return 0, types.SimpleNamespace(program_state=0, robot_state=0, year=0)

        sdk = _XmlRpcOnlyFakeSDK()
        drv = FairinoSDKDriver('127.0.0.1', read_only=False, motion_config={'physical_movej_enabled': True})
        drv.robot = sdk
        with self.assertRaises(RuntimeError) as ctx:
            drv.verify_stationary()
        self.assertIn('CNDE port 20005', str(ctx.exception))

    def test_movej_and_movel_default_to_controller_active_tool_and_workobject(self):
        class _ActiveToolFakeSDK(_SupervisedFakeSDK):
            def __init__(self):
                super().__init__()
                self.movel_calls: list[dict] = []

            def GetRobotRealTimeState(self):
                rc, pkt = super().GetRobotRealTimeState()
                pkt.tool = 1
                pkt.user = 2
                return rc, pkt

            def MoveL(self, desc_pos, tool, user, vel=20.0, blendR=0.0):
                self.movel_calls.append({'desc_pos': list(desc_pos), 'tool': tool, 'user': user, 'vel': vel})
                return 0

        sdk = _ActiveToolFakeSDK()
        drv = FairinoSDKDriver(
            '127.0.0.1',
            read_only=False,
            motion_config={'physical_movej_enabled': True, 'physical_movel_enabled': True},
        )
        drv.robot = sdk

        # When tool_id / workobject_id are omitted, driver must inherit active CNDE tool=1, user=2
        # so MoveJ/MoveL match controller GetForwardKin/GetInverseKin instead of triggering SDK error 154.
        rc_j = drv.move_joints([15.0, -85.0, -90.0, -60.0, 90.0, -45.0], speed_pct=10.0)
        self.assertEqual(rc_j, 0)
        self.assertEqual(sdk.movej_calls[-1]['tool'], 1)
        self.assertEqual(sdk.movej_calls[-1]['user'], 2)

        rc_l = drv.move_linear([-100.0, 350.0, 400.0, -90.0, 0.0, 45.0], speed_pct=10.0)
        self.assertEqual(rc_l, 0)
        self.assertEqual(sdk.movel_calls[-1]['tool'], 1)
        self.assertEqual(sdk.movel_calls[-1]['user'], 2)

        # Explicit tool_id=0 / workobject_id=0 still respected when explicitly provided.
        rc_explicit = drv.move_joints([16.0, -85.0, -90.0, -60.0, 90.0, -45.0], speed_pct=10.0, tool_id=0, workobject_id=0)
        self.assertEqual(rc_explicit, 0)
        self.assertEqual(sdk.movej_calls[-1]['tool'], 0)
        self.assertEqual(sdk.movej_calls[-1]['user'], 0)

    def test_cnde_rx_packet_counter_advances_controller_frame_when_frame_cnt_omitted(self):
        class _CndeClientWithParser:
            def __init__(self, pkg):
                self._tcp_socket = object()
                self._pkg = pkg

            def _parse_cnde_state_data(self, _data):
                self._pkg.robot_state = 1
                self._pkg.program_state = 1

            def close(self):
                self._tcp_socket = None
                return 0

        class _ZeroFrameCntRPC:
            def __init__(self):
                self.robot = xmlrpc.client.ServerProxy('http://127.0.0.1:20003')
                self.is_connect = True
                self.reconnect_flag = False
                self._com_err_flag = [0]
                self.stop_event = threading.Event()
                self.robot_state_pkg = types.SimpleNamespace(
                    frame_cnt=0,
                    program_state=1,
                    robot_state=1,
                    robot_mode=0,
                    rbtEnableState=1,
                    motion_done=1,
                    EmergencyStop=0,
                    collisionState=0,
                    safety_stop0_state=0,
                    safety_stop1_state=0,
                    main_code=0,
                    sub_code=0,
                    tool=1,
                    user=0,
                    jt_cur_pos=[10.0, -85.0, -90.0, -60.0, 90.0, -45.0],
                    tl_cur_pos=[-100.0, 350.0, 400.0, -90.0, 0.0, 45.0],
                )
                self._cnde_client = _CndeClientWithParser(self.robot_state_pkg)

            def GetSDKVersion(self):
                return 0, ['SDK:V2.3.2', 'Robot:V4.0.2']

            def CloseRPC(self):
                self._cnde_client.close()
                return 0

        class _FakeProxy:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def GetActualJointPosDegree(self, flag=1):
                return [0, 10.0, -85.0, -90.0, -60.0, 90.0, -45.0]

            def GetActualTCPPose(self, flag=1):
                return [0, -100.0, 350.0, 400.0, -90.0, 0.0, 45.0]

        rpc = _ZeroFrameCntRPC()
        fake_mod = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: rpc))
        drv = FairinoSDKDriver('192.0.2.1', read_only=False, motion_config={'physical_movej_enabled': True})

        with (
            patch.dict('sys.modules', {'fairino': fake_mod}),
            patch.object(drv, '_new_bounded_proxy', return_value=_FakeProxy()),
        ):
            drv.connect()
            # Simulate incoming CNDE packets from CNDERecvThread while frame_cnt remains 0
            rpc._cnde_client._parse_cnde_state_data(b'pkt1')
            st1 = drv.get_status(fast=True)
            rpc._cnde_client._parse_cnde_state_data(b'pkt2')
            st2 = drv.get_status(fast=True)
            self.assertEqual(st1.telemetry_source, 'cnde_cache')
            self.assertEqual(st1.controller_frame, 1)
            self.assertEqual(st2.controller_frame, 2)
            self.assertEqual(st2.controller_freshness, 'cnde_frame_cnt_advancing')

            # RobotService.reconcile_execution succeeds in a single operator click when CNDE advances
            mgr = MotionManager(robot_id='fr5_primary', physical_movej_enabled=True)
            svc = RobotService(drv, motion_manager=mgr)
            mgr.mark_execution_unknown()

            def _emit_packets():
                time.sleep(0.03)
                rpc._cnde_client._parse_cnde_state_data(b'pkt3')
                time.sleep(0.05)
                rpc._cnde_client._parse_cnde_state_data(b'pkt4')

            t = threading.Thread(target=_emit_packets, daemon=True)
            t.start()
            ownership = svc.reconcile_execution()
            t.join(timeout=1.0)
            self.assertFalse(ownership['execution_inhibited'])
            self.assertFalse(ownership['outcome_unknown'])
            drv.disconnect()


if __name__ == '__main__':
    unittest.main()

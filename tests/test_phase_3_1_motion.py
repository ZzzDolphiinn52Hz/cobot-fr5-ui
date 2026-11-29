"""Phase 3.1 Motion Control Foundation automated tests (Mock & Instrumented Fake SDK only)."""
from __future__ import annotations

import math
import time
import types
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.config import ROOT, load_config
from backend.motion_manager import (
    MotionConflictError,
    MotionError,
    MotionManager,
    PhysicalMotionBlockedError,
)
from backend.motion_models import MotionRequestCreate
from backend.robot_service import RobotService
from drivers.fairino_sdk_driver import FairinoSDKDriver
from drivers.mock_driver import MockDriver
from web_api.main import create_app


class _InstrumentedPhysicalSDK:
    """Fake SDK recording ANY accidental physical motion/enable/reset invocation."""

    def __init__(self):
        self.physical_calls: list[str] = []

    def GetSDKVersion(self):
        return 0, ('SDK:V2.3.2-fake', 'Robot:V4.0.2-fake')

    def GetActualJointPosDegree(self, flag=1):
        return 0, [10.0, -85.0, -90.0, -60.0, 90.0, -45.0]

    def GetActualTCPPose(self, flag=1):
        return 0, [-100.0, 350.0, 400.0, -90.0, 0.0, 45.0]

    def GetRobotRealTimeState(self):
        pkt = types.SimpleNamespace(
            program_state=1,
            robot_state=1,
            robot_mode=1,
            rbtEnableState=1,
            motion_done=1,
            EmergencyStop=0,
            collisionState=0,
            safety_stop0_state=0,
            safety_stop1_state=0,
            main_code=0,
            sub_code=0,
            tool=0,
            user=0,
            jt_cur_pos=[10.0, -85.0, -90.0, -60.0, 90.0, -45.0],
            tl_cur_pos=[-100.0, 350.0, 400.0, -90.0, 0.0, 45.0],
            flange_cur_pos=[-100.0, 350.0, 400.0, -90.0, 0.0, 45.0],
            toolCoord=[0.0] * 6,
            wobjCoord=[0.0] * 6,
        )
        return 0, pkt

    def MoveJ(self, *a, **kw):
        self.physical_calls.append('MoveJ')
        raise AssertionError('MoveJ MUST NEVER be called in Phase 3.1!')

    def MoveL(self, *a, **kw):
        self.physical_calls.append('MoveL')
        raise AssertionError('MoveL MUST NEVER be called in Phase 3.1!')

    def ServoJ(self, *a, **kw):
        self.physical_calls.append('ServoJ')
        raise AssertionError('ServoJ MUST NEVER be called in Phase 3.1!')

    def StartJOG(self, *a, **kw):
        self.physical_calls.append('StartJOG')
        raise AssertionError('StartJOG MUST NEVER be called in Phase 3.1!')

    def StopMotion(self, *a, **kw):
        self.physical_calls.append('StopMotion')
        raise AssertionError('StopMotion MUST NEVER be called in Phase 3.1!')

    def RobotEnable(self, *a, **kw):
        self.physical_calls.append('RobotEnable')
        raise AssertionError('RobotEnable MUST NEVER be called in Phase 3.1!')

    def ResetAllError(self, *a, **kw):
        self.physical_calls.append('ResetAllError')
        raise AssertionError('ResetAllError MUST NEVER be called in Phase 3.1!')

    def CloseRPC(self):
        return 0


class Phase31MotionFoundationTests(unittest.TestCase):
    def _mock_service(self, ttl=60.0, exec_timeout=5.0):
        drv = MockDriver([0, -30, 60, 0, 45, 0])
        drv.connect()
        mm = MotionManager(ttl_sec=ttl, execution_timeout_sec=exec_timeout)
        return drv, RobotService(drv, ttl=ttl, motion_manager=mm), mm

    def test_command_model_rejects_nan_infinity_and_invalid_inputs(self):
        with self.assertRaises(ValidationError):
            MotionRequestCreate(
                command_type='move_j',
                requested_speed_pct=20.0,
                target={'joints_deg': [0.0, float('nan'), 0.0, 0.0, 0.0, 0.0]},
            )
        with self.assertRaises(ValidationError):
            MotionRequestCreate(
                command_type='move_j',
                requested_speed_pct=float('inf'),
                target={'joints_deg': [0.0] * 6},
            )
        with self.assertRaises(ValidationError):
            MotionRequestCreate(
                command_type='move_j',
                requested_speed_pct=20.0,
                target={'joints_deg': [0.0, 1.0]},  # wrong length
            )
        with self.assertRaises(ValidationError):
            MotionRequestCreate(command_type='move_j', requested_speed_pct=0.0, target={'joints_deg': [0.0] * 6})

    def test_interlocks_block_out_of_bounds_stale_and_duplicate_commands(self):
        drv, svc, _ = self._mock_service()
        # Out of URDF limits
        req_oob = MotionRequestCreate(
            command_type='move_j',
            requested_speed_pct=25.0,
            target={'joints_deg': [250.0, 0.0, 0.0, 0.0, 0.0, 0.0]},
        )
        with self.assertRaises(MotionError) as ctx:
            svc.request_motion(req_oob)
        self.assertEqual(ctx.exception.code, 'interlock_rejected')

        # Exact same current joints -> duplicate guard
        req_same = MotionRequestCreate(
            command_type='move_j',
            requested_speed_pct=25.0,
            target={'joints_deg': [0.0] * 6},
        )
        with self.assertRaises(MotionError) as ctx_dup:
            svc.request_motion(req_same)
        self.assertIn('duplicate_command_guard', str(ctx_dup.exception))

        # Disconnected driver rejected
        svc.disconnect()
        with self.assertRaises(MotionError):
            svc.request_motion(
                MotionRequestCreate(command_type='move_j', requested_speed_pct=20.0, target={'joints_deg': [10, 0, 0, 0, 0, 0]})
            )

    def test_full_mock_move_j_lifecycle_progress_and_completion(self):
        drv, svc, _ = self._mock_service()
        req = MotionRequestCreate(
            command_type='move_j',
            requested_speed_pct=100.0,
            target={'joints_deg': [30.0, -20.0, 40.0, -10.0, 20.0, -15.0]},
        )
        cmd = svc.request_motion(req)
        self.assertEqual(cmd['lifecycle_state'], 'pending')

        # Concurrency guard blocks second pending command
        with self.assertRaises(MotionConflictError):
            svc.request_motion(
                MotionRequestCreate(command_type='move_j', requested_speed_pct=50.0, target={'joints_deg': [5.0] * 6})
            )

        approved = svc.approve_motion(cmd['command_id'])
        self.assertEqual(approved['lifecycle_state'], 'executing')
        self.assertEqual(approved['sdk_return_code'], 0)
        # Never marked completed solely from rc == 0 before motion completes
        self.assertEqual(approved['actual_completion_state'], 'in_progress')

        # Advance telemetry while waiting up to 1.5s for time-based simulation arrival
        settled = approved
        deadline = time.monotonic() + 1.5
        while time.monotonic() < deadline:
            st = svc.get_status()
            settled = svc.get_motion_command(cmd['command_id'])
            if settled['lifecycle_state'] == 'completed':
                self.assertEqual(list(st['joints_deg']), [30.0, -20.0, 40.0, -10.0, 20.0, -15.0])
                break
            time.sleep(0.05)
        self.assertEqual(settled['lifecycle_state'], 'completed')
        self.assertEqual(settled['actual_completion_state'], 'confirmed')

    def test_reject_cancel_and_expiration_transitions(self):
        drv, svc, _ = self._mock_service(ttl=0.05)
        req = MotionRequestCreate(command_type='move_home', requested_speed_pct=20.0)
        c1 = svc.request_motion(req)
        time.sleep(0.08)
        with self.assertRaises(MotionError) as ctx_exp:
            svc.approve_motion(c1['command_id'])
        self.assertEqual(ctx_exp.exception.code, 'command_expired')

        # Renew with long TTL and test reject & cancel
        _, svc2, _ = self._mock_service(ttl=60.0)
        c2 = svc2.request_motion(MotionRequestCreate(command_type='move_home', requested_speed_pct=20.0))
        rej = svc2.reject_motion(c2['command_id'])
        self.assertEqual(rej['lifecycle_state'], 'rejected')

        c3 = svc2.request_motion(MotionRequestCreate(command_type='move_home', requested_speed_pct=20.0))
        can = svc2.cancel_motion(c3['command_id'])
        self.assertEqual(can['lifecycle_state'], 'cancelled')

    def test_stop_active_mock_motion_halts_at_intermediate_joints(self):
        drv, svc, _ = self._mock_service()
        req = MotionRequestCreate(
            command_type='move_j',
            requested_speed_pct=5.0,  # slow enough to stop mid-flight
            target={'joints_deg': [60.0, 0.0, 0.0, 0.0, 0.0, 0.0]},
        )
        cmd = svc.request_motion(req)
        svc.approve_motion(cmd['command_id'])
        time.sleep(0.08)
        stopped = svc.stop_motion()
        self.assertIsNotNone(stopped)
        self.assertEqual(stopped['lifecycle_state'], 'stopped')
        st = svc.get_status()
        self.assertEqual(st['robot_state'], 'stopped')
        self.assertGreater(st['joints_deg'][0], 0.0)
        self.assertLess(st['joints_deg'][0], 60.0)

    def test_failure_timeout_and_disconnect_during_motion_never_auto_retry(self):
        # 1. SDK Failure -> failed
        _, svc, _ = self._mock_service()
        c_fail = svc.request_motion(
            MotionRequestCreate(
                command_type='move_j',
                requested_speed_pct=20.0,
                target={'joints_deg': [15.0, 0, 0, 0, 0, 0]},
                mock_simulation_mode='failure',
            )
        )
        res_fail = svc.approve_motion(c_fail['command_id'])
        self.assertEqual(res_fail['lifecycle_state'], 'failed')
        self.assertEqual(res_fail['sdk_return_code'], 101)

        # 2. Execution Timeout -> execution_unknown
        _, svc_to, _ = self._mock_service(exec_timeout=0.05)
        c_to = svc_to.request_motion(
            MotionRequestCreate(
                command_type='move_j',
                requested_speed_pct=20.0,
                target={'joints_deg': [15.0, 0, 0, 0, 0, 0]},
                mock_simulation_mode='timeout',
            )
        )
        svc_to.approve_motion(c_to['command_id'])
        time.sleep(0.08)
        res_to = svc_to.get_motion_command(c_to['command_id'])
        self.assertEqual(res_to['lifecycle_state'], 'execution_unknown')
        self.assertEqual(res_to['actual_completion_state'], 'unknown')

        # 3. Disconnect during motion -> execution_unknown, reconnect does NOT auto-resume
        _, svc_dc, _ = self._mock_service()
        c_dc = svc_dc.request_motion(
            MotionRequestCreate(
                command_type='move_j',
                requested_speed_pct=5.0,
                target={'joints_deg': [45.0, 0, 0, 0, 0, 0]},
            )
        )
        svc_dc.approve_motion(c_dc['command_id'])
        svc_dc.disconnect()
        res_dc = svc_dc.get_motion_command(c_dc['command_id'])
        self.assertEqual(res_dc['lifecycle_state'], 'execution_unknown')
        svc_dc.connect()
        m_status = svc_dc.get_motion_status()
        self.assertIsNone(m_status['active_command'])
        self.assertEqual(list(svc_dc.get_status()['joints_deg']), [0.0] * 6)

    def test_fairino_mode_blocks_all_motion_paths_without_touching_sdk(self):
        fake_sdk = _InstrumentedPhysicalSDK()
        drv = FairinoSDKDriver('127.0.0.1')
        fake_module = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: fake_sdk))
        with patch.dict('sys.modules', {'fairino': fake_module}):
            svc = RobotService(drv)
            svc.connect()

            # Direct driver methods raise without calling SDK motion methods
            for fn in (
                lambda: drv.move_joints([0.0] * 6),
                lambda: drv.move_linear([0.0] * 6),
                lambda: drv.start_jog(1, 1, 1.0),
                lambda: drv.stop_jog(),
                lambda: drv.set_speed_override(20.0),
                lambda: drv.set_robot_enable(True),
                drv.stop,
            ):
                with self.assertRaises(RuntimeError):
                    fn()

            # Service layer motion manager blocks Fairino requests & stop
            caps = svc.get_motion_capabilities()
            self.assertFalse(caps['physical_motion_enabled'])
            self.assertEqual(caps['driver'], 'fairino')
            with self.assertRaises(PhysicalMotionBlockedError):
                svc.request_motion(
                    MotionRequestCreate(command_type='move_j', requested_speed_pct=20.0, target={'joints_deg': [1.0] * 6})
                )
            with self.assertRaises(PhysicalMotionBlockedError):
                svc.stop_motion()

            self.assertEqual(fake_sdk.physical_calls, [])

    def test_rest_motion_api_mock_and_fairino_blocking(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        cfg['app']['bridge_port'] = 0
        app = create_app(config=cfg)
        with TestClient(app) as client:
            caps = client.get('/api/v1/motion/capabilities').json()['capabilities']
            self.assertFalse(caps['physical_motion_enabled'])
            self.assertTrue(caps['mock_execution_allowed'])

            client.post('/api/v1/robot/connect')
            bad_req = client.post(
                '/api/v1/motion/requests',
                json={'command_type': 'move_l', 'requested_speed_pct': 20.0, 'target': {'pose_mm_deg': [1, 2, 3, 4, 5, 6]}},
            )
            self.assertEqual(bad_req.status_code, 400)

            created = client.post(
                '/api/v1/motion/requests',
                json={'command_type': 'move_j', 'requested_speed_pct': 100.0, 'target': {'joints_deg': [20, 0, 0, 0, 0, 0]}},
            )
            self.assertEqual(created.status_code, 201)
            cmd_id = created.json()['command']['command_id']

            app_resp = client.post(f'/api/v1/motion/requests/{cmd_id}/approve')
            self.assertEqual(app_resp.status_code, 200)
            stop_resp = client.post('/api/v1/motion/stop')
            self.assertEqual(stop_resp.status_code, 200)

            cmds = client.get('/api/v1/motion/commands').json()
            self.assertGreaterEqual(cmds['count'], 1)

        # Fairino mode strictly returns 403 on all mutating motion routes
        fake_sdk = _InstrumentedPhysicalSDK()
        fairino_cfg = load_config(ROOT / 'config/robot_config.yaml')
        fairino_cfg['driver'] = 'fairino'
        fairino_cfg['app']['bridge_port'] = 0
        fake_module = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: fake_sdk))
        with patch.dict('sys.modules', {'fairino': fake_module}):
            f_app = create_app(config=fairino_cfg)
            with TestClient(f_app) as f_client:
                f_client.post('/api/v1/robot/connect')
                fcaps = f_client.get('/api/v1/motion/capabilities').json()['capabilities']
                self.assertTrue(fcaps['read_only'])
                self.assertFalse(fcaps['physical_motion_enabled'])

                r_req = f_client.post(
                    '/api/v1/motion/requests',
                    json={'command_type': 'move_j', 'requested_speed_pct': 20.0, 'target': {'joints_deg': [10, 0, 0, 0, 0, 0]}},
                )
                self.assertEqual(r_req.status_code, 403)
                r_stop = f_client.post('/api/v1/motion/stop')
                self.assertEqual(r_stop.status_code, 403)
                self.assertEqual(fake_sdk.physical_calls, [])


if __name__ == '__main__':
    unittest.main()

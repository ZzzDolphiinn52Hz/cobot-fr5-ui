"""Phase 3.3 Supervised Joint Jog, Teach Point MoveJ Replay, and Euler Check tests (Mock & Fake SDK only)."""
from __future__ import annotations

import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.config import ROOT, is_physical_jog_unlocked, load_config
from backend.motion_manager import MotionError, MotionManager, PhysicalMotionBlockedError
from backend.motion_models import MotionRequestCreate
from backend.position_manager import PositionManager
from backend.robot_service import RobotService
from drivers.fairino_sdk_driver import FairinoSDKDriver
from frontend.fr5_kinematics import FLANGE_OFFSET_Z_M, FR5Model, matrix_to_euler_extrinsic_xyz
from web_api.main import create_app


class _Phase33FakeSDK:
    """Fake SDK supporting Joint Jog (StartJOG), MoveJ, ForwardKin Euler check, and TCP 8080 Stop."""

    def __init__(self, initial_joints=None):
        self.joints = list(initial_joints or [10.0, -85.0, -90.0, -60.0, 90.0, -45.0])
        self.enabled = 1
        self.robot_state = 1
        self.motion_done = 1
        self.frame_cnt = 1
        self.jog_calls: list[dict] = []
        self.movej_calls: list[dict] = []
        self.stop_calls: list[str] = []
        self.blocked_calls: list[str] = []

        # Precompute exact URDF flange pose at initial_joints so Euler check passes cleanly
        model = FR5Model(ROOT / 'assets/fairino_description/urdf/fairino5_v6.urdf')
        t = model.flange_transform(self.joints, flange_offset_z_m=FLANGE_OFFSET_Z_M)
        xyz_mm = [float(v * 1000.0) for v in t[:3, 3]]
        rpy_deg = [float(v) for v in matrix_to_euler_extrinsic_xyz(t[:3, :3])]
        self.flange_pose = xyz_mm + rpy_deg

    def GetSDKVersion(self):
        return 0, ('SDK:V2.3.2-fake', 'Robot:V4.0.2-fake')

    def GetActualJointPosDegree(self, flag=1):
        return 0, list(self.joints)

    def GetActualTCPPose(self, flag=1):
        return 0, list(self.flange_pose)

    def GetJointSoftLimitDeg(self, flag=1):
        return 0, [-170.0, 170.0, -260.0, 80.0, -158.0, 158.0, -260.0, 80.0, -170.0, 170.0, -170.0, 170.0]

    def GetForwardKin(self, joint_pos):
        return 0, list(self.flange_pose)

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
            tl_cur_pos=list(self.flange_pose),
            flange_cur_pos=list(self.flange_pose),
            toolCoord=[0.0] * 6,
            wobjCoord=[0.0] * 6,
        )
        return 0, pkt

    def StartJOG(self, ref, nb, direction, max_dis, vel=10.0, acc=100.0):
        self.jog_calls.append({'ref': ref, 'nb': nb, 'dir': direction, 'max_dis': max_dis, 'vel': vel, 'acc': acc})
        sign = 1.0 if direction == 1 else -1.0
        self.joints[nb - 1] += sign * float(max_dis)
        return 0

    def MoveJ(self, joint_pos, tool, user, vel=10.0, blendT=0.0):
        self.movej_calls.append({'joint_pos': list(joint_pos), 'vel': vel, 'blendT': blendT})
        self.joints = list(joint_pos)
        return 0

    def StopMove(self):
        self.stop_calls.append('StopMove')
        return 0

    def MoveL(self, *a, **kw):
        self.blocked_calls.append('MoveL')
        raise AssertionError('MoveL MUST stay locked in Phase 3.3!')

    def RobotEnable(self, *a, **kw):
        self.blocked_calls.append('RobotEnable')
        raise AssertionError('RobotEnable MUST stay locked in Phase 3.3!')

    def CloseRPC(self):
        return 0


class Phase33JogAndTeachReplayTests(unittest.TestCase):
    def test_config_keeps_physical_jog_locked_by_default_and_clamps_caps(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        self.assertFalse(cfg['motion']['physical_jog_enabled'])
        self.assertEqual(cfg['motion']['max_jog_step_deg'], 5.0)
        self.assertEqual(cfg['motion']['max_teach_step_deg'], 15.0)
        self.assertFalse(is_physical_jog_unlocked(cfg))

    def test_euler_check_in_stationary_probe_and_supervised_joint_jog(self):
        sdk = _Phase33FakeSDK()
        model = FR5Model(ROOT / 'assets/fairino_description/urdf/fairino5_v6.urdf')
        drv = FairinoSDKDriver(
            '127.0.0.1',
            motion_config={'physical_movej_enabled': True, 'physical_jog_enabled': True, 'max_jog_step_deg': 5.0},
            read_only=False,
        )
        fake_mod = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: sdk))
        with patch.dict('sys.modules', {'fairino': fake_mod}):
            mm = MotionManager(
                physical_movej_enabled=True,
                physical_jog_enabled=True,
                require_stationary_check=True,
                max_jog_step_deg=5.0,
                max_speed_pct=10.0,
            )
            svc = RobotService(drv, motion_manager=mm)
            svc.connect()

            report = svc.verify_stationary(fr5_model=model)
            self.assertTrue(report['verified'])
            self.assertTrue(report['euler_check']['verified'])
            self.assertEqual(report['euler_check']['best_convention'], 'extrinsic_xyz')
            self.assertLess(report['euler_check']['rotation_residual_deg'], 0.5)

            # Cartesian jog blocked cleanly
            with self.assertRaises(MotionError):
                svc.request_motion(
                    MotionRequestCreate(
                        command_type='jog',
                        requested_speed_pct=5.0,
                        target={'jog_axis': 1, 'jog_direction': 1, 'jog_step': 2.0, 'jog_frame': 'base'},
                    )
                )

            # Step > 5 deg blocked cleanly
            with self.assertRaises(MotionError):
                svc.request_motion(
                    MotionRequestCreate(
                        command_type='jog',
                        requested_speed_pct=5.0,
                        target={'jog_axis': 6, 'jog_direction': 1, 'jog_step': 8.0, 'jog_frame': 'joint'},
                    )
                )

            # Valid Joint Jog J6 -2.5 deg (must map direction -1 -> sdk dir 0)
            req = svc.request_motion(
                MotionRequestCreate(
                    command_type='jog',
                    requested_speed_pct=5.0,
                    target={'jog_axis': 6, 'jog_direction': -1, 'jog_step': 2.5, 'jog_frame': 'joint'},
                )
            )
            self.assertEqual(req['lifecycle_state'], 'pending')
            self.assertEqual(sdk.jog_calls, [])
            approved = svc.approve_motion(req['command_id'])
            self.assertEqual(approved['lifecycle_state'], 'completed')
            self.assertEqual(len(sdk.jog_calls), 1)
            self.assertEqual(sdk.jog_calls[0]['ref'], 0)
            self.assertEqual(sdk.jog_calls[0]['nb'], 6)
            self.assertEqual(sdk.jog_calls[0]['dir'], 0)
            self.assertEqual(sdk.jog_calls[0]['max_dis'], 2.5)
            self.assertEqual(sdk.blocked_calls, [])

    def test_teach_point_replay_blocks_cross_driver_and_caps_step(self):
        sdk = _Phase33FakeSDK()
        fake_mod = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: sdk))
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        cfg['driver'] = 'fairino'
        cfg['read_only'] = False
        cfg['motion']['physical_movej_enabled'] = True
        cfg['motion']['max_step_deg'] = 5.0
        cfg['motion']['max_teach_step_deg'] = 15.0
        cfg['app']['bridge_port'] = 0

        with tempfile.TemporaryDirectory() as tmp, patch.dict('sys.modules', {'fairino': fake_mod}):
            pm = PositionManager(Path(tmp) / 'pos.yaml')
            app = create_app(config=cfg, position_manager=pm, start_bridge=False)
            with TestClient(app) as client:
                client.post('/api/v1/robot/connect')
                verify = client.post('/api/v1/motion/verify-stationary')
                self.assertTrue(verify.json()['report']['euler_check']['verified'])

                # Cross-driver Mock Teach Point MUST be blocked cleanly on Fairino!
                cross = client.post(
                    '/api/v1/motion/requests',
                    json={
                        'command_type': 'move_j',
                        'command_source': 'teach_point',
                        'requested_speed_pct': 5.0,
                        'target': {
                            'joints_deg': [12.0, -85.0, -90.0, -60.0, 90.0, -45.0],
                            'source_position_name': 'mock_home',
                            'source_position_driver': 'mock',
                        },
                    },
                )
                self.assertEqual(cross.status_code, 400)
                self.assertIn('teach_point_provenance', cross.json()['error']['message'])

                # Fairino Teach Point 12 deg away (> 5 deg manual cap, <= 15 deg teach cap) succeeds cleanly
                ok_teach = client.post(
                    '/api/v1/motion/requests',
                    json={
                        'command_type': 'move_j',
                        'command_source': 'teach_point',
                        'requested_speed_pct': 8.0,
                        'target': {
                            'joints_deg': [22.0, -85.0, -90.0, -60.0, 90.0, -45.0],
                            'source_position_name': 'station_b',
                            'source_position_driver': 'fairino',
                        },
                    },
                )
                self.assertEqual(ok_teach.status_code, 201)
                cmd_id = ok_teach.json()['command']['command_id']
                done = client.post(f'/api/v1/motion/requests/{cmd_id}/approve')
                self.assertEqual(done.status_code, 200)
                self.assertEqual(done.json()['command']['lifecycle_state'], 'completed')


if __name__ == '__main__':
    unittest.main()

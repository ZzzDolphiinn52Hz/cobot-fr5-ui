"""Phase 3.4 Full Physical Motion Opt-In tests (unrestricted limits, MoveL, Cartesian Jog, Servo Enable/Disable, Reset Error)."""
from __future__ import annotations

import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.config import (
    ROOT,
    is_physical_movel_unlocked,
    is_physical_service_controls_unlocked,
    load_config,
)
from backend.motion_manager import MotionManager
from backend.motion_models import MotionRequestCreate
from backend.position_manager import PositionManager
from backend.robot_service import RobotService
from drivers.fairino_sdk_driver import FairinoSDKDriver
from web_api.main import create_app


class _FullUnlockFakeSDK:
    def __init__(self):
        self.joints = [0.0, -90.0, -90.0, -90.0, 90.0, 0.0]
        self.tcp = [200.0, -150.0, 350.0, 180.0, 0.0, 90.0]
        self.enabled = 0
        self.main_code = 12
        self.frame_cnt = 1
        self.calls: list[tuple] = []

    def GetSDKVersion(self):
        return 0, ('SDK:V2.3.2-fake', 'Robot:V4.0.2-fake')

    def GetActualJointPosDegree(self, flag=1):
        return 0, list(self.joints)

    def GetActualTCPPose(self, flag=1):
        return 0, list(self.tcp)

    def GetJointSoftLimitDeg(self, flag=1):
        return 0, [-175.0, 175.0, -265.0, 85.0, -162.0, 162.0, -265.0, 85.0, -175.0, 175.0, -175.0, 175.0]

    def GetForwardKin(self, joint_pos):
        return 0, list(self.tcp)

    def GetSafetyCode(self):
        return 0

    def GetRobotRealTimeState(self):
        self.frame_cnt = (self.frame_cnt + 1) % 255
        pkt = types.SimpleNamespace(
            frame_cnt=self.frame_cnt,
            program_state=1,
            robot_state=1,
            robot_mode=1,
            rbtEnableState=self.enabled,
            motion_done=1,
            EmergencyStop=0,
            collisionState=0,
            safety_stop0_state=0,
            safety_stop1_state=0,
            main_code=self.main_code,
            sub_code=0,
            tool=0,
            user=0,
            jt_cur_pos=list(self.joints),
            tl_cur_pos=list(self.tcp),
            flange_cur_pos=list(self.tcp),
            toolCoord=[0.0] * 6,
            wobjCoord=[0.0] * 6,
        )
        return 0, pkt

    def ResetAllError(self):
        self.calls.append(('ResetAllError',))
        self.main_code = 0
        return 0

    def RobotEnable(self, state):
        self.calls.append(('RobotEnable', int(state)))
        self.enabled = int(state)
        return 0

    def MoveJ(self, joint_pos, tool, user, vel=10.0, blendT=0.0):
        self.calls.append(('MoveJ', list(joint_pos), vel))
        self.joints = list(joint_pos)
        return 0

    def MoveL(self, desc_pos, tool, user, vel=10.0, blendR=0.0):
        self.calls.append(('MoveL', list(desc_pos), vel))
        self.tcp = list(desc_pos)
        return 0

    def StartJOG(self, ref, nb, direction, max_dis, vel=10.0, acc=100.0):
        self.calls.append(('StartJOG', ref, nb, direction, max_dis, vel))
        return 0

    def StopMove(self):
        self.calls.append(('StopMove',))
        return 0


class Phase34FullUnlockTests(unittest.TestCase):
    def test_default_config_keeps_full_unlock_flags_false(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        self.assertFalse(cfg['motion']['physical_movel_enabled'])
        self.assertFalse(cfg['motion']['physical_service_controls_enabled'])
        self.assertFalse(cfg['motion']['unrestricted_limits'])
        self.assertFalse(is_physical_movel_unlocked(cfg))
        self.assertFalse(is_physical_service_controls_unlocked(cfg))

    def test_unrestricted_movej_movel_cartesian_jog_servo_and_reset_error(self):
        sdk = _FullUnlockFakeSDK()
        motion_cfg = {
            'physical_movej_enabled': True,
            'physical_jog_enabled': True,
            'physical_movel_enabled': True,
            'physical_service_controls_enabled': True,
            'unrestricted_limits': True,
            'max_step_deg': 360.0,
            'max_teach_step_deg': 360.0,
            'max_jog_step_deg': 30.0,
            'max_speed_pct': 100.0,
        }
        drv = FairinoSDKDriver('127.0.0.1', motion_config=motion_cfg, read_only=False)
        drv._send_stop_tcp_8080 = lambda: 0
        fake_mod = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: sdk))

        mm = MotionManager(
            physical_movej_enabled=True,
            physical_jog_enabled=True,
            physical_movel_enabled=True,
            physical_service_controls_enabled=True,
            unrestricted_limits=True,
            require_stationary_check=True,
            max_step_deg=360.0,
            max_teach_step_deg=360.0,
            max_jog_step_deg=30.0,
            max_speed_pct=100.0,
        )
        svc = RobotService(drv, motion_manager=mm)
        with patch.dict('sys.modules', {'fairino': fake_mod}):
            svc.connect()

        with patch('time.sleep', return_value=None):
            report = svc.verify_stationary()
        self.assertTrue(report['verified'])

        # 1. Reset error clears fault synchronously
        c_rst = svc.request_motion(MotionRequestCreate(command_type='reset_error', requested_speed_pct=5.0))
        res_rst = svc.approve_motion(c_rst['command_id'])
        self.assertEqual(res_rst['lifecycle_state'], 'completed')
        self.assertEqual(sdk.main_code, 0)

        # 2. Enable servo turns servo on synchronously
        c_en = svc.request_motion(MotionRequestCreate(command_type='enable', requested_speed_pct=5.0))
        res_en = svc.approve_motion(c_en['command_id'])
        self.assertEqual(res_en['lifecycle_state'], 'completed')
        self.assertEqual(sdk.enabled, 1)

        # 3. Full-range MoveJ (45 deg step at 60% speed)
        c_mj = svc.request_motion(
            MotionRequestCreate(
                command_type='move_j',
                requested_speed_pct=60.0,
                target={'joints_deg': [45.0, -90.0, -90.0, -90.0, 90.0, 0.0]},
            )
        )
        res_mj = svc.approve_motion(c_mj['command_id'])
        self.assertEqual(res_mj['lifecycle_state'], 'completed')

        # 4. Cartesian MoveL
        c_ml = svc.request_motion(
            MotionRequestCreate(
                command_type='move_l',
                requested_speed_pct=50.0,
                target={'pose_mm_deg': [220.0, -150.0, 360.0, 180.0, 0.0, 90.0]},
            )
        )
        res_ml = svc.approve_motion(c_ml['command_id'])
        self.assertEqual(res_ml['lifecycle_state'], 'completed')

        # 5. Cartesian Jog (base frame, 15 mm step)
        c_jg = svc.request_motion(
            MotionRequestCreate(
                command_type='jog',
                requested_speed_pct=40.0,
                target={'jog_axis': 1, 'jog_direction': 1, 'jog_step': 15.0, 'jog_frame': 'base'},
            )
        )
        res_jg = svc.approve_motion(c_jg['command_id'])
        self.assertEqual(res_jg['lifecycle_state'], 'completed')
        self.assertIn(('StartJOG', 2, 1, 1, 15.0, 40.0), sdk.calls)

        # 6. Disable servo
        c_dis = svc.request_motion(MotionRequestCreate(command_type='disable', requested_speed_pct=5.0))
        res_dis = svc.approve_motion(c_dis['command_id'])
        self.assertEqual(res_dis['lifecycle_state'], 'completed')
        self.assertEqual(sdk.enabled, 0)

    def test_fairino_teach_points_crud_when_read_only_false_and_cross_driver_protected(self):
        sdk = _FullUnlockFakeSDK()
        fake_mod = types.SimpleNamespace(Robot=types.SimpleNamespace(RPC=lambda ip, **kw: sdk))
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        cfg['driver'] = 'fairino'
        cfg['read_only'] = False
        cfg['motion']['physical_movej_enabled'] = True

        with tempfile.TemporaryDirectory() as tmp:
            pos_mgr = PositionManager(Path(tmp) / 'positions.yaml')
            # Seed a mock point to verify fairino session cannot delete/overwrite it
            pos_mgr.save_snapshot(
                'mock_seed',
                {'driver': 'mock', 'controller_ip': None, 'joints_deg': [0.0] * 6},
            )
            with patch.dict('sys.modules', {'fairino': fake_mod}):
                app = create_app(config=cfg, position_manager=pos_mgr, start_bridge=False)
                with TestClient(app) as client:
                    self.assertEqual(client.post('/api/v1/robot/connect').status_code, 200)

                    # Save real fairino teach point
                    created = client.post('/api/v1/positions', json={'name': 'real_pick', 'overwrite': False})
                    self.assertEqual(created.status_code, 201)
                    self.assertEqual(created.json()['position']['driver'], 'fairino')

                    # Overwrite same-driver point succeeds
                    updated = client.post('/api/v1/positions', json={'name': 'real_pick', 'overwrite': True})
                    self.assertEqual(updated.status_code, 201)

                    # Cross-driver overwrite & delete of mock_seed is forbidden
                    self.assertEqual(
                        client.post('/api/v1/positions', json={'name': 'mock_seed', 'overwrite': True}).status_code,
                        403,
                    )
                    self.assertEqual(client.delete('/api/v1/positions/mock_seed').status_code, 403)

                    # Delete same-driver fairino point succeeds
                    self.assertEqual(client.delete('/api/v1/positions/real_pick').status_code, 200)


if __name__ == '__main__':
    unittest.main()

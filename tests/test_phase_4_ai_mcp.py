"""Unit and API tests for Phase 4 AI / MCP Assistant (Config masking, Chat tool-calling, Plan execution)."""
from __future__ import annotations

import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch
from xmlrpc.client import ServerProxy

from fastapi.testclient import TestClient

from backend.ai_assistant import AIAssistantService
from backend.action_manager import ActionManager, TeachActionRunRequest
from backend.config import ROOT, load_config
from backend.motion_manager import MotionManager
from backend.motion_models import MotionRequestCreate
from backend.plan_approval import PlanApprovalQueue
from backend.robot_service import RobotService
from drivers.fairino_sdk_driver import FairinoSDKDriver
from mcp_server import robot_tools
from web_api.main import create_app


class TestPhase4AIMCP(unittest.TestCase):
    def test_ai_config_masking_chat_proposal_and_plan_execution(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            ai_cfg_path = Path(tmpdir) / 'ai_settings.test.yaml'
            cfg = load_config(ROOT / 'config/robot_config.yaml')
            cfg['driver'] = 'mock'
            cfg['read_only'] = False
            app = create_app(config=cfg, start_bridge=False)

            with TestClient(app) as client:
                app.state.container.ai_assistant = AIAssistantService(ai_cfg_path)

                # Connect mock robot
                self.assertEqual(client.post('/api/v1/robot/connect').status_code, 200)

                # 1. Update Gemini config with fake key -> verify raw key is NEVER exposed
                r_upd = client.post(
                    '/api/v1/ai/config',
                    json={
                        'provider': 'gemini',
                        'model': 'gemini-2.5-flash',
                        'base_url': '',
                        'api_key': 'AIzaSyFakeTestSecretKey123456',
                    },
                )
                self.assertEqual(r_upd.status_code, 200, r_upd.text)
                pub = r_upd.json()['config']
                self.assertTrue(pub['has_api_key'])
                self.assertTrue(pub['ready'])
                self.assertEqual(pub['masked_api_key'], 'AIza...3456')
                self.assertNotIn('FakeTestSecretKey', r_upd.text)

                # 2. Switch to local_demo for deterministic offline chat verification
                r_demo = client.post(
                    '/api/v1/ai/config',
                    json={'provider': 'local_demo', 'model': 'offline-demo', 'base_url': ''},
                )
                self.assertEqual(r_demo.status_code, 200)

                # 3. Chat: status query calls read-only MCP tool
                r_st = client.post('/api/v1/ai/chat', json={'message': 'Kiểm tra trạng thái robot', 'history': []})
                self.assertEqual(r_st.status_code, 200, r_st.text)
                body_st = r_st.json()
                self.assertTrue(any(tc['tool'] == 'get_robot_status' for tc in body_st['tool_calls']))
                self.assertIsNone(body_st['proposed_plan'])

                # 3b. Chat: list teach points & actions works via service.position_manager
                r_pts = client.post('/api/v1/ai/chat', json={'message': 'Liệt kê Teach Points', 'history': []})
                self.assertEqual(r_pts.status_code, 200, r_pts.text)
                self.assertTrue(any(tc['tool'] == 'list_teach_points' for tc in r_pts.json()['tool_calls']))

                # 4. Chat: gripper command returns proposed_plan (does NOT auto-execute)
                r_grip = client.post('/api/v1/ai/chat', json={'message': 'Đóng kẹp gripper 100%', 'history': []})
                self.assertEqual(r_grip.status_code, 200, r_grip.text)
                plan = r_grip.json()['proposed_plan']
                self.assertIsNotNone(plan)
                self.assertEqual(plan['steps'][0]['type'], 'gripper')
                self.assertEqual(plan['steps'][0]['gripper_pos_pct'], 100.0)
                self.assertEqual(plan['steps'][0]['gripper_index'], 2)

                # Only a server-issued plan ID is accepted for approval.
                self.assertEqual(client.post('/api/v1/ai/execute-plan', json={
                    'plan_id': plan['plan_id'], 'steps': plan['steps'],
                }).status_code, 422)
                self.assertFalse(client.get('/api/v1/actions/runner/status').json()['runner']['running'])
                r_exec = client.post(
                    '/api/v1/ai/execute-plan',
                    json={'plan_id': plan['plan_id']},
                )
                self.assertEqual(r_exec.status_code, 200, r_exec.text)

                final_state = None
                for _ in range(30):
                    st = client.get('/api/v1/actions/runner/status').json()['runner']
                    if not st['running']:
                        final_state = st
                        break
                    time.sleep(0.1)
                self.assertIsNotNone(final_state)
                self.assertEqual(final_state['state'], 'completed', final_state)
                self.assertEqual(client.post('/api/v1/ai/execute-plan', json={
                    'plan_id': plan['plan_id'],
                }).status_code, 409)

    def test_mcp_queues_snapshot_and_stop_invalidates_it(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        with tempfile.TemporaryDirectory() as tmpdir, TestClient(create_app(config=cfg, start_bridge=False)) as client:
            client.app.state.container.action_manager = ActionManager(Path(tmpdir) / 'actions.yaml')
            client.post('/api/v1/robot/connect')
            name = 'Wait'
            step = {'type': 'wait', 'wait_sec': 0.1}
            self.assertEqual(client.post('/api/v1/actions', json={'name': name, 'steps': [step]}).status_code, 201)
            with patch.object(robot_tools, '_api_call', side_effect=lambda path, method, payload:
                              client.request(method, path, json=payload).json()):
                response = robot_tools.run_teach_action(name)
            self.assertEqual(response['approval_state'], 'pending')
            plan = response['proposed_plan']
            self.assertFalse(client.get('/api/v1/actions/runner/status').json()['runner']['running'])
            client.post('/api/v1/actions', json={'name': name, 'steps': [{'type': 'wait', 'wait_sec': 1}]})
            self.assertEqual(client.get('/api/v1/ai/plans').json()['plans'][0]['steps'][0]['wait_sec'], 0.1)
            stop = client.post('/api/v1/motion/stop').json()
            self.assertFalse(stop['stopped'])
            self.assertEqual(stop['outcome'], 'requested')
            self.assertEqual(client.post('/api/v1/ai/execute-plan', json={'plan_id': plan['plan_id']}).status_code, 409)

    def test_physical_sequence_approval_does_not_require_operator_credential(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        cfg.update(driver='fairino', read_only=False)
        cfg['motion']['physical_movej_enabled'] = True
        with TestClient(create_app(config=cfg, start_bridge=False)) as client:
            self.assertEqual(client.post('/api/v1/ai/execute-plan', json={
                'plan_id': 'a' * 32,
            }).status_code, 409)
            self.assertEqual(client.post('/api/v1/actions/runner/run', json={
                'name': 'Manual', 'steps': [{'type': 'wait', 'wait_sec': 0.1}],
            }).status_code, 200)

    def test_plan_expiry_and_session_mismatch_do_not_start(self):
        queue = PlanApprovalQueue(5)
        sequence = TeachActionRunRequest(steps=[{'type': 'wait', 'wait_sec': 0.1}])
        with patch('backend.plan_approval.monotonic', return_value=0):
            expired = queue.propose(sequence, 'ai', 'wait', ('mock', 1))
            latest = queue.propose(sequence, 'ai', 'wait', ('mock', 1))
            with self.assertRaises(RuntimeError):
                queue.approve_and_start(latest['plan_id'], ('mock', 2), lambda _: self.fail('started'))
        with patch('backend.plan_approval.monotonic', return_value=5):
            with self.assertRaises(RuntimeError):
                queue.approve_and_start(expired['plan_id'], ('mock', 1), lambda _: self.fail('started'))

    def test_gripper_requires_post_dispatch_controller_feedback(self):
        manager = MotionManager(physical_service_controls_enabled=True)
        snapshot = {
            'driver': 'fairino', 'connected': True, 'stale': False, 'host_freshness': 'fresh',
            'controller_frame': 1, 'gripper_motion_status': 1, 'gripper_position_pct': 0,
            'gripper_fault': 0, 'robot_state': 'stopped', 'motion_complete': True,
        }
        request = MotionRequestCreate(
            command_type='set_gripper', requested_speed_pct=10,
            target={'gripper_index': 2, 'gripper_pos_pct': 100},
        )
        command = manager.request_command(request, snapshot)
        accepted = manager.approve_command(command.command_id, snapshot, lambda *_: 0)
        self.assertEqual(accepted.lifecycle_state, 'executing')
        for telemetry in (
            {**snapshot, 'gripper_position_pct': 100},
            {**snapshot, 'controller_frame': 2},
            {**snapshot, 'controller_frame': 3, 'gripper_motion_status': 0},
        ):
            self.assertEqual(manager.get_command(command.command_id, telemetry)['lifecycle_state'], 'executing')
        grasp = {**snapshot, 'controller_frame': 4, 'gripper_motion_status': 2, 'gripper_position_pct': 80}
        self.assertEqual(manager.get_command(command.command_id, grasp)['lifecycle_state'], 'completed')

    def test_gripper_near_target_releases_active_command(self):
        manager = MotionManager(physical_service_controls_enabled=True)
        snapshot = {
            'driver': 'fairino', 'connected': True, 'stale': False, 'host_freshness': 'fresh',
            'controller_frame': 1, 'gripper_motion_status': 1, 'gripper_position_pct': 50,
            'gripper_fault': 0, 'robot_state': 'stopped', 'motion_complete': True,
        }
        request = MotionRequestCreate(
            command_type='set_gripper', requested_speed_pct=10,
            target={'gripper_index': 2, 'gripper_pos_pct': 0},
        )
        command = manager.request_command(request, snapshot)
        manager.approve_command(command.command_id, snapshot, lambda *_: 0)
        close_to_target = {**snapshot, 'controller_frame': 2, 'gripper_position_pct': 2}
        self.assertEqual(manager.get_command(command.command_id, close_to_target)['lifecycle_state'], 'completed')
        self.assertIsNone(manager.get_status(close_to_target)['active_command'])
        self.assertEqual(manager.request_command(request, close_to_target).lifecycle_state, 'pending')

    def test_gripper_sdk_feedback_completes_without_cnde_gripper_fields(self):
        manager = MotionManager(physical_service_controls_enabled=True)
        driver = FairinoSDKDriver('192.0.2.1', read_only=False, motion_config={'physical_service_controls_enabled': True})
        sdk = SimpleNamespace(
            robot=ServerProxy('http://192.0.2.1:20003'),
            reconnect_flag=True,
            GetActualJointPosDegree=Mock(side_effect=AssertionError('Unbounded SDK method called')),
            GetRobotRealTimeState=Mock(side_effect=AssertionError('Reconnect loop called')),
        )
        driver.robot = sdk
        proxy = MagicMock()
        proxy.__enter__.return_value = proxy
        proxy.GetActualJointPosDegree.return_value = [0, 0, -90, -90, -90, 90, 0]
        proxy.GetActualTCPPose.return_value = [0, 1, 2, 3, 4, 5, 6]
        proxy.GetGripperMotionDone.side_effect = [(0, 0, 0), (0, 0, 1)]
        proxy.GetGripperCurPosition.return_value = (0, 0, 0)
        proxy.MoveGripper.return_value = 0
        proxy.ActGripper.return_value = 0
        svc = RobotService(driver, motion_manager=manager)
        req = MotionRequestCreate(command_type='set_gripper', requested_speed_pct=10,
                                  target={'gripper_index': 2, 'gripper_pos_pct': 0})
        with patch.object(driver, '_new_bounded_proxy', return_value=proxy):
            command_id = svc.request_motion(req)['command_id']
            self.assertEqual(svc.approve_motion(command_id)['lifecycle_state'], 'executing')
            svc._next_gripper_feedback_at = 0
            self.assertEqual(svc.get_motion_command(command_id)['lifecycle_state'], 'completed')
        sdk.GetActualJointPosDegree.assert_not_called()
        sdk.GetRobotRealTimeState.assert_not_called()
        self.assertEqual(proxy.GetGripperMotionDone.call_count, 2)
        self.assertEqual(proxy.GetGripperCurPosition.call_count, 2)

    def test_gripper_missing_feedback_expires_without_confirming(self):
        manager = MotionManager(physical_service_controls_enabled=True, execution_timeout_sec=120)
        snapshot = {'driver': 'fairino', 'connected': True, 'stale': False, 'host_freshness': 'fresh'}
        request = MotionRequestCreate(
            command_type='set_gripper', requested_speed_pct=10,
            target={'gripper_index': 2, 'gripper_pos_pct': 0},
        )
        with patch('backend.motion_manager.time.monotonic', return_value=100):
            command = manager.request_command(request, snapshot)
            manager.approve_command(command.command_id, snapshot, lambda *_: 0)
        with patch('backend.motion_manager.time.monotonic', return_value=112):
            self.assertEqual(manager.request_command(request, snapshot).lifecycle_state, 'pending')
            expired = manager.get_command(command.command_id, snapshot)
        self.assertEqual(expired['lifecycle_state'], 'execution_unknown')
        self.assertEqual(expired['actual_completion_state'], 'unknown')

    def test_gripper_vendor_motion_status_is_distinct_from_reported_fault(self):
        snapshot = {
            'driver': 'fairino', 'connected': True, 'stale': False, 'host_freshness': 'fresh',
            'controller_frame': 1, 'gripper_motion_status': 1, 'gripper_position_pct': 0, 'gripper_fault': 0,
        }
        request = MotionRequestCreate(
            command_type='set_gripper', requested_speed_pct=10,
            target={'gripper_index': 2, 'gripper_pos_pct': 100},
        )
        for fault, expected in ((0, 'executing'), (3, 'failed')):
            with self.subTest(fault=fault):
                manager = MotionManager(physical_service_controls_enabled=True)
                with patch('backend.motion_manager.time.monotonic', return_value=100):
                    command = manager.request_command(request, snapshot)
                    manager.approve_command(command.command_id, snapshot, lambda *_: 0)
                    record = manager.get_command(command.command_id, {
                        **snapshot, 'controller_frame': 2, 'gripper_motion_status': 3,
                        'gripper_position_pct': 100, 'gripper_fault': fault,
                    })
                self.assertEqual(record['lifecycle_state'], expected)
                if fault:
                    self.assertIn('CNDE=3', record['error_message'])
                else:
                    with patch('backend.motion_manager.time.monotonic', return_value=112):
                        expired = manager.get_command(command.command_id, snapshot)
                    self.assertEqual(expired['lifecycle_state'], 'execution_unknown')
                    self.assertIn('unrecognized motion status 3', expired['error_message'])

    def test_gripper_sdk_fault_disagreement_requires_cnde_and_position_confirmation(self):
        manager = MotionManager(physical_service_controls_enabled=True)
        snapshot = {
            'driver': 'fairino', 'connected': True, 'stale': False, 'host_freshness': 'fresh',
            'controller_frame': 1, 'gripper_motion_status': 0, 'gripper_position_pct': 0,
            'gripper_fault': 0,
        }
        request = MotionRequestCreate(
            command_type='set_gripper', requested_speed_pct=10,
            target={'gripper_index': 2, 'gripper_pos_pct': 100},
        )
        command = manager.request_command(request, snapshot)
        manager.approve_command(command.command_id, snapshot, lambda *_: 0)

        still_moving = manager.get_command(command.command_id, {
            **snapshot, 'controller_frame': 2, 'gripper_position_pct': 50,
            'gripper_motion_feedback': (1, 1),
        })
        self.assertEqual(still_moving['lifecycle_state'], 'executing')

        completed = manager.get_command(command.command_id, {
            **snapshot, 'controller_frame': 3, 'gripper_position_pct': 100,
            'gripper_motion_feedback': (1, 1),
        })
        self.assertEqual(completed['lifecycle_state'], 'completed')
        self.assertIn('Ignored contradictory SDK fault=1', completed['state_history'][-1]['reason'])

    def test_gripper_sdk_fault_without_fresh_cnde_corroboration_becomes_unknown(self):
        manager = MotionManager(physical_service_controls_enabled=True)
        snapshot = {
            'driver': 'fairino', 'connected': True, 'stale': False, 'host_freshness': 'fresh',
            'controller_frame': 1,
        }
        request = MotionRequestCreate(
            command_type='set_gripper', requested_speed_pct=10,
            target={'gripper_index': 2, 'gripper_pos_pct': 100},
        )
        with patch('backend.motion_manager.time.monotonic', return_value=100):
            command = manager.request_command(request, snapshot)
            manager.approve_command(command.command_id, snapshot, lambda *_: 0)
        with patch('backend.motion_manager.time.monotonic', return_value=101):
            provisional = manager.get_command(command.command_id, {
                **snapshot, 'gripper_motion_feedback': (1, 1),
            })
        self.assertEqual(provisional['lifecycle_state'], 'executing')
        with patch('backend.motion_manager.time.monotonic', return_value=112):
            unknown = manager.get_command(command.command_id, snapshot)
        self.assertEqual(unknown['lifecycle_state'], 'execution_unknown')
        self.assertIn('SDK fault=1 was not corroborated', unknown['error_message'])

    def test_gripper_direct_position_change_confirms_before_delayed_cnde(self):
        manager = MotionManager(physical_service_controls_enabled=True)
        snapshot = {
            'driver': 'fairino', 'connected': True, 'stale': False, 'host_freshness': 'fresh',
            'controller_frame': 10, 'gripper_position_pct': 80, 'gripper_fault': 0,
        }
        request = MotionRequestCreate(
            command_type='set_gripper', requested_speed_pct=10,
            target={'gripper_index': 2, 'gripper_pos_pct': 25},
        )
        command = manager.request_command(request, snapshot)
        manager.approve_command(command.command_id, snapshot, lambda *_: 0)
        completed = manager.get_command(command.command_id, {
            **snapshot,
            'gripper_motion_feedback': {
                'fault': 1, 'status': 1, 'position_fault': 1, 'position_pct': 25,
            },
        })
        self.assertEqual(completed['lifecycle_state'], 'completed')
        self.assertIn('Direct position moved from 80% to 25%', completed['state_history'][-1]['reason'])

    def test_stop_with_driver_error_does_not_report_confirmation(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        with TestClient(create_app(config=cfg, start_bridge=False)) as client:
            client.post('/api/v1/robot/connect')
            driver = client.app.state.container.service.driver
            with patch.object(driver, 'stop', return_value=-1):
                result = client.post('/api/v1/motion/stop').json()
            self.assertFalse(result['stopped'])
            self.assertEqual(result['outcome'], 'unknown')

    def test_motion_stop_cancels_teach_action_between_steps(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        with TestClient(create_app(config=cfg, start_bridge=False)) as client:
            client.post('/api/v1/robot/connect')
            driver = client.app.state.container.service.driver
            with patch.object(driver, 'move_gripper', wraps=driver.move_gripper) as grip:
                run = client.post('/api/v1/actions/runner/run', json={'steps': [
                    {'type': 'wait', 'wait_sec': 0.5},
                    {'type': 'gripper', 'gripper_pos_pct': 100},
                ]})
                self.assertEqual(run.status_code, 200)
                self.assertFalse(client.post('/api/v1/motion/stop').json()['stopped'])
                for _ in range(30):
                    runner = client.get('/api/v1/actions/runner/status').json()['runner']
                    if not runner['running']:
                        break
                    time.sleep(0.02)
                self.assertEqual(runner['state'], 'stopped')
                grip.assert_not_called()


if __name__ == '__main__':
    unittest.main()

"""Offline task workflow tests against an in-memory Fake Gateway."""
import unittest
import os
import socket
import threading
import time
from unittest.mock import patch
import uvicorn

from backend.motion_manager import MotionConflictError, MotionManager
from backend.robot_service import RobotService
from backend.task_service import STAGES, TaskService
from backend.config import load_config
from fastapi.testclient import TestClient
from web_api.main import create_app
from tests.fake_m4_gateway import app as fake_app


class FakeGateway:
    def __init__(self):
        self.sent = []
        self.fail_execute = False
        self.state = 'executing'

    names = STAGES  # nine stages including the leading Home

    def plan(self, body):
        self.sent.append(('plan', body))
        return {'task_plan_id': 'p1', 'session_id': 'session', 'status': 'planned', 'expires_at': '2099-01-01T00:00:00Z',
                'stages': [{'name': name, 'trajectory': [] if name in ('Home', 'Grasp', 'Release') else [
                    {'time_from_start_sec': 0, 'positions_rad': [0] * 6},
                    {'time_from_start_sec': 1, 'positions_rad': [0.2] * 6}]} for name in self.names]}

    def execute(self, body):
        self.sent.append(('execute', body))
        if self.fail_execute:
            raise TimeoutError()
        return {'execution_id': 'e1', 'status': 'accepted'}

    def status(self, execution_id):
        return {'execution_id': execution_id, 'status': self.state, 'current_stage': 'Grasp', 'completed_stages': ['Pre-grasp', 'Approach'], 'error': None}

    def cancel(self, execution_id):
        return {'execution_id': execution_id, 'status': 'cancelled'}


class TaskTests(unittest.TestCase):
    def setUp(self):
        self.robot = RobotService(object(), motion_manager=MotionManager())
        self.motion = type('Motion', (), {'context': lambda self: (0, 'session', 0)})()
        self.tasks = TaskService(self.robot, self.motion)
        self.fake = FakeGateway()
        self.tasks.gateway = self.fake

    def plan(self):
        return self.tasks.plan('red_01', [0.1, 0.2, 0.3], [0.3, 0.2, 0.1])

    def test_explicit_approval_exclusive_ownership_and_cancel(self):
        plan = self.plan()
        self.assertEqual(len(plan['stages']), 9)
        self.assertEqual(plan['stages'][0]['name'], 'Home')
        self.assertEqual([x[0] for x in self.fake.sent], ['plan'])
        self.tasks.execute('p1')
        with self.assertRaises(MotionConflictError):
            self.robot.acquire_execution_lease('manual')
        self.assertEqual(self.tasks.status()['current_stage'], 'Grasp')
        self.assertEqual(self.tasks.cancel()['status'], 'cancelled')
        lease = self.robot.acquire_execution_lease('manual')
        self.robot.release_execution_lease(*lease)
        with self.assertRaises(MotionConflictError):
            self.tasks.execute('p1')

    def test_unknown_execution_is_not_retried_or_released(self):
        self.plan()
        self.fake.fail_execute = True
        with self.assertRaises(MotionConflictError):
            self.tasks.execute('p1')
        self.assertEqual(self.tasks.status()['status'], 'unknown')
        self.assertEqual(sum(name == 'execute' for name, _ in self.fake.sent), 1)
        with self.assertRaises(MotionConflictError):
            self.robot.acquire_execution_lease('manual')

    def test_rejects_malformed_plan(self):
        with patch.object(self.fake, 'plan', return_value={'status': 'planned'}):
            with self.assertRaises(MotionConflictError):
                self.plan()

    def snake_plan(self, drop=(), mutate=None):
        original = self.fake.plan

        def build(body):
            data = original(body)
            data['stages'] = [s for s in data['stages'] if s['name'] not in drop]
            for stage in data['stages']:
                stage['name'] = stage['name'].lower().replace('-', '_')
            if mutate:
                mutate(data)
            return data
        return patch.object(self.fake, 'plan', side_effect=build)

    def test_gateway_snake_case_nine_stage_plan_shows_home(self):
        with self.snake_plan():
            stages = self.plan()['stages']
        self.assertEqual([s['name'] for s in stages], ['Home', 'Pre-grasp', 'Approach', 'Grasp', 'Lift', 'Transfer', 'Place', 'Release', 'Retreat'])
        self.assertEqual(stages[0]['trajectory'], [])

    def test_legacy_eight_stage_plan_still_accepted(self):
        with self.snake_plan(drop=('Home',)):
            stages = self.plan()['stages']
        self.assertEqual(len(stages), 8)
        self.assertEqual(stages[0]['name'], 'Pre-grasp')

    def test_home_stage_with_a_trajectory_is_accepted(self):
        def give_home_a_path(data):
            data['stages'][0]['trajectory'] = [{'time_from_start_sec': 0, 'positions_rad': [0] * 6}, {'time_from_start_sec': 1, 'positions_rad': [0.1] * 6}]
        with self.snake_plan(mutate=give_home_a_path):
            stages = self.plan()['stages']
        self.assertEqual(stages[0]['name'], 'Home')
        self.assertEqual(len(stages[0]['trajectory']), 2)
        self.assertEqual(len(stages[0]['trajectory'][0]['positions_deg']), 6)

    def test_stages_are_matched_by_name_not_position(self):
        # A missing required stage must fail even though the count (8) equals the legacy plan length.
        with self.snake_plan(drop=('Approach',)):
            with self.assertRaises(MotionConflictError):
                self.plan()
        with self.snake_plan(mutate=lambda d: d['stages'][4].update(name='teleport')):
            with self.assertRaises(MotionConflictError):
                self.plan()

    def test_rejects_duplicate_reordered_or_misplaced_stage(self):
        with self.snake_plan(mutate=lambda d: d['stages'].append(dict(d['stages'][1]))):
            with self.assertRaises(MotionConflictError):
                self.plan()
        with self.snake_plan(mutate=lambda d: d['stages'].reverse()):
            with self.assertRaises(MotionConflictError):
                self.plan()
        with self.snake_plan(mutate=lambda d: d['stages'][3].update(trajectory=[{'time_from_start_sec': 0, 'positions_rad': [0] * 6}])):
            with self.assertRaises(MotionConflictError):
                self.plan()

    def test_execution_progress_uses_display_names_including_home(self):
        self.plan()
        self.tasks.execute('p1')
        with patch.object(self.fake, 'status', return_value={'execution_id': 'e1', 'status': 'executing', 'current_stage': 'pre_grasp', 'completed_stages': ['home'], 'error': None}):
            status = self.tasks.status()
        self.assertEqual((status['current_stage'], status['completed_stages']), ('Pre-grasp', ['Home']))
        self.assertEqual(self.tasks.cancel()['status'], 'cancelled')

    def test_api_plan_execute_complete_and_cancel(self):
        cfg = load_config()
        cfg['driver'] = 'ros2'
        cfg['ros2'] = {'gateway_url': 'http://127.0.0.1:8081'}
        with TestClient(create_app(config=cfg, start_bridge=False)) as client:
            container = client.app.state.container
            container.task_service.gateway = self.fake
            container.task_service.motion.context = lambda: (0, 'session', 0)
            body = {'object_id': 'virtual_red_01', 'pick_position_m': [0.1, 0.2, 0.3], 'place_position_m': [0.3, 0.2, 0.1]}
            response = client.post('/api/v1/tasks/plans', json=body)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(client.post('/api/v1/tasks/execute', json={'task_plan_id': response.json()['plan']['task_plan_id']}).status_code, 200)
            self.assertEqual(client.get('/api/v1/tasks/execution').json()['execution']['status'], 'executing')
            self.fake.state = 'succeeded'
            self.assertEqual(client.get('/api/v1/tasks/execution').json()['execution']['status'], 'succeeded')
            self.assertEqual(client.post('/api/v1/tasks/plans', json=body).status_code, 200)
            self.assertEqual(client.post('/api/v1/tasks/execute', json={'task_plan_id': 'p1'}).status_code, 200)
            self.assertEqual(client.post('/api/v1/tasks/cancel').json()['execution']['status'], 'cancelled')

    def test_http_fake_gateway_with_ros2_driver(self):
        sock = socket.socket()
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
        sock.close()
        server = uvicorn.Server(uvicorn.Config(fake_app, host='127.0.0.1', port=port, log_level='error'))
        thread = threading.Thread(target=server.run, daemon=True)
        with patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'fake-test-token'}):
            thread.start()
            try:
                deadline = time.monotonic() + 5
                while not server.started and time.monotonic() < deadline:
                    time.sleep(.02)
                self.assertTrue(server.started)
                cfg = load_config()
                cfg['driver'] = 'ros2'
                cfg['ros2'] = {'gateway_url': f'http://127.0.0.1:{port}'}
                with TestClient(create_app(config=cfg, start_bridge=False)) as client:
                    svc = client.app.state.container.service
                    svc.connect()
                    body = {'object_id': 'virtual_red_01', 'pick_position_m': [.1, .2, .3], 'place_position_m': [.2, .1, .3]}
                    planned = client.post('/api/v1/tasks/plans', json=body)
                    self.assertEqual(planned.status_code, 200, planned.text)
                    started = client.post('/api/v1/tasks/execute', json={'task_plan_id': planned.json()['plan']['task_plan_id']})
                    self.assertEqual(started.status_code, 200, started.text)
                    self.assertEqual(client.get('/api/v1/tasks/execution').json()['execution']['status'], 'executing')
                    self.assertEqual(client.post('/api/v1/tasks/cancel').json()['execution']['status'], 'cancelled')
                    svc.disconnect()
            finally:
                server.should_exit = True
                thread.join(5)


if __name__ == '__main__':
    unittest.main()

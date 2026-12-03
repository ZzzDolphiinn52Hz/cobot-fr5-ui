"""M1 read-only ROS 2 Gateway tests with a local fake server."""
import asyncio
import math
import os
import socket
import threading
import time
import unittest
from unittest.mock import patch

from fastapi import FastAPI, Header, HTTPException, WebSocket, Request
from fastapi.testclient import TestClient
from web_api.main import create_app
import uvicorn

from backend.config import load_config, make_driver
from backend.robot_service import RobotService
from backend.state_cache import RobotStateCache
from backend.telemetry_service import HeadlessTelemetryService

app = FastAPI()
CAPABILITIES = {'telemetry': True, 'planning': False, 'execution': False}
EXECUTIONS = []
EXECUTION_FAILURE = {'fail': False}
EXECUTION_ID = 'e0123456-1234-4234-8234-123456789abc'
FRAME = dict(schema_version='0.1', robot_id='fr5_primary', session_id='fake-session',
             sequence=1, timestamp='2026-12-03T00:00:00Z', hardware_mode='fake',
             connected=True, joint_names=['j1', 'j2', 'j3', 'j4', 'j5', 'j6'],
             joint_positions_rad=[0, math.pi / 2, 0, 0, 0, 0], robot_state='stopped', stale=False)

def auth(value):
    if value != 'Bearer local-test-token':
        raise HTTPException(status_code=401)

@app.get('/api/v1/health')
def health(authorization: str = Header(default='')):
    auth(authorization)
    return {'status': 'ok', 'version': '0.1'}

@app.get('/api/v1/capabilities')
def capabilities(authorization: str = Header(default='')):
    auth(authorization)
    return dict(CAPABILITIES)

@app.get('/api/v1/robot/state')
def state(authorization: str = Header(default='')):
    auth(authorization)
    return FRAME

@app.post('/api/v1/plans')
async def plan(request: Request, authorization: str = Header(default='')):
    auth(authorization)
    body = await request.json()
    return {'plan_id': 'fake-plan', 'session_id': FRAME['session_id'], 'status': 'planned',
            'joint_names': FRAME['joint_names'], 'expires_at': '2099-01-01T00:00:00Z',
            'trajectory': [{'time_from_start_sec': 0, 'positions_rad': [0, 0, 0, 0, 0, 0]},
                           {'time_from_start_sec': 1, 'positions_rad': body['joint_positions_rad']}]}

@app.post('/api/v1/executions')
async def execute(request: Request, authorization: str = Header(default='')):
    auth(authorization)
    body = await request.json()
    EXECUTIONS.append(body)
    if EXECUTION_FAILURE['fail']:
        raise HTTPException(status_code=503)
    return {'execution_id': EXECUTION_ID, 'status': 'accepted'}

@app.get('/api/v1/executions/{execution_id}')
def execution(execution_id: str, authorization: str = Header(default='')):
    auth(authorization)
    return {'execution_id': execution_id, 'plan_id': 'fake-plan', 'status': 'executing', 'error': None}

@app.post('/api/v1/executions/{execution_id}/cancel')
def cancel(execution_id: str, authorization: str = Header(default='')):
    auth(authorization)
    return {'execution_id': execution_id, 'status': 'cancelled'}

@app.websocket('/ws/v1/telemetry')
async def telemetry(ws: WebSocket):
    if ws.headers.get('authorization') != 'Bearer local-test-token':
        await ws.close(code=1008)
        return
    await ws.accept()
    await ws.send_json({**FRAME, 'sequence': 2, 'joint_positions_rad': [0, math.pi, 0, 0, 0, 0]})
    try:
        while True:
            await asyncio.sleep(0.1)
            await ws.send_json({**FRAME, 'sequence': 2, 'joint_positions_rad': [0, math.pi, 0, 0, 0, 0]})
    except Exception:
        pass

class GatewayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sock = socket.socket()
        sock.bind(('127.0.0.1', 0))
        cls.port = sock.getsockname()[1]
        sock.close()
        cls.server = uvicorn.Server(uvicorn.Config(app, host='127.0.0.1', port=cls.port, log_level='error'))
        cls.thread = threading.Thread(target=cls.server.run, daemon=True)
        cls.thread.start()
        deadline = time.monotonic() + 5
        while not cls.server.started and time.monotonic() < deadline:
            time.sleep(0.01)
        if not cls.server.started:
            raise RuntimeError('Fake Gateway did not start.')

    @classmethod
    def tearDownClass(cls):
        cls.server.should_exit = True
        cls.thread.join(5)

    def test_gateway_to_state_cache_and_stale_disconnect(self):
        cfg = load_config()
        cfg['driver'] = 'ros2'
        cfg['ros2'] = {'gateway_url': f'http://127.0.0.1:{self.port}'}
        cfg['app']['stale_after_sec'] = 0.5
        with patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'local-test-token'}):
            driver = make_driver(cfg)
            service = RobotService(driver)
            cache = RobotStateCache('ros2')
            telemetry_service = HeadlessTelemetryService(service, cache)
            telemetry_service.start()
            try:
                telemetry_service.connect()
                deadline = time.monotonic() + 3
                while time.monotonic() < deadline:
                    snap = cache.snapshot()
                    if snap.get('joints_deg') and abs(snap['joints_deg'][1] - 180) < .01:
                        break
                    time.sleep(.02)
                self.assertAlmostEqual(snap['joints_deg'][1], 180)
                self.assertFalse(snap['motion_supported'])
                with self.assertRaises(RuntimeError):
                    driver.move_home()
                deadline = time.monotonic() + 2
                while not service.get_status()['stale'] and time.monotonic() < deadline:
                    time.sleep(.05)
                self.assertTrue(service.get_status()['stale'])
                telemetry_service.disconnect()
                self.assertFalse(service.get_status()['connected'])
            finally:
                telemetry_service.stop()

    def test_web_api_demo_and_read_only_gate(self):
        cfg = load_config()
        cfg['driver'] = 'ros2'
        cfg['ros2'] = {'gateway_url': f'http://127.0.0.1:{self.port}'}
        with patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'local-test-token'}):
            with TestClient(create_app(config=cfg, start_bridge=False)) as client:
                self.assertEqual(client.post('/api/v1/robot/connect').status_code, 200)
                deadline = time.monotonic() + 3
                while time.monotonic() < deadline:
                    payload = client.get('/api/v1/robot/status').json()
                    if payload.get('joints_deg') and payload['joints_deg'][1] > 170:
                        break
                    time.sleep(.05)
                self.assertEqual(payload['driver'], 'ros2')
                self.assertAlmostEqual(payload['joints_deg'][1], 180)
                self.assertEqual(client.post('/api/v1/motion/requests', json={'command_type': 'move_home'}).status_code, 403)

    def test_v02_fake_capabilities_allow_telemetry_only(self):
        cfg = load_config()
        cfg['driver'] = 'ros2'
        cfg['ros2'] = {'gateway_url': f'http://127.0.0.1:{self.port}'}
        with patch.dict(CAPABILITIES, {'planning': True, 'execution': True, 'hardware_mode': 'fake'}):
            with patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'local-test-token'}):
                driver = make_driver(cfg)
                try:
                    driver.connect()
                    self.assertTrue(driver.get_status().connected)
                    self.assertFalse(driver.get_status().motion_supported)
                    plan = driver.plan_joint_motion([90, 0, 0, 0, 0, 0], 0.1)
                    self.assertAlmostEqual(plan['trajectory'][-1]['positions_deg'][0], 90)
                    self.assertEqual(plan['session_id'], FRAME['session_id'])
                finally:
                    driver.disconnect()
        with patch.dict(CAPABILITIES, {'planning': True, 'execution': True, 'hardware_mode': 'real'}):
            with patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'local-test-token'}):
                with self.assertRaises(RuntimeError):
                    make_driver(cfg).connect()

    def test_plan_approve_execute_and_cancel_fake_gateway(self):
        cfg = load_config()
        cfg['driver'] = 'ros2'
        cfg['ros2'] = {'gateway_url': f'http://127.0.0.1:{self.port}'}
        EXECUTIONS.clear()
        with patch.dict(CAPABILITIES, {'planning': True, 'execution': True, 'hardware_mode': 'fake'}):
            with patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'local-test-token'}):
                with TestClient(create_app(config=cfg, start_bridge=False)) as client:
                    self.assertEqual(client.post('/api/v1/robot/connect').status_code, 200)
                    plan = client.post('/api/v1/motion/ros2/plans', json={
                        'joints_deg': [90, 0, 0, 0, 0, 0], 'velocity_scaling': 0.1})
                    self.assertEqual(plan.status_code, 200, plan.text)
                    self.assertAlmostEqual(plan.json()['plan']['trajectory'][-1]['positions_deg'][0], 90)
                    self.assertEqual(EXECUTIONS, [])
                    execution = client.post('/api/v1/motion/ros2/execute', json={'plan_id': 'fake-plan'})
                    self.assertEqual(execution.status_code, 200, execution.text)
                    self.assertEqual(execution.json()['execution']['status'], 'accepted')
                    self.assertEqual(len(EXECUTIONS), 1)
                    self.assertEqual(client.post('/api/v1/motion/ros2/execute', json={'plan_id': 'fake-plan'}).status_code, 409)
                    self.assertEqual(client.get('/api/v1/motion/ros2/execution').json()['execution']['status'], 'executing')
                    self.assertEqual(client.post('/api/v1/motion/ros2/cancel').json()['execution']['status'], 'cancelled')
                    self.assertFalse(client.app.state.container.service.motion_manager.execution_ownership()['active'])

    def test_execution_failure_is_unknown_and_never_retried(self):
        cfg = load_config()
        cfg['driver'] = 'ros2'
        cfg['ros2'] = {'gateway_url': f'http://127.0.0.1:{self.port}'}
        EXECUTIONS.clear()
        with patch.dict(CAPABILITIES, {'planning': True, 'execution': True, 'hardware_mode': 'fake'}):
            with patch.dict(EXECUTION_FAILURE, {'fail': True}):
                with patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'local-test-token'}):
                    with TestClient(create_app(config=cfg, start_bridge=False)) as client:
                        self.assertEqual(client.post('/api/v1/robot/connect').status_code, 200)
                        self.assertEqual(client.post('/api/v1/motion/ros2/plans', json={'joints_deg': [0]*6, 'velocity_scaling': 0.1}).status_code, 200)
                        self.assertEqual(client.post('/api/v1/motion/ros2/execute', json={'plan_id': 'fake-plan'}).status_code, 409)
                        self.assertEqual(client.get('/api/v1/motion/ros2/execution').json()['execution']['status'], 'unknown')
                        self.assertEqual(len(EXECUTIONS), 1)
                        self.assertTrue(client.app.state.container.service.motion_manager.execution_ownership()['execution_inhibited'])

    def test_wrong_token_and_wrong_robot_are_rejected(self):
        cfg = load_config()
        cfg['driver'] = 'ros2'
        cfg['ros2'] = {'gateway_url': f'http://127.0.0.1:{self.port}'}
        with patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'wrong'}):
            with self.assertRaises(RuntimeError) as error:
                make_driver(cfg).connect()
            self.assertNotIn('wrong', str(error.exception))
        cfg['ros2']['robot_id'] = 'wrong-robot'
        with patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'local-test-token'}):
            with self.assertRaises(RuntimeError):
                make_driver(cfg).connect()

if __name__ == '__main__':
    unittest.main()

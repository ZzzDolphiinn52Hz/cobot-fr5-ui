"""M4.2a: simulated vision (Gateway contract v0.5) through the TeleKin backend, offline via the fake Gateway."""
import os
import socket
import threading
import time
import unittest
from unittest.mock import patch

import uvicorn
from fastapi.testclient import TestClient

from backend.config import load_config
from backend.vision_client import VisionClient
from tests import fake_m4_gateway
from tests.fake_m4_gateway import app as fake_app
from web_api.main import create_app

OBJECT = {'object_id': 'sim_red_01', 'class_name': 'red', 'color': 'red', 'dimensions_m': [0.04] * 3,
          'position_m': [0.4, 0.1, 0.2], 'base_position_m': [0.4, 0.1, 0.2], 'orientation_xyzw': [0, 0, 0, 1],
          'state': 'available', 'revision': 1, 'position_semantics': 'simulated_object_center',
          'depth_valid': False, 'grasp_candidate_valid': False}


def snapshot(version='0.5', **changes):
    data = {'schema_version': version, 'source': 'simulated', 'sequence': 1, 'timestamp': 1.0, 'timestamp_clock': 'ros',
            'frame_id': 'base_link', 'stale': False, 'calibration_valid': False, 'calibration_id': None,
            'objects': [dict(OBJECT)]}
    data.update(changes)
    return data


class Driver:
    base_url = 'http://gateway:8081'

    def get_status(self):
        return type('S', (), {'connected': True})()


class SimulatedVisionClientTests(unittest.TestCase):
    def test_sources_use_separate_schema_and_ws_urls(self):
        real, sim = VisionClient(Driver()), VisionClient(Driver(), source='simulated')
        self.assertTrue(real.ws_url.endswith('/ws/v1/vision'))
        self.assertTrue(sim.ws_url.endswith('/ws/v1/vision?source=simulated'))
        with self.assertRaises(ValueError):
            sim.accept(snapshot('0.3'))
        with self.assertRaises(ValueError):
            real.accept(snapshot('0.5'))
        sim.accept(snapshot())
        self.assertEqual(sim.snapshot()['objects'][0]['object_id'], 'sim_red_01')

    def test_rejects_invalid_simulated_objects(self):
        sim = VisionClient(Driver(), source='simulated')
        for change in ({'dimensions_m': [0.04, 0.04]}, {'dimensions_m': [0.04, 0, 0.04]}, {'orientation_xyzw': [0, 0, 0]},
                       {'state': 'lost'}, {'revision': True}, {'base_position_m': [0.4, float('nan'), 0.2]}):
            with self.subTest(change=change):
                with self.assertRaises(ValueError):
                    sim.accept(snapshot(objects=[{**OBJECT, **change}]))

    def test_validity_flags_are_passed_through_not_forced_true(self):
        sim = VisionClient(Driver(), source='simulated')
        sim.accept(snapshot())
        data = sim.snapshot()
        self.assertFalse(data['calibration_valid'])
        self.assertFalse(data['objects'][0]['depth_valid'])

    def test_unavailable_simulated_snapshot_is_stale_base_link(self):
        data = VisionClient(Driver(), source='simulated').snapshot()
        self.assertTrue(data['stale'])
        self.assertEqual((data['schema_version'], data['frame_id'], data['objects']), ('0.5', 'base_link', []))


class RecordingGateway:
    def __init__(self):
        self.sent = []

    def plan(self, body):
        self.sent.append(body)
        from tests.test_m4_tasks import FakeGateway
        return FakeGateway().plan(body)


def free_port():
    sock = socket.socket()
    sock.bind(('127.0.0.1', 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


class GatewayHarness:
    """Starts the fake Gateway over HTTP and a ROS 2-driver TeleKin app against it."""

    def setUp(self):
        fake_m4_gateway.registry.clear()
        fake_m4_gateway.registry.update(fake_m4_gateway.new_registry())
        fake_m4_gateway.executions.clear()
        fake_m4_gateway.plans.clear()
        self.port = free_port()
        self.server = uvicorn.Server(uvicorn.Config(fake_app, host='127.0.0.1', port=self.port, log_level='error'))
        self.thread = threading.Thread(target=self.server.run, daemon=True)
        self.env = patch.dict(os.environ, {'TELEKIN_GATEWAY_TOKEN': 'fake-test-token'})
        self.env.start()
        self.thread.start()
        deadline = time.monotonic() + 5
        while not self.server.started and time.monotonic() < deadline:
            time.sleep(.02)
        self.assertTrue(self.server.started)
        cfg = load_config()
        cfg['driver'] = 'ros2'
        cfg['ros2'] = {'gateway_url': f'http://127.0.0.1:{self.port}'}
        self.client_cm = TestClient(create_app(config=cfg, start_bridge=False))
        self.client = self.client_cm.__enter__()
        self.client.app.state.container.service.connect()

    def tearDown(self):
        self.client.app.state.container.service.disconnect()
        self.client_cm.__exit__(None, None, None)
        self.server.should_exit = True
        self.thread.join(5)
        self.env.stop()

    def wait_for_sim(self, predicate=lambda o: True):
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            data = self.client.get('/api/v1/vision/objects', params={'source': 'simulated'}).json()
            if not data['stale'] and data['objects'] and predicate(data['objects'][0]):
                return data
            time.sleep(.1)
        self.fail('simulated snapshot never arrived: ' + str(data))


class SimulatedTaskApiTests(GatewayHarness, unittest.TestCase):
    def test_source_selection_and_real_default(self):
        data = self.wait_for_sim()
        self.assertEqual((data['schema_version'], data['source'], data['frame_id']), ('0.5', 'simulated', 'base_link'))
        self.assertFalse(data['calibration_valid'])
        self.assertFalse(data['objects'][0]['depth_valid'])
        real = self.client.get('/api/v1/vision/objects').json()
        self.assertEqual(real['schema_version'], '0.3')
        self.assertEqual(self.client.get('/api/v1/vision/objects', params={'source': 'bogus'}).status_code, 422)
        with self.client.websocket_connect('/ws/v1/vision?source=simulated') as ws:
            self.assertEqual(ws.receive_json()['schema_version'], '0.5')

    def test_simulated_plan_sends_only_object_and_place_and_is_resolved_server_side(self):
        self.wait_for_sim()
        task = self.client.app.state.container.task_service
        recorder = RecordingGateway()
        real_gateway = task.gateway
        task.gateway = type('G', (), {'plan': lambda s, b: (recorder.sent.append(b), real_gateway.plan(b))[1]})()
        response = self.client.post('/api/v1/tasks/plans', json={'object_id': 'sim_red_01', 'place_position_m': [0.35, -0.2, 0.2]})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(recorder.sent, [{'object_id': 'sim_red_01', 'place_position_m': [0.35, -0.2, 0.2]}])

    def test_client_pick_xyz_rejected_for_simulated_and_required_for_manual(self):
        self.wait_for_sim()
        r = self.client.post('/api/v1/tasks/plans', json={'object_id': 'sim_red_01', 'pick_position_m': [0.1, 0.1, 0.1], 'place_position_m': [0.3, 0, 0.2]})
        self.assertEqual(r.status_code, 422)
        r = self.client.post('/api/v1/tasks/plans', json={'object_id': 'virtual_red_01', 'place_position_m': [0.3, 0, 0.2]})
        self.assertEqual(r.status_code, 422)
        r = self.client.post('/api/v1/tasks/plans', json={'object_id': 'sim_missing', 'place_position_m': [0.3, 0, 0.2]})
        self.assertEqual(r.status_code, 400)

    def test_manual_m41_path_unchanged(self):
        body = {'object_id': 'virtual_red_01', 'pick_position_m': [.1, .2, .3], 'place_position_m': [.2, .1, .3]}
        r = self.client.post('/api/v1/tasks/plans', json=body)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.client.post('/api/v1/tasks/execute', json={'task_plan_id': r.json()['plan']['task_plan_id']}).status_code, 200)
        self.assertEqual(self.client.post('/api/v1/tasks/cancel').json()['execution']['status'], 'cancelled')

    def test_attach_move_and_place_follow_gateway_snapshot(self):
        self.wait_for_sim()
        place = [0.35, -0.2, 0.2]
        plan = self.client.post('/api/v1/tasks/plans', json={'object_id': 'sim_red_01', 'place_position_m': place})
        self.assertEqual(plan.status_code, 200, plan.text)
        self.assertEqual(self.client.post('/api/v1/tasks/execute', json={'task_plan_id': plan.json()['plan']['task_plan_id']}).status_code, 200)
        attached = self.wait_for_sim(lambda o: o['state'] == 'attached')['objects'][0]
        self.assertEqual(attached['revision'], 2)
        placed = self.wait_for_sim(lambda o: o['state'] == 'available' and o['revision'] == 3)['objects'][0]
        self.assertEqual(placed['base_position_m'], place)
        # Released objects are available again and can be re-planned from their new pose.
        again = self.client.post('/api/v1/tasks/plans', json={'object_id': 'sim_red_01', 'place_position_m': [0.4, 0.1, 0.2]})
        self.assertEqual(again.status_code, 200, again.text)


class SimulatedOnMockDriverTests(unittest.TestCase):
    def test_simulated_source_unavailable_without_gateway(self):
        cfg = load_config()
        cfg['driver'] = 'mock'
        with TestClient(create_app(config=cfg, start_bridge=False)) as client:
            self.assertEqual(client.get('/api/v1/vision/objects', params={'source': 'simulated'}).status_code, 409)
            self.assertEqual(client.get('/api/v1/vision/objects').json()['schema_version'], '0.3')


if __name__ == '__main__':
    unittest.main()

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend.config import ROOT, load_config, make_driver
from backend.position_manager import PositionManager
from backend.robot_service import RobotService
from drivers.fairino_sdk_driver import FairinoSDKDriver
from web_api.main import create_app


class _FailingConnectDriver(FairinoSDKDriver):
    def connect(self):
        raise RuntimeError('Controller unreachable (simulated)')


class WebApiTests(unittest.TestCase):
    def _make_mock_config(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        cfg['app']['telemetry_hz'] = 10
        cfg['app']['bridge_port'] = 0
        return cfg

    def test_health_system_status_and_connection_lifecycle_mock(self):
        cfg = self._make_mock_config()
        with tempfile.TemporaryDirectory() as tmp:
            pm = PositionManager(Path(tmp) / 'positions.yaml')
            desc_path = Path(tmp) / 'bridge.json'
            app = create_app(
                config=cfg,
                position_manager=pm,
                start_bridge=True,
                bridge_descriptor=desc_path,
            )
            with TestClient(app) as client:
                # Startup must NOT auto-connect
                h = client.get('/api/v1/health')
                self.assertEqual(h.status_code, 200)
                self.assertIn('X-Request-ID', h.headers)
                self.assertFalse(h.json()['connected'])
                self.assertTrue(h.json()['telemetry_running'])

                info = client.get('/api/v1/system/info')
                self.assertEqual(info.status_code, 200)
                self.assertTrue(info.json()['read_only'])
                self.assertFalse(info.json()['physical_motion_enabled'])

                # Disconnected joints & tcp return None
                j_disc = client.get('/api/v1/robot/joints').json()
                self.assertIsNone(j_disc['joints_deg'])

                # Connect via centralized POST endpoint
                c = client.post('/api/v1/robot/connect')
                self.assertEqual(c.status_code, 200)
                self.assertTrue(c.json()['connected'])

                st = client.get('/api/v1/robot/status').json()
                self.assertTrue(st['connected'])
                self.assertEqual(st['joints_deg'], [0.0] * 6)

                joints = client.get('/api/v1/robot/joints').json()
                self.assertEqual(joints['units'], 'degrees')
                self.assertEqual(len(joints['joints_rad']), 6)

                tcp = client.get('/api/v1/robot/tcp').json()
                self.assertFalse(tcp['euler_convention_verified'])

                flange = client.get('/api/v1/robot/flange').json()
                self.assertEqual(len(flange['fk_flange_pose_mm_deg']), 6)

                diag = client.get('/api/v1/robot/diagnostics').json()
                self.assertEqual(diag['driver'], 'mock')

                latest = client.get('/api/v1/telemetry/latest').json()
                self.assertTrue(latest['connected'])

                perf = client.get('/api/v1/telemetry/performance').json()
                self.assertEqual(perf['configured_telemetry_hz'], 10)

                desc = client.get('/api/v1/robot/description').json()
                self.assertEqual(desc['robot_name'], 'fairino5_v6_robot')
                self.assertEqual(len(desc['links']), 7)

                # Scoped static assets work; unrelated project files are NOT exposed
                urdf_resp = client.get('/assets/fairino_description/urdf/fairino5_v6.urdf')
                self.assertEqual(urdf_resp.status_code, 200)
                self.assertEqual(client.get('/config/robot_config.local.yaml').status_code, 404)
                self.assertEqual(client.get('/third_party/windows/fairino/Robot.py').status_code, 404)

                # Mock Teach Point create / list / get / delete + validation
                bad_pos = client.post('/api/v1/positions', json={'name': ''})
                self.assertEqual(bad_pos.status_code, 422)
                self.assertIn('error', bad_pos.json())

                created = client.post('/api/v1/positions', json={'name': 'web_mock_pt'})
                self.assertEqual(created.status_code, 201)
                self.assertEqual(created.json()['position']['driver'], 'mock')

                pos_list = client.get('/api/v1/positions').json()
                self.assertEqual(pos_list['count'], 1)
                self.assertEqual(client.get('/api/v1/positions/web_mock_pt').status_code, 200)
                self.assertEqual(client.get('/api/v1/positions/0').status_code, 200)
                self.assertEqual(client.get('/api/v1/positions/missing').status_code, 404)

                self.assertEqual(client.delete('/api/v1/positions/web_mock_pt').status_code, 200)
                self.assertEqual(client.get('/api/v1/positions').json()['count'], 0)

                # MCP integration via LocalBridge shares the SAME RobotService
                env = os.environ.copy()
                env['FR5_BRIDGE_DESCRIPTOR'] = str(desc_path)
                mcp_status = subprocess.run(
                    [sys.executable, '-m', 'scripts.check_mcp', 'get_robot_status'],
                    cwd=ROOT,
                    env=env,
                    text=True,
                    capture_output=True,
                    timeout=20,
                )
                self.assertEqual(mcp_status.returncode, 0, mcp_status.stdout + mcp_status.stderr)
                self.assertIn('connected', mcp_status.stdout)

                # MCP move_home returns pending and is NOT auto-approved
                mcp_home = subprocess.run(
                    [sys.executable, '-m', 'scripts.check_mcp', 'move_home'],
                    cwd=ROOT,
                    env=env,
                    text=True,
                    capture_output=True,
                    timeout=20,
                )
                self.assertEqual(mcp_home.returncode, 0, mcp_home.stdout + mcp_home.stderr)
                self.assertIn('pending', mcp_home.stdout)
                self.assertEqual(client.get('/api/v1/robot/joints').json()['joints_deg'], [0.0] * 6)

                # Disconnect
                d = client.post('/api/v1/robot/disconnect')
                self.assertEqual(d.status_code, 200)
                self.assertFalse(d.json()['connected'])

    def test_fairino_mode_protects_positions_and_handles_connect_error_without_traceback(self):
        cfg = self._make_mock_config()
        cfg['driver'] = 'fairino'
        cfg['fairino'] = {'ip': '192.0.2.1', 'sdk_path': None, 'rpc_kwargs': {}}

        with tempfile.TemporaryDirectory() as tmp:
            pos_file = Path(tmp) / 'positions.yaml'
            pm = PositionManager(pos_file)
            pm.save_snapshot(
                'real_saved_pose',
                {
                    'driver': 'fairino',
                    'controller_ip': '192.0.2.1',
                    'joints_deg': [1, 2, 3, 4, 5, 6],
                    'tcp_mm_deg': [10, 20, 30, 0, 0, 0],
                    'host_received_at_utc': '2026-11-27T00:00:00+00:00',
                },
            )
            failing_driver = _FailingConnectDriver('192.0.2.1')
            service = RobotService(failing_driver, position_manager=pm)
            app = create_app(config=cfg, service=service, position_manager=pm, start_bridge=False)

            with TestClient(app) as client:
                # Connect error returns 503 with clean ErrorResponse (no traceback)
                res = client.post('/api/v1/robot/connect')
                self.assertEqual(res.status_code, 503)
                body = res.json()
                self.assertIn('error', body)
                self.assertNotIn('Traceback', res.text)

                # Real Teach Point data cannot be modified or deleted in fairino mode
                self.assertEqual(client.post('/api/v1/positions', json={'name': 'x'}).status_code, 403)
                self.assertEqual(client.delete('/api/v1/positions/real_saved_pose').status_code, 403)
                self.assertEqual(client.get('/api/v1/positions').json()['count'], 1)

    def test_swagger_and_redoc_available(self):
        cfg = self._make_mock_config()
        with tempfile.TemporaryDirectory() as tmp:
            app = create_app(
                config=cfg,
                position_manager=PositionManager(Path(tmp) / 'positions.yaml'),
                start_bridge=False,
            )
            with TestClient(app) as client:
                self.assertEqual(client.get('/docs').status_code, 200)
                self.assertEqual(client.get('/redoc').status_code, 200)
                self.assertEqual(client.get('/openapi.json').status_code, 200)


if __name__ == '__main__':
    unittest.main()

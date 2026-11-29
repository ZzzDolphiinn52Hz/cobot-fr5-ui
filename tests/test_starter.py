import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from backend.robot_service import RobotService
from backend.local_bridge import LocalBridge, BridgeClient
from drivers.mock_driver import MockDriver
from drivers.fairino_sdk_driver import FairinoSDKDriver
from unittest.mock import Mock

class StarterTests(unittest.TestCase):
    def setUp(self):
        self.driver = MockDriver([1,2,3,4,5,6]); self.s = RobotService(self.driver, 0.1)
        self.s.connect()
    def test_approval(self):
        p = self.s.request('move_home', 'MCP')
        self.assertEqual(self.s.get_status()['joints_deg'], (0.,)*6)
        self.assertEqual(self.s.decide(p['id'], True)['state'], 'executed')
        self.assertEqual(self.s.get_status()['joints_deg'], (1.,2.,3.,4.,5.,6.))
        with self.assertRaises(RuntimeError): self.s.decide(p['id'], True)
    def test_reject_and_duplicate(self):
        p = self.s.request('open_gripper', 'Qt')
        with self.assertRaises(RuntimeError): self.s.request('close_gripper', 'MCP')
        with self.assertRaises(RuntimeError): self.s.decide('wrong', True)
        self.s.decide(p['id'], False)
        self.assertEqual(self.driver.gripper, 'unknown')
    def test_expiry(self):
        p = self.s.request('move_home', 'MCP'); time.sleep(0.13)
        with self.assertRaises(RuntimeError): self.s.decide(p['id'], True)
        self.assertEqual(self.s.get_status()['last_request']['state'], 'expired')
    def test_disconnect_and_unknown(self):
        with self.assertRaises(ValueError): self.s.request('arbitrary', 'MCP')
        self.s.request('move_home', 'Qt'); self.s.disconnect()
        self.assertIsNone(self.s.get_status()['pending'])
        with self.assertRaises(RuntimeError): self.s.request('move_home', 'MCP')
    def test_fairino_read_only(self):
        driver = FairinoSDKDriver('127.0.0.1'); driver.robot = Mock()
        driver.robot.GetActualJointPosDegree.return_value = (0, [1]*6)
        driver.robot.GetActualTCPPose.return_value = (0, [2]*6)
        s = RobotService(driver)
        self.assertEqual(s.get_status()['joints_deg'], (1.,)*6)
        for cmd in ('move_home','open_gripper','close_gripper'):
            with self.assertRaises(RuntimeError): s.request(cmd, 'MCP')
            with self.assertRaises(RuntimeError): getattr(driver, cmd)()
        driver.robot.MoveJ.assert_not_called()
        driver.robot.GetActualJointPosDegree.return_value = (5, None)
        stale = s.get_status()
        self.assertTrue(stale['stale'])
        self.assertIn('controller error code 5', stale['diagnostics'][-1])
    def test_bridge(self):
        self.s.ttl = 10
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'bridge.json'; bridge = LocalBridge(self.s, 0, path); bridge.start()
            try:
                self.assertEqual(bridge.server.server_address[0], '127.0.0.1')
                client = BridgeClient(path)
                self.assertTrue(client.status()['connected'])
                p = client.request('open_gripper')
                self.assertEqual(client.status()['pending']['id'], p['id'])
                from urllib.error import HTTPError
                from urllib.request import urlopen
                with self.assertRaises(RuntimeError): client._call('/approve', {})
                with self.assertRaises(HTTPError) as ctx:
                    urlopen(f'http://127.0.0.1:{bridge.server.server_port}/status')
                self.assertEqual(ctx.exception.code, 403)
                self.s.decide(p['id'], True)
                self.assertEqual(client.status()['gripper'], 'open')
            finally: bridge.close()
            self.assertFalse(path.exists())

    def test_actual_mcp_discovery_status_and_mock_request(self):
        self.s.ttl = 10
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'bridge.json'; bridge = LocalBridge(self.s, 0, path); bridge.start()
            env = os.environ.copy(); env['FR5_BRIDGE_DESCRIPTOR'] = str(path)
            try:
                status = subprocess.run([sys.executable, '-m', 'scripts.check_mcp', 'get_robot_status'],
                                        cwd=Path(__file__).resolve().parents[1], env=env,
                                        text=True, capture_output=True, timeout=20)
                self.assertEqual(status.returncode, 0, status.stdout + status.stderr)
                self.assertIn("'get_robot_status'", status.stdout)
                self.assertIn('connected', status.stdout)
                request = subprocess.run([sys.executable, '-m', 'scripts.check_mcp', 'move_home'],
                                         cwd=Path(__file__).resolve().parents[1], env=env,
                                         text=True, capture_output=True, timeout=20)
                self.assertEqual(request.returncode, 0, request.stdout + request.stderr)
                self.assertIn('pending', request.stdout)
                pending = self.s.get_status()['pending']; self.assertIsNotNone(pending)
                self.assertEqual(self.s.decide(pending['id'], True)['state'], 'executed')
            finally: bridge.close()

if __name__ == '__main__': unittest.main()

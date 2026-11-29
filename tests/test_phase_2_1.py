import math
import tempfile
import unittest
from pathlib import Path

from backend.position_manager import PositionManager, PositionStoreError
from backend.robot_service import RobotService
from drivers.fairino_sdk_driver import (FairinoSDKDriver, SDKControllerError,
                                        SDKTransportError)
from drivers.mock_driver import MockDriver
from interfaces.robot_interface import RobotInterface, RobotStatus

class Packet:
    robot_mode = 1; robot_state = 1; program_state = 1; rbtEnableState = 0
    motion_done = 1; main_code = 17; sub_code = 3; tool = 2; user = 4
    EmergencyStop = 0; collisionState = 1; safety_stop0_state = 0; safety_stop1_state = 1

class FakeSDK:
    def __init__(self):
        self.joints = (0, [1, 2, 3, 4, 5, 6]); self.tcp = (0, [10, 20, 30, 40, 50, 60])
        self.state = (0, Packet()); self.write_calls = []
    def GetActualJointPosDegree(self): return self.joints
    def GetActualTCPPose(self): return self.tcp
    def GetRobotRealTimeState(self): return self.state
    def GetSDKVersion(self): return 0, ['SDK:fake', 'Robot:fake']
    def MoveJ(self, *_): self.write_calls.append('MoveJ')
    def RobotEnable(self, *_): self.write_calls.append('RobotEnable')
    def StopMove(self, *_): self.write_calls.append('StopMove')

class MinimalSDK:
    def GetActualJointPosDegree(self): return 0, [1] * 6
    def GetActualTCPPose(self): return 0, [2] * 6

class FixedDriver(RobotInterface):
    def __init__(self, status): self.status = status
    def connect(self): pass
    def disconnect(self): pass
    def get_status(self): return self.status
    def move_home(self): raise AssertionError('not called')
    def open_gripper(self): raise AssertionError('not called')
    def close_gripper(self): raise AssertionError('not called')
    def stop(self): raise AssertionError('not called')

class FairinoTelemetryTests(unittest.TestCase):
    def driver(self, sdk=None):
        driver = FairinoSDKDriver('192.0.2.1'); driver.robot = sdk or FakeSDK(); return driver

    def test_verified_optional_telemetry_mapping(self):
        status = self.driver().get_status()
        self.assertEqual(status.joints_deg, (1., 2., 3., 4., 5., 6.))
        self.assertEqual(status.tcp_mm_deg, (10., 20., 30., 40., 50., 60.))
        self.assertEqual((status.robot_mode, status.robot_state, status.program_state), ('manual', 'stopped', 'stopped'))
        self.assertFalse(status.enabled); self.assertTrue(status.motion_complete)
        self.assertEqual((status.main_error_code, status.sub_error_code), (17, 3))
        self.assertEqual((status.tool_id, status.workobject_id), (2, 4))
        self.assertFalse(status.emergency_stop); self.assertTrue(status.collision_detected)
        self.assertEqual(status.controller_freshness, 'unknown')
        self.assertIsNotNone(status.host_received_at_utc)

    def test_nonzero_malformed_and_nan_are_distinct_errors(self):
        sdk = FakeSDK(); driver = self.driver(sdk)
        sdk.joints = (8, None)
        with self.assertRaises(SDKControllerError): driver.get_status()
        sdk.joints = (0, [1, 2])
        with self.assertRaises(SDKTransportError): driver.get_status()
        sdk.joints = (0, [1, 2, 3, 4, 5, math.nan])
        with self.assertRaises(SDKTransportError): driver.get_status()
        sdk.joints = 8
        with self.assertRaises(SDKTransportError): driver.get_status()

    def test_optional_state_unsupported_stays_unknown(self):
        status = self.driver(MinimalSDK()).get_status()
        self.assertIsNone(status.robot_mode); self.assertIsNone(status.enabled)
        self.assertIn('unsupported', status.diagnostics[0])

    def test_read_failure_returns_marked_stale_cache(self):
        sdk = FakeSDK(); service = RobotService(self.driver(sdk))
        self.assertFalse(service.get_status()['stale'])
        sdk.tcp = (9, None)
        status = service.get_status()
        self.assertTrue(status['stale']); self.assertIn('controller error code 9', status['diagnostics'][-1])

    def test_all_direct_and_service_motion_paths_are_denied(self):
        sdk = FakeSDK(); driver = self.driver(sdk); service = RobotService(driver)
        for name in ('move_home', 'open_gripper', 'close_gripper', 'stop'):
            with self.assertRaises(RuntimeError): getattr(driver, name)()
        for name in ('move_home', 'open_gripper', 'close_gripper'):
            with self.assertRaises(RuntimeError): service.request(name, 'MCP')
        service.pending = {'id': 'seed', 'command': 'move_home', 'source': 'test', 'state': 'pending', 'expires_in_sec': 10}
        service.deadline = float('inf')
        self.assertEqual(service.decide('seed', True)['state'], 'failed')
        self.assertEqual(sdk.write_calls, [])

class PositionTests(unittest.TestCase):
    def status(self, driver='mock', stale=False):
        return {'driver': driver, 'controller_ip': None if driver == 'mock' else '192.0.2.1',
                'joints_deg': [1, 2, 3, 4, 5, 6], 'tcp_mm_deg': None if driver == 'mock' else [7, 8, 9, 10, 11, 12],
                'host_received_at_utc': '2026-01-01T00:00:00+00:00', 'tool_id': None, 'workobject_id': None,
                'connected': True, 'stale': stale}

    def test_round_trip_duplicate_overwrite_delete_and_separation(self):
        with tempfile.TemporaryDirectory() as tmp:
            manager = PositionManager(Path(tmp) / 'positions.yaml')
            manager.save_snapshot('mock point', self.status())
            with self.assertRaises(FileExistsError): manager.save_snapshot('MOCK POINT', self.status())
            manager.save_snapshot('mock point', self.status(), overwrite=True)
            manager.save_snapshot('real point', self.status('fairino'))
            self.assertEqual([p['name'] for p in manager.list_positions('mock')], ['mock point'])
            real = manager.list_positions('fairino')[0]
            self.assertEqual(real['controller_identity'], '192.0.2.1')
            self.assertEqual(real['validation_state'], 'unverified')
            manager.delete('mock point'); self.assertEqual(len(manager.list_positions()), 1)
            with self.assertRaises(KeyError): manager.delete('missing')

    def test_validation_and_corrupt_file_are_non_destructive(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'positions.yaml'; manager = PositionManager(path)
            bad = self.status(); bad['joints_deg'] = [1, 2, math.nan, 4, 5, 6]
            with self.assertRaises(ValueError): manager.save_snapshot('bad', bad)
            path.write_text('schema_version: [broken', encoding='utf-8'); original = path.read_bytes()
            with self.assertRaises(PositionStoreError): manager.list_positions()
            with self.assertRaises(PositionStoreError): manager.save_snapshot('safe', self.status())
            self.assertEqual(path.read_bytes(), original)

    def test_service_capture_requires_fresh_connected_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            manager = PositionManager(Path(tmp) / 'positions.yaml')
            stale = RobotStatus(True, 'mock', (1.,) * 6, stale=True)
            service = RobotService(FixedDriver(stale), position_manager=manager)
            with self.assertRaises(RuntimeError): service.capture_position('stale')
            disconnected = RobotStatus(False, 'mock', None, stale=True)
            service = RobotService(FixedDriver(disconnected), position_manager=manager)
            with self.assertRaises(RuntimeError): service.capture_position('disconnected')

    def test_service_capture_uses_new_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            driver = MockDriver([1, 2, 3, 4, 5, 6]); driver.connect()
            service = RobotService(driver, position_manager=PositionManager(Path(tmp) / 'positions.yaml'))
            item = service.capture_position('snapshot')
            self.assertEqual(item['joints_deg'], [0.] * 6); self.assertEqual(item['driver'], 'mock')

class HistoryTests(unittest.TestCase):
    def test_history_is_bounded_and_cancel_is_not_stop(self):
        driver = MockDriver([0] * 6); driver.connect(); service = RobotService(driver)
        for index in range(25):
            pending = service.request('move_home', f'test-{index}'); service.decide(pending['id'], False)
        status = service.get_status(); self.assertEqual(len(status['request_history']), 20)
        pending = service.request('move_home', 'Qt'); cancelled = service.cancel_pending()
        self.assertEqual(cancelled['state'], 'cancelled'); self.assertIn('Operator cancellation', cancelled['detail'])

if __name__ == '__main__': unittest.main()

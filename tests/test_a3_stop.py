"""A3 deterministic Mock/Fake STOP, failure and reconciliation tests."""
from concurrent.futures import ThreadPoolExecutor
from threading import Event, Thread
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.action_manager import ActionRunner, ActionStep
from backend.config import load_config
from backend.motion_manager import MotionConflictError, MotionManager
from backend.motion_models import MotionRequestCreate
from backend.robot_service import RobotService
from drivers.mock_driver import MockDriver
from web_api.main import create_app


class BlockingMockDriver(MockDriver):
    def __init__(self):
        super().__init__([0, -30, 60, 0, 45, 0])
        self.entered = Event()
        self.release = Event()
        self.move_calls = 0
        self.stop_calls = 0

    def move_joints(self, *args, **kwargs):
        self.entered.set()
        if not self.release.wait(3):
            raise TimeoutError('fake transport timed out')
        self.move_calls += 1
        return super().move_joints(*args, **kwargs)

    def stop(self):
        self.stop_calls += 1
        return super().stop()


class InlineTelemetry:
    def run_serialized(self, fn, *args):
        return fn(*args)


class A3StopTests(unittest.TestCase):
    def setUp(self):
        self.driver = BlockingMockDriver()
        self.manager = MotionManager(execution_timeout_sec=1.0)
        self.service = RobotService(self.driver, motion_manager=self.manager)
        self.service.connect()

    def tearDown(self):
        self.driver.release.set()
        self.service.disconnect()

    def request_move(self):
        return self.service.request_motion(MotionRequestCreate(
            command_type='move_j', requested_speed_pct=20,
            target={'joints_deg': [20, -30, 60, 0, 45, 0]}))

    def test_stop_coordination_does_not_wait_for_blocked_executor(self):
        command = self.request_move()
        results = []
        thread = Thread(target=lambda: results.append(self.service.approve_motion(command['command_id'])))
        thread.start()
        self.assertTrue(self.driver.entered.wait(1))
        started = time.perf_counter_ns()
        stop = self.service.stop_motion_oob()
        latency_ms = (time.perf_counter_ns() - started) / 1_000_000
        self.assertLess(latency_ms, 200, f'Software STOP coordination took {latency_ms:.1f} ms')
        self.assertTrue(thread.is_alive())
        self.assertEqual(stop['lifecycle_state'], 'stop_requested')
        self.assertTrue(self.manager.execution_ownership()['execution_inhibited'])
        self.driver.release.set()
        thread.join(2)
        self.assertFalse(thread.is_alive())
        result = self.service.get_motion_command(command['command_id'])
        self.assertEqual(result['lifecycle_state'], 'stopped')
        self.assertGreaterEqual(self.driver.stop_calls, 2)
        self.assertEqual(self.driver.move_calls, 1)
        print(f'A3 Mock software STOP latency: {latency_ms:.3f} ms')

    def test_transport_timeout_is_unknown_and_blocks_new_motion(self):
        self.manager.execution_timeout_sec = 0.05
        command = self.request_move()
        results = []
        thread = Thread(target=lambda: results.append(self.service.approve_motion(command['command_id'])))
        thread.start()
        self.assertTrue(self.driver.entered.wait(1))
        self.assertTrue(thread.is_alive())
        time.sleep(0.08)
        self.driver.release.set()
        thread.join(2)
        self.assertEqual(results[0]['lifecycle_state'], 'execution_unknown')
        with self.assertRaises(MotionConflictError):
            self.service.request_motion(MotionRequestCreate(command_type='move_home'))
        self.service.stop_motion_oob()
        self.assertFalse(self.service.reconcile_execution()['execution_inhibited'])

    def test_disconnect_invalidates_late_response(self):
        command = self.request_move()
        results = []
        thread = Thread(target=lambda: results.append(self.service.approve_motion(command['command_id'])))
        thread.start()
        self.assertTrue(self.driver.entered.wait(1))
        started = time.monotonic()
        self.service.disconnect()
        self.assertLess(time.monotonic() - started, 0.2)
        self.service.connect()
        self.driver.release.set()
        thread.join(2)
        self.assertEqual(self.service.get_motion_command(command['command_id'])['lifecycle_state'], 'execution_unknown')
        self.assertTrue(self.manager.execution_ownership()['execution_inhibited'])
        with self.assertRaises(MotionConflictError):
            self.service.request_motion(MotionRequestCreate(command_type='move_home'))

    def test_concurrent_stop_call_returns_without_waiting(self):
        first_entered, first_release = Event(), Event()
        def slow_stop():
            first_entered.set()
            first_release.wait(2)
            return 0
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(self.manager.request_stop, 'mock', slow_stop)
            self.assertTrue(first_entered.wait(1))
            started = time.monotonic()
            self.manager.request_stop('mock', slow_stop)
            self.assertLess(time.monotonic() - started, 0.1)
            first_release.set()
            first.result(timeout=2)

    def test_stale_feedback_does_not_confirm_stop(self):
        command = self.request_move()
        self.driver.release.set()
        self.service.approve_motion(command['command_id'])
        stale = dict(self.service._last_status)
        self.manager.request_stop('mock', self.driver.stop)
        self.manager.refresh_from_status(stale)
        self.assertEqual(self.manager._active.lifecycle_state, 'stop_requested')
        fresh = self.service._fresh_status_for_motion()
        self.manager.refresh_from_status(fresh)
        self.assertEqual(self.service.get_motion_command(command['command_id'])['lifecycle_state'], 'stopped')

    def test_stop_failure_requires_reconciliation(self):
        command = self.request_move()
        self.driver.release.set()
        self.service.approve_motion(command['command_id'])
        def failed_stop():
            raise TimeoutError('fake stop timeout')
        result = self.manager.request_stop('mock', failed_stop)
        self.assertEqual(result.lifecycle_state, 'execution_unknown')
        with self.assertRaises(MotionConflictError):
            self.service.request_motion(MotionRequestCreate(command_type='move_home'))
        self.driver.stop()
        self.assertFalse(self.service.reconcile_execution()['execution_inhibited'])

    def test_stop_cancels_wait_sequence_before_next_dispatch(self):
        runner = ActionRunner(self.service, InlineTelemetry())
        runner.start('wait-then-move', [
            ActionStep(type='wait', wait_sec=0.3),
            ActionStep(type='move_j', joints_deg=[20, -30, 60, 0, 45, 0]),
        ])
        runner.stop()
        runner._thread.join(2)
        self.assertEqual(runner.get_status()['state'], 'stopped')
        self.assertEqual(self.driver.move_calls, 0)

    def test_hand_guide_reconnect_needs_reconciliation(self):
        runner = ActionRunner(self.service, InlineTelemetry())
        runner.set_drag_teach(True)
        self.service.disconnect()
        self.service.connect()
        with self.assertRaises(MotionConflictError):
            runner.set_drag_teach(False)
        self.service.reconcile_execution()
        runner.set_drag_teach(False)
        self.assertFalse(self.manager.execution_ownership()['active'])

    def test_stop_before_approval_cancels_pending_without_dispatch(self):
        command = self.request_move()
        result = self.service.stop_motion_oob()
        self.assertEqual(result['lifecycle_state'], 'cancelled')
        with self.assertRaises(Exception):
            self.service.approve_motion(command['command_id'])
        self.assertEqual(self.driver.move_calls, 0)

    def test_reconnect_without_disconnect_invalidates_late_response(self):
        command = self.request_move()
        results = []
        thread = Thread(target=lambda: results.append(self.service.approve_motion(command['command_id'])))
        thread.start()
        self.assertTrue(self.driver.entered.wait(1))
        self.service.connect()
        self.driver.release.set()
        thread.join(2)
        self.assertFalse(thread.is_alive())
        self.assertEqual(self.service.get_motion_command(command['command_id'])['lifecycle_state'], 'execution_unknown')
        self.assertGreaterEqual(self.driver.stop_calls, 1)
        self.assertTrue(self.manager.execution_ownership()['execution_inhibited'])

    def test_inflight_stop_prevents_next_sequence_step(self):
        runner = ActionRunner(self.service, InlineTelemetry())
        runner.start('two-moves', [
            ActionStep(type='move_j', joints_deg=[20, -30, 60, 0, 45, 0]),
            ActionStep(type='move_j', joints_deg=[30, -30, 60, 0, 45, 0]),
        ])
        self.assertTrue(self.driver.entered.wait(1))
        runner.stop()
        self.driver.release.set()
        runner._thread.join(2)
        self.assertFalse(runner.get_status()['running'])
        self.assertEqual(self.driver.move_calls, 1)

    def test_api_status_exposes_ownership_and_reconcile_is_explicit(self):
        cfg = load_config()
        cfg['driver'] = 'mock'
        with TestClient(create_app(config=cfg, start_bridge=False)) as client:
            client.post('/api/v1/robot/connect')
            status = client.get('/api/v1/motion/status').json()
            self.assertIn('ownership', status)
            driver = client.app.state.container.service.driver
            with patch.object(driver, 'stop', return_value=-1):
                stop = client.post('/api/v1/motion/stop').json()
            self.assertEqual(stop['outcome'], 'unknown')
            result = client.post('/api/v1/motion/reconcile')
            self.assertEqual(result.status_code, 200, result.text)
            self.assertFalse(result.json()['ownership']['execution_inhibited'])

    def test_legacy_localbridge_dispatch_invalidated_by_stop(self):
        entered, release = Event(), Event()
        original = self.driver.move_home
        def delayed_move_home():
            entered.set()
            release.wait(2)
            return original()
        with patch.object(self.driver, 'move_home', side_effect=delayed_move_home):
            pending = self.service.request('move_home', 'legacy')
            results = []
            thread = Thread(target=lambda: results.append(self.service.decide(pending['id'], True)))
            thread.start()
            self.assertTrue(entered.wait(1))
            self.service.stop_motion_oob()
            release.set()
            thread.join(2)
        self.assertEqual(results[0]['state'], 'failed')
        self.assertGreaterEqual(self.driver.stop_calls, 2)
        self.assertTrue(self.manager.execution_ownership()['outcome_unknown'])
        with self.assertRaises(MotionConflictError):
            self.service.request('move_home', 'legacy')
        self.service.reconcile_execution()

    def test_stop_cancels_pending_legacy_request(self):
        pending = self.service.request('move_home', 'legacy')
        self.service.stop_motion_oob()
        self.assertIsNone(self.service.pending)
        self.assertEqual(self.service.last['state'], 'cancelled')
        with self.assertRaises(RuntimeError):
            self.service.decide(pending['id'], True)
        self.assertEqual(self.driver.move_calls, 0)
        self.service.request('open_gripper', 'legacy')
        self.service.connect()
        self.assertIsNone(self.service.pending)
        self.assertEqual(self.service.last['state'], 'cancelled')

    def test_physical_reconciliation_requires_two_advancing_fake_frames(self):
        manager = MotionManager()
        manager.mark_execution_unknown()
        snap = {
            'driver': 'fairino', 'connected': True, 'stale': False,
            'robot_state': 'stopped', 'motion_complete': True,
            'controller_frame': 10, 'main_error_code': 0, 'sub_error_code': 0,
            'emergency_stop': False, 'collision_detected': False,
            'safety_stop0': False, 'safety_stop1': False,
        }
        with self.assertRaises(MotionConflictError):
            manager.reconcile_execution({**snap, 'stale': True})
        with self.assertRaises(MotionConflictError):
            manager.reconcile_execution(snap)
        with self.assertRaises(MotionConflictError):
            manager.reconcile_execution(snap)
        self.assertFalse(manager.reconcile_execution({**snap, 'controller_frame': 11})['execution_inhibited'])
    def test_single_wait_sequence_fails_on_reconnect(self):
        runner = ActionRunner(self.service, InlineTelemetry())
        runner.start('one-wait', [ActionStep(type='wait', wait_sec=0.4)])
        self.service.connect()
        runner._thread.join(1)
        self.assertFalse(runner.get_status()['running'])
        self.assertEqual(runner.get_status()['state'], 'failed')
        self.assertFalse(self.manager.execution_ownership()['active'])



if __name__ == '__main__':
    unittest.main()

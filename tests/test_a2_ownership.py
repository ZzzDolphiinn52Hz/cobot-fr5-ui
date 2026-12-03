"""Deterministic A2 ownership tests, MockDriver only."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event
import time
import unittest

from backend.action_manager import ActionRunner, ActionStep
from backend.motion_manager import MotionConflictError, MotionManager
from backend.motion_models import MotionRequestCreate
from backend.robot_service import RobotService
from drivers.mock_driver import MockDriver


class InlineTelemetry:
    def run_serialized(self, fn, *args):
        return fn(*args)


class A2OwnershipTests(unittest.TestCase):
    def setUp(self):
        self.driver = MockDriver([0, -30, 60, 0, 45, 0])
        self.service = RobotService(self.driver, motion_manager=MotionManager())
        self.service.connect()
        self.runner = ActionRunner(self.service, InlineTelemetry())

    def tearDown(self):
        if self.runner.get_status()['running']:
            self.runner._stop_event.set()
            self.runner._thread.join(2)
        self.service.disconnect()

    def test_wait_step_owns_execution_across_loops(self):
        self.runner.start('waits', [ActionStep(type='wait', wait_sec=0.3)], 2)
        deadline = time.monotonic() + 1
        while self.runner.get_status()['current_loop'] != 2 and time.monotonic() < deadline:
            with self.assertRaises(MotionConflictError):
                self.service.request_motion(MotionRequestCreate(command_type='move_home'))
            with self.assertRaises(MotionConflictError):
                self.service.request('move_home', 'legacy')
            time.sleep(0.01)
        self.assertEqual(self.runner.get_status()['current_loop'], 2)
        self.runner._thread.join(2)
        self.assertEqual(self.runner.get_status()['state'], 'completed')
        self.assertFalse(self.service.motion_manager.execution_ownership()['active'])

    def test_concurrent_acquisition_one_winner_and_stale_token(self):
        barrier = Barrier(8)
        def acquire(index):
            barrier.wait()
            try:
                return self.service.acquire_execution_lease(f'owner-{index}')
            except MotionConflictError:
                return None
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(acquire, range(8)))
        winners = [item for item in results if item]
        self.assertEqual(len(winners), 1)
        token, epoch = winners[0]
        with self.assertRaises(MotionConflictError):
            self.service.request_motion(MotionRequestCreate(command_type='move_home'))
        self.assertFalse(self.service.release_execution_lease('stale-token', epoch))
        self.assertTrue(self.service.release_execution_lease(token, epoch))
        with self.assertRaises(MotionConflictError):
            self.service.assert_execution_lease(token, epoch)

    def test_reconnect_invalidates_running_sequence(self):
        self.runner.start('waits', [ActionStep(type='wait', wait_sec=0.4), ActionStep(type='wait', wait_sec=0.4)])
        self.service.disconnect()
        self.service.connect()
        self.runner._thread.join(2)
        self.assertEqual(self.runner.get_status()['state'], 'failed')
        self.assertFalse(self.service.motion_manager.execution_ownership()['active'])

    def test_hand_guide_holds_lease_until_disabled(self):
        self.runner.set_drag_teach(True)
        with self.assertRaises(MotionConflictError):
            self.service.request_motion(MotionRequestCreate(command_type='move_home'))
        self.runner.set_drag_teach(False)
        self.assertFalse(self.service.motion_manager.execution_ownership()['active'])

    def test_unknown_outcome_preserves_ownership(self):
        token, epoch = self.service.acquire_execution_lease('teach_action')
        command = self.service.request_motion(MotionRequestCreate(
            command_type='move_j', requested_speed_pct=20,
            target={'joints_deg': [5, -30, 60, 0, 45, 0]}),
            lease_token=token, epoch=epoch)
        self.service.approve_motion(command['command_id'], lease_token=token, epoch=epoch)
        self.service.motion_manager.on_disconnect()
        self.assertFalse(self.service.release_execution_lease(token, epoch))
        ownership = self.service.motion_manager.execution_ownership()
        self.assertTrue(ownership['active'])
        self.assertTrue(ownership['execution_inhibited'])



if __name__ == '__main__':
    unittest.main()

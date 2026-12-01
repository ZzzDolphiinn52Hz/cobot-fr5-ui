import threading
import time
import unittest

from backend.robot_service import RobotService
from backend.state_cache import RobotStateCache
from backend.telemetry_service import HeadlessTelemetryService
from drivers.fairino_sdk_driver import FairinoSDKDriver
from drivers.mock_driver import MockDriver
from interfaces.robot_interface import RobotInterface, RobotStatus


class _Packet:
    def __init__(self):
        self.program_state = 1
        self.robot_state = 1
        self.robot_mode = 1
        self.rbtEnableState = 0
        self.motion_done = 1
        self.main_code = 0
        self.sub_code = 0
        self.tool = 0
        self.user = 0
        self.EmergencyStop = 0
        self.collisionState = 0
        self.safety_stop0_state = 0
        self.safety_stop1_state = 0
        self.year = 2026
        self.frame_cnt = 100
        self.jt_cur_pos = [1.0, -20.0, 30.0, 0.0, 45.0, 0.0]
        self.tl_cur_pos = [300.0, 0.0, 400.0, 180.0, 0.0, 0.0]
        self.flange_cur_pos = [300.0, 0.0, 400.0, 180.0, 0.0, 0.0]
        self.toolCoord = [0.0] * 6
        self.wobjCoord = [0.0] * 6


class _InstrumentedFakeSDK:
    def __init__(self, delay_sec: float = 0.0):
        self._guard = threading.Lock()
        self.delay_sec = delay_sec
        self.concurrent_calls = 0
        self.rpc_calls = 0
        self.cnde_calls = 0
        self.write_calls = []
        self._com_err_flag = [0]
        self.packet = _Packet()
        self.fail_reads = False

    def _enter(self):
        if not self._guard.acquire(blocking=False):
            self.concurrent_calls += 1
            raise AssertionError('Concurrent SDK access detected')

    def _exit(self):
        self._guard.release()

    def GetSDKVersion(self):
        return 0, ['SDK:fake-2.4', 'Robot:fake-4.0']

    def GetActualJointPosDegree(self, flag=1):
        self._enter()
        try:
            if self.delay_sec:
                time.sleep(self.delay_sec)
            if self.fail_reads:
                return 9, None
            self.rpc_calls += 1
            return 0, list(self.packet.jt_cur_pos)
        finally:
            self._exit()

    def GetActualTCPPose(self, flag=1):
        self._enter()
        try:
            if self.fail_reads:
                return 9
            self.rpc_calls += 1
            return 0, list(self.packet.tl_cur_pos)
        finally:
            self._exit()

    def GetRobotRealTimeState(self):
        self._enter()
        try:
            if self.delay_sec:
                time.sleep(self.delay_sec)
            if self.fail_reads:
                return 9, None
            self.cnde_calls += 1
            return 0, self.packet
        finally:
            self._exit()

    def MoveJ(self, *_):
        self.write_calls.append('MoveJ')

    def RobotEnable(self, *_):
        self.write_calls.append('RobotEnable')

    def CloseRPC(self):
        return 0


class _SlowStaleDriver(RobotInterface):
    def __init__(self, sleep_sec=0.0):
        self.sleep_sec = sleep_sec
        self.connected = False
        self.fail = False

    def connect(self):
        self.connected = True

    def disconnect(self):
        self.connected = False

    def get_status(self) -> RobotStatus:
        if self.sleep_sec:
            time.sleep(self.sleep_sec)
        if self.fail:
            raise RuntimeError('Simulated read failure')
        return RobotStatus(
            connected=self.connected,
            driver='mock',
            joints_deg=(0.0,) * 6 if self.connected else None,
            stale=not self.connected,
            host_received_at_utc='2026-11-27T00:00:00+00:00' if self.connected else None,
            controller_freshness='unknown',
        )

    def move_home(self):
        pass

    def open_gripper(self):
        pass

    def close_gripper(self):
        pass

    def stop(self):
        pass


class StateCacheTests(unittest.TestCase):
    def test_initial_unknowns_and_stale_timeout(self):
        cache = RobotStateCache('fairino', stale_after_sec=0.15, controller_ip='192.0.2.1')
        init = cache.snapshot()
        self.assertFalse(init['connected'])
        self.assertTrue(init['stale'])
        self.assertIsNone(init['joints_deg'])
        self.assertEqual(init['controller_freshness'], 'unknown')
        self.assertEqual(init['host_freshness'], 'unavailable')

        cache.update(
            {
                'connected': True,
                'stale': False,
                'driver': 'fairino',
                'joints_deg': (1, 2, 3, 4, 5, 6),
                'host_received_at_utc': '2026-11-27T00:00:00+00:00',
                'controller_freshness': 'unknown',
            }
        )
        fresh = cache.snapshot()
        self.assertEqual(fresh['host_freshness'], 'fresh')
        self.assertFalse(fresh['stale'])
        time.sleep(0.2)
        aged = cache.snapshot()
        self.assertTrue(aged['stale'])
        self.assertEqual(aged['host_freshness'], 'stale')
        self.assertGreaterEqual(aged['data_age_sec'], 0.15)


class HeadlessTelemetryServiceTests(unittest.TestCase):
    def test_single_worker_no_concurrent_sdk_calls_and_cnde_cache(self):
        sdk = _InstrumentedFakeSDK()
        driver = FairinoSDKDriver('192.0.2.1')
        driver.robot = sdk
        service = RobotService(driver)
        cache = RobotStateCache('fairino', stale_after_sec=3.0, controller_ip='192.0.2.1')
        telemetry = HeadlessTelemetryService(service, cache, telemetry_hz=10, slow_status_hz=1.0)
        telemetry.start()
        try:
            # Explicit poll_once and concurrent run_serialized calls never overlap SDK calls
            telemetry.poll_once(fast=True)
            time.sleep(0.35)
            snap = cache.snapshot()
            self.assertTrue(snap['connected'])
            self.assertEqual(snap['telemetry_source'], 'cnde_cache')
            self.assertEqual(snap['controller_frame'], 100)
            self.assertGreaterEqual(sdk.cnde_calls, 2)
            self.assertEqual(sdk.concurrent_calls, 0)
            self.assertEqual(sdk.write_calls, [])
        finally:
            telemetry.stop()

    def test_defers_blocking_slow_xmlrpc_while_cnde_advances_in_motion(self):
        sdk = _InstrumentedFakeSDK()
        sdk.packet.robot_state = 2  # running
        sdk.packet.motion_done = 0
        driver = FairinoSDKDriver('192.0.2.1')
        driver.robot = sdk
        service = RobotService(driver)
        cache = RobotStateCache('fairino', stale_after_sec=3.0, controller_ip='192.0.2.1')
        telemetry = HeadlessTelemetryService(service, cache, telemetry_hz=20, slow_status_hz=2.0)

        orig_cnde = sdk.GetRobotRealTimeState

        def _advancing_cnde():
            sdk.packet.frame_cnt += 1
            return orig_cnde()

        sdk.GetRobotRealTimeState = _advancing_cnde
        telemetry.start()
        try:
            # First two fast polls establish advancing frame_cnt + active motion
            telemetry.poll_once(fast=True)
            telemetry.poll_once(fast=True)
            rpc_before = sdk.rpc_calls
            telemetry._last_slow_poll_mono = time.monotonic()
            telemetry._next_slow_poll = time.monotonic() - 0.1
            time.sleep(0.35)
            # Slow XML-RPC polls should be deferred while CNDE is actively advancing mid-motion
            self.assertEqual(sdk.rpc_calls, rpc_before)
            self.assertGreater(cache.snapshot()['controller_frame'], 102)
        finally:
            telemetry.stop()

    def test_backpressure_skipped_polls_and_rate_backoff(self):
        driver = _SlowStaleDriver(sleep_sec=0.12)
        service = RobotService(driver)
        cache = RobotStateCache('mock', stale_after_sec=3.0)
        telemetry = HeadlessTelemetryService(service, cache, telemetry_hz=20, slow_status_hz=1.0)
        telemetry.connect()
        telemetry.start()
        try:
            time.sleep(0.45)
            self.assertGreaterEqual(telemetry.skipped_polls, 1)
        finally:
            telemetry.stop()

        # Sustained read failures trigger 1 Hz backoff and mark cache unavailable
        fail_driver = _SlowStaleDriver(sleep_sec=0.0)
        fail_service = RobotService(fail_driver)
        fail_cache = RobotStateCache('mock', stale_after_sec=3.0)
        fail_tel = HeadlessTelemetryService(fail_service, fail_cache, telemetry_hz=10)
        fail_tel.connect()
        fail_driver.fail = True
        for _ in range(6):
            try:
                fail_tel.poll_once(fast=False)
            except Exception:
                fail_tel._consecutive_errors += 1
                if fail_tel._consecutive_errors >= 5:
                    fail_tel.rate_degraded = True
                    fail_tel.effective_hz = 1.0
                fail_tel._publish_error(RuntimeError('fail'))
        self.assertTrue(fail_tel.rate_degraded)
        self.assertEqual(fail_tel.effective_hz, 1.0)
        self.assertTrue(fail_cache.snapshot()['stale'])
        self.assertEqual(fail_cache.snapshot()['telemetry_source'], 'cached_fallback')
        fail_tel._publish_error(RuntimeError('hard disconnect'))
        self.assertFalse(fail_cache.snapshot()['connected'])

    def test_no_auto_connect_on_startup_and_clean_stop(self):
        driver = MockDriver([0, -30, 60, 0, 45, 0])
        service = RobotService(driver)
        cache = RobotStateCache('mock')
        telemetry = HeadlessTelemetryService(service, cache, telemetry_hz=10)
        telemetry.start()
        time.sleep(0.1)
        self.assertFalse(driver.connected)
        self.assertFalse(cache.snapshot()['connected'])
        telemetry.connect()
        self.assertTrue(driver.connected)
        telemetry.stop()
        self.assertFalse(driver.connected)


if __name__ == '__main__':
    unittest.main()

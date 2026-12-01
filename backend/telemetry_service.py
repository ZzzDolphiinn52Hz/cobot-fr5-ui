"""Headless telemetry acquisition service independent of PySide6/Qt."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import logging
from threading import Event, Lock, Thread
import time
from typing import Callable

from backend.robot_service import RobotService
from backend.state_cache import RobotStateCache

log = logging.getLogger(__name__)


class HeadlessTelemetryService:
    """Owns the single serialized worker executor for RobotService in headless mode.

    - Never calls SDK from the asyncio event loop or multiple concurrent workers.
    - Skips/coalesces polling ticks when the single worker is busy.
    - Backs off to 1 Hz on sustained slow or stale reads.
    - Never auto-connects physical hardware on startup.
    """

    def __init__(
        self,
        service: RobotService,
        state_cache: RobotStateCache,
        *,
        telemetry_hz: int = 10,
        slow_status_hz: float = 1.0,
        on_snapshot: Callable[[dict], None] | None = None,
    ):
        self.service = service
        self.state_cache = state_cache
        self.telemetry_hz = max(1, min(30, int(telemetry_hz)))
        self.slow_status_hz = max(0.5, min(2.0, float(slow_status_hz)))
        self.effective_hz = float(self.telemetry_hz)
        self.on_snapshot = on_snapshot

        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix='headless-robot-sdk')
        self._op_lock = Lock()
        self._stop_event = Event()
        self._wake_event = Event()
        self._thread: Thread | None = None
        self._poll_future = None

        self.running = False
        self.skipped_polls = 0
        self.rate_degraded = False
        self._consecutive_errors = 0
        self._consecutive_slow_reads = 0
        self._next_slow_poll = 0.0
        self._last_slow_poll_mono = 0.0
        self._cnde_active_motion = False
        self._last_connected = False
        self._reschedule_now = False

    def start(self):
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._wake_event.clear()
        self.running = True
        self._next_slow_poll = time.monotonic()
        self._thread = Thread(target=self._loop, name='headless-telemetry-loop', daemon=True)
        self._thread.start()

    def stop(self):
        self.running = False
        self._stop_event.set()
        self._wake_event.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=3.0)
        self._thread = None
        try:
            self.run_serialized(self.service.disconnect)
        except Exception as exc:
            log.warning('Error during headless service disconnect: %s', exc)
        self._executor.shutdown(wait=True)

    def run_serialized(self, fn, *args, **kwargs):
        """Execute a synchronous RobotService call on the single SDK worker thread."""
        with self._op_lock:
            fut = self._executor.submit(fn, *args, **kwargs)
            return fut.result()

    def connect(self) -> dict:
        self._consecutive_errors = 0
        self._consecutive_slow_reads = 0
        self.rate_degraded = False
        self.effective_hz = float(self.telemetry_hz)
        self.run_serialized(self.service.connect)
        status = self.run_serialized(self.service.get_status, False)
        self._last_connected = bool(status.get('connected'))
        snap = self._publish(status)
        self._reschedule_now = True
        self._wake_event.set()
        return snap

    def disconnect(self) -> dict:
        self.run_serialized(self.service.disconnect)
        self._last_connected = False
        self._consecutive_errors = 0
        self._consecutive_slow_reads = 0
        self.rate_degraded = False
        self.effective_hz = float(self.telemetry_hz)
        status = self.run_serialized(self.service.get_status, False)
        snap = self._publish(status)
        self._wake_event.set()
        return snap

    def poll_once(self, fast: bool = False) -> dict:
        status = self.run_serialized(self.service.get_status, fast)
        self._evaluate_health(status)
        return self._publish(status)

    def _publish(self, status: dict) -> dict:
        snap = self.state_cache.update(
            status,
            skipped_polls=self.skipped_polls,
            rate_degraded=self.rate_degraded,
            effective_poll_hz=self.effective_hz if status.get('connected') else 1.0,
        )
        if self.on_snapshot is not None:
            try:
                self.on_snapshot(snap)
            except Exception as exc:
                log.debug('on_snapshot callback error: %s', exc)
        return snap

    def _publish_error(self, exc: Exception) -> dict:
        snap = self.state_cache.mark_unavailable(
            f'Telemetry read error: {exc}',
            skipped_polls=self.skipped_polls,
            rate_degraded=self.rate_degraded,
            effective_poll_hz=1.0 if self.rate_degraded else self.effective_hz,
        )
        if self.on_snapshot is not None:
            try:
                self.on_snapshot(snap)
            except Exception as cb_exc:
                log.debug('on_snapshot callback error: %s', cb_exc)
        return snap

    def _evaluate_health(self, status: dict):
        connected = bool(status.get('connected'))
        self._last_connected = connected
        if not connected:
            self._consecutive_errors = 0
            self._consecutive_slow_reads = 0
            self._cnde_active_motion = False
            self.rate_degraded = False
            self.effective_hz = float(self.telemetry_hz)
            return

        cnde_live = (
            status.get('telemetry_source') == 'cnde_cache'
            and status.get('controller_freshness') == 'cnde_frame_cnt_advancing'
            and not status.get('stale')
        )
        moving = status.get('motion_complete') is False or status.get('robot_state') in ('running', 'drag')
        self._cnde_active_motion = bool(cnde_live and moving)

        if status.get('stale'):
            self._consecutive_errors += 1
        else:
            self._consecutive_errors = 0

        rd = status.get('read_duration_ms')
        if rd is not None and rd > 250.0:
            self._consecutive_slow_reads += 1
        else:
            self._consecutive_slow_reads = 0

        if not self.rate_degraded and (self._consecutive_errors >= 5 or self._consecutive_slow_reads >= 5):
            self.rate_degraded = True
            self.effective_hz = 1.0
            log.warning('Headless telemetry rate backed off to 1 Hz due to repeated slow/stale reads.')

    def _poll_interval(self) -> float:
        if not self._last_connected:
            return 1.0
        return 1.0 / max(1.0, self.effective_hz)

    def _submit_poll(self, fast: bool):
        if not self._op_lock.acquire(blocking=False):
            self.skipped_polls += 1
            return
        try:
            self._poll_future = self._executor.submit(self.service.get_status, fast)
            self._poll_future.add_done_callback(lambda _f: self._wake_event.set())
        except Exception:
            self._op_lock.release()
            raise

    def _loop(self):
        next_poll = time.monotonic()
        last_poll_started = next_poll
        while not self._stop_event.is_set():
            if self._reschedule_now:
                self._reschedule_now = False
                next_poll = time.monotonic()
            now = time.monotonic()
            if self._poll_future is not None:
                if self._poll_future.done():
                    fut = self._poll_future
                    self._poll_future = None
                    try:
                        status = fut.result()
                    except Exception as exc:
                        self._op_lock.release()
                        self._consecutive_errors += 1
                        if not self.rate_degraded and self._consecutive_errors >= 5:
                            self.rate_degraded = True
                            self.effective_hz = 1.0
                        self._publish_error(exc)
                    else:
                        self._op_lock.release()
                        self._evaluate_health(status)
                        self._publish(status)
                    interval = self._poll_interval()
                    next_poll = max(time.monotonic(), last_poll_started + interval)
                elif now >= next_poll:
                    # Skip/coalesce overlapping poll when single worker is busy.
                    self.skipped_polls += 1
                    next_poll = now + self._poll_interval()

            if self._poll_future is None and time.monotonic() >= next_poll:
                now = time.monotonic()
                use_fast = now < self._next_slow_poll
                if not use_fast and self._cnde_active_motion and (now - self._last_slow_poll_mono) < 5.0:
                    # Avoid mid-motion blocking XML-RPC stalls while CNDE frame_cnt is actively advancing.
                    use_fast = True
                if not use_fast:
                    self._last_slow_poll_mono = now
                    self._next_slow_poll = now + (1.0 / self.slow_status_hz)
                try:
                    last_poll_started = now
                    self._submit_poll(use_fast)
                except RuntimeError:
                    # Executor shutting down.
                    break
                next_poll = last_poll_started + self._poll_interval()

            wait_sec = max(0.001, next_poll - time.monotonic())
            self._wake_event.wait(timeout=wait_sec)
            self._wake_event.clear()

        if self._poll_future is not None:
            try:
                self._poll_future.result(timeout=1.0)
            except Exception:
                pass
            finally:
                self._poll_future = None
                if self._op_lock.locked():
                    self._op_lock.release()

import logging
import time
import uuid
from dataclasses import asdict
from collections import deque
from threading import RLock
from interfaces.robot_interface import RobotInterface
from backend.motion_manager import MotionManager, PhysicalMotionBlockedError, MotionConflictError
from backend.motion_models import MotionRequestCreate

log = logging.getLogger(__name__)
COMMANDS = ('move_home', 'open_gripper', 'close_gripper')


class RobotService:
    """Single command owner shared by GUI, Web, and MCP. Approval is local-only."""

    def __init__(self, driver: RobotInterface, ttl=60, position_manager=None, stale_after_sec=3.0, motion_manager=None):
        self.driver = driver
        self.ttl = float(ttl)
        if not 0 < self.ttl <= 300:
            raise ValueError('TTL must be in (0, 300] seconds')
        self.lock = RLock()
        self.pending = None
        self.deadline = 0.0
        self.last = None
        self.history = deque(maxlen=20)
        self.position_manager = position_manager
        self.stale_after_sec = float(stale_after_sec)
        self.motion_manager = motion_manager or MotionManager(ttl_sec=self.ttl)
        self._last_status = None
        self._last_received_monotonic = None
        self._sample_times = deque(maxlen=30)
        self._last_read_duration_ms = None
        self._next_gripper_feedback_at = 0.0
        self.connection_epoch = 0
        self._status_generation = 0

    def _expire(self):
        if self.pending and time.monotonic() >= self.deadline:
            self._finish('expired')

    def _finish(self, state, detail=''):
        self.last = dict(self.pending, state=state, detail=detail)
        self.history.appendleft(self.last.copy())
        log.info('Request %s: %s', self.last['id'], state)
        self.pending = None
        return self.last.copy()

    def connect(self):
        with self.lock:
            self.connection_epoch += 1
            if self.pending:
                self._finish('cancelled', 'Reconnected')
            self.motion_manager.on_disconnect(self._stop_callable())
            self.driver.connect()
            self._last_status = None
            self._last_received_monotonic = None
            self._sample_times.clear()
            self._last_read_duration_ms = None
            self.motion_manager.clear_stationary_verification()

    def disconnect(self):
        with self.lock:
            self.connection_epoch += 1
            if self.pending:
                self._finish('cancelled', 'Disconnected')
            self.motion_manager.on_disconnect(self._stop_callable())
            self.driver.disconnect()
            self._last_status = None
            self._last_received_monotonic = None
            self._sample_times.clear()
            self._last_read_duration_ms = None

    def _sample_rate_hz(self):
        if len(self._sample_times) < 2:
            return None
        span = self._sample_times[-1] - self._sample_times[0]
        if span <= 0:
            return None
        return round((len(self._sample_times) - 1) / span, 2)

    def _decorate(self, status, read_duration_ms=None):
        result = asdict(status)
        age = 0.0 if self._last_received_monotonic is None else max(0.0, time.monotonic() - self._last_received_monotonic)
        result['data_age_sec'] = round(age, 3) if result.get('host_received_at_utc') else None
        result['stale'] = bool(result.get('stale')) or not result.get('connected') or age > self.stale_after_sec
        if result.get('connected') and not result['stale']:
            result['host_freshness'] = 'fresh'
        elif result.get('connected'):
            result['host_freshness'] = 'stale'
        else:
            result['host_freshness'] = 'unavailable'
        if read_duration_ms is not None:
            result['read_duration_ms'] = round(float(read_duration_ms), 2)
        elif self._last_read_duration_ms is not None:
            result['read_duration_ms'] = self._last_read_duration_ms
        result['sample_rate_hz'] = self._sample_rate_hz() if result.get('connected') else 0.0
        return result

    def _read_status(self, allow_cached=True, fast=False):
        try:
            t0 = time.monotonic()
            if fast and getattr(self.driver, 'supports_fast_status', False):
                status = self.driver.get_status(fast=True)
            else:
                status = self.driver.get_status()
            duration_ms = round((time.monotonic() - t0) * 1000.0, 2)
            now = time.monotonic()
            self._last_received_monotonic = now
            self._last_read_duration_ms = duration_ms
            if status.connected and not status.stale and status.joints_deg is not None:
                self._sample_times.append(now)
            else:
                self._sample_times.clear()
            decorated = self._decorate(status, read_duration_ms=duration_ms)
            self._status_generation += 1
            decorated['status_generation'] = self._status_generation
            self._read_gripper_feedback(decorated)
            self._last_status = dict(decorated)
            return decorated
        except Exception as exc:
            if not allow_cached or self._last_status is None:
                raise
            cached = self._last_status.copy()
            age = max(0.0, time.monotonic() - self._last_received_monotonic)
            cached['data_age_sec'] = round(age, 3)
            cached['stale'] = True
            cached['telemetry_source'] = 'cached_fallback'
            cached['sample_rate_hz'] = 0.0
            cached['diagnostics'] = tuple(cached.get('diagnostics') or ()) + (f'Latest read failed: {exc}',)
            return cached

    def _read_gripper_feedback(self, status: dict) -> None:
        if not status['connected'] or status['stale'] or time.monotonic() < self._next_gripper_feedback_at:
            return
        read = getattr(self.driver, 'read_gripper_motion_feedback', None)
        if not callable(read) or not self.motion_manager.needs_gripper_feedback(status):
            return
        self._next_gripper_feedback_at = time.monotonic() + 0.5
        try:
            feedback = read()
        except Exception as exc:
            status['diagnostics'] = tuple(status['diagnostics']) + (f'Gripper feedback unavailable: {type(exc).__name__}',)
        else:
            if feedback is not None:
                status['gripper_motion_feedback'] = feedback

    def get_status(self, fast=False):
        with self.lock:
            self._expire()
            try:
                status = self._read_status(allow_cached=True, fast=fast)
            except Exception:
                if self.pending:
                    self._finish('cancelled', 'Status error')
                self.motion_manager.on_disconnect(self._stop_callable())
                raise
            self.motion_manager.refresh_from_status(status)
            return dict(
                status,
                pending=self.pending.copy() if self.pending else None,
                last_request=self.last.copy() if self.last else None,
                request_history=list(self.history),
            )

    def request(self, command, source):
        with self.lock:
            self._expire()
            self.motion_manager.assert_legacy_available(self.connection_epoch)
            if command not in COMMANDS:
                raise ValueError('Command not allowed')
            state = self.driver.get_status()
            if not (state.connected and not state.stale and state.motion_supported and state.driver == 'mock'):
                raise RuntimeError('Commands are allowed only with fresh telemetry in connected mock mode')
            if self.pending:
                raise RuntimeError('Another request is awaiting operator approval')
            self.pending = dict(
                id=uuid.uuid4().hex,
                command=command,
                source=source,
                state='pending',
                expires_in_sec=self.ttl,
            )
            self.deadline = time.monotonic() + self.ttl
            log.info('Request %s: %s from %s', self.pending['id'], command, source)
            return self.pending.copy()

    def decide(self, request_id, approve):
        with self.lock:
            self._expire()
            if not self.pending or self.pending['id'] != request_id:
                raise RuntimeError('No matching pending request; it may have expired')
            if not approve:
                return self._finish('rejected')
            self.motion_manager.assert_legacy_available(self.connection_epoch)
            token = None
            epoch = self.connection_epoch
            try:
                state = self.driver.get_status()
                if not (state.connected and not state.stale and state.motion_supported and state.driver == 'mock'):
                    raise RuntimeError('Mock-only gate or connection check failed')
                token = self.motion_manager.acquire_execution_lease('legacy', epoch)
                generation = self.motion_manager.execution_ownership()['generation']
                getattr(self.driver, self.pending['command'])()
                if generation != self.motion_manager.execution_ownership()['generation']:
                    try:
                        self._stop_callable()()
                    except Exception:
                        pass
                    self.motion_manager.mark_execution_unknown()
                    return self._finish('failed', 'STOP invalidated legacy execution; reconciliation required.')
            except Exception as exc:
                if token:
                    self.motion_manager.release_execution_lease(token, epoch)
                return self._finish('failed', str(exc))
            self.motion_manager.release_execution_lease(token, epoch)
            return self._finish('executed', 'Simulation only')

    def cancel_pending(self):
        with self.lock:
            self._expire()
            return self._finish('cancelled', 'Operator cancellation') if self.pending else None

    def capture_position(self, name, overwrite=False):
        with self.lock:
            if self.position_manager is None:
                raise RuntimeError('Position storage is not configured')
            status = self._read_status(allow_cached=False)
            if not status.get('connected') or status.get('stale') or status.get('joints_deg') is None:
                raise RuntimeError('A fresh connected joint snapshot is required')
            return self.position_manager.save_snapshot(name, status, overwrite=overwrite)

    def list_positions(self, driver=None):
        with self.lock:
            if self.position_manager is None:
                return []
            return self.position_manager.list_positions(driver=driver)

    def delete_position(self, name):
        with self.lock:
            if self.position_manager is None:
                raise RuntimeError('Position storage is not configured')
            self.position_manager.delete(name)
            return {'deleted': name}

    # -------------------- Phase 3.1 / 3.2 Motion Orchestration --------------------

    def _fresh_status_for_motion(self, *, fast: bool = False) -> dict:
        try:
            return self._read_status(allow_cached=True, fast=fast)
        except Exception:
            if self._last_status is not None:
                snap = self._last_status.copy()
                snap['stale'] = True
                snap['connected'] = False
                return snap
            return {'driver': 'unknown', 'connected': False, 'stale': True, 'host_freshness': 'unavailable'}

    def get_motion_capabilities(self) -> dict:
        with self.lock:
            snap = self._fresh_status_for_motion(fast=True)
            return self.motion_manager.get_capabilities(snap).model_dump()

    def get_motion_status(self) -> dict:
        with self.lock:
            snap = self._fresh_status_for_motion(fast=True)
            return self.motion_manager.get_status(snap)

    def list_motion_commands(self) -> list[dict]:
        with self.lock:
            snap = self._fresh_status_for_motion(fast=True)
            return self.motion_manager.list_commands(snap)

    def get_motion_command(self, command_id: str) -> dict:
        with self.lock:
            snap = self._fresh_status_for_motion(fast=True)
            return self.motion_manager.get_command(command_id, snap)

    def settle_unverified_gripper(self, command_id: str) -> dict:
        with self.lock:
            snap = self._fresh_status_for_motion()
            return self.motion_manager.settle_unverified_gripper(command_id, snap)

    def verify_stationary(self, fr5_model=None) -> dict:
        with self.lock:
            verifier = getattr(self.driver, 'verify_stationary', None)
            if not callable(verifier):
                raise RuntimeError('Active driver does not implement stationary verification.')
            try:
                report = verifier(fr5_model=fr5_model)
            except TypeError:
                report = verifier()
            return self.motion_manager.record_stationary_verification(report)

    def acquire_execution_lease(self, owner: str) -> tuple[str, int]:
        with self.lock:
            self._expire()
            if self.pending:
                raise MotionConflictError('Legacy command is awaiting operator approval.')
            return self.motion_manager.acquire_execution_lease(owner, self.connection_epoch), self.connection_epoch

    def release_execution_lease(self, token: str, epoch: int) -> bool:
        return self.motion_manager.release_execution_lease(token, epoch)

    def assert_execution_lease(self, token: str | None, epoch: int) -> None:
        if epoch != self.connection_epoch:
            raise MotionConflictError('Robot connection changed during execution.')
        self.motion_manager.assert_execution_lease(token, epoch)

    def request_motion(self, req: MotionRequestCreate, *, lease_token: str | None = None, epoch: int | None = None) -> dict:
        with self.lock:
            self._expire()
            if self.pending:
                raise MotionConflictError('Legacy command is awaiting operator approval.')
            snap = self._fresh_status_for_motion()
            return self.motion_manager.request_command(req, snap, lease_token=lease_token, epoch=self.connection_epoch if epoch is None else epoch).model_dump()

    def approve_motion(self, command_id: str, dispatch_allowed=None, *, lease_token: str | None = None, epoch: int | None = None) -> dict:
        with self.lock:
            snap = self._fresh_status_for_motion()

        def _execute(cmd, sim_mode):
            active_driver = snap.get('driver')
            if active_driver == 'mock':
                if cmd.command_type == 'move_j':
                    return self.driver.move_joints(
                        cmd.target.joints_deg,
                        speed_pct=cmd.requested_speed_pct,
                        simulate_mode=sim_mode,
                    )
                if cmd.command_type == 'jog':
                    return self.driver.start_jog(
                        cmd.target.jog_axis,
                        cmd.target.jog_direction,
                        cmd.target.jog_step,
                        frame=cmd.target.jog_frame or 'joint',
                        speed_pct=cmd.requested_speed_pct,
                    )
                if cmd.command_type == 'set_speed':
                    return self.driver.set_speed_override(cmd.requested_speed_pct)
                if cmd.command_type == 'activate_gripper':
                    return self.driver.activate_gripper(index=cmd.target.gripper_index or 2, action=1)
                if cmd.command_type == 'reset_gripper':
                    return self.driver.activate_gripper(index=cmd.target.gripper_index or 2, action=0)
                if cmd.command_type == 'set_gripper':
                    return self.driver.move_gripper(
                        cmd.target.gripper_pos_pct if cmd.target.gripper_pos_pct is not None else 100.0,
                        speed_pct=cmd.requested_speed_pct,
                        force_pct=cmd.target.gripper_force_pct if cmd.target.gripper_force_pct is not None else 50.0,
                        index=cmd.target.gripper_index or 2,
                    )
                if cmd.command_type in ('move_home', 'open_gripper', 'close_gripper'):
                    getattr(self.driver, cmd.command_type)()
                    return 0
                if cmd.command_type == 'stop':
                    self.driver.stop()
                    return 0
            elif active_driver == 'fairino':
                resolved_tool_id = cmd.target.tool_id if cmd.target.tool_id is not None else snap.get('tool_id')
                resolved_wobj_id = (
                    cmd.target.workobject_id if cmd.target.workobject_id is not None else snap.get('workobject_id')
                )
                if cmd.command_type == 'move_j' and self.motion_manager.physical_movej_enabled:
                    return self.driver.move_joints(
                        cmd.target.joints_deg,
                        speed_pct=cmd.requested_speed_pct,
                        tool_id=resolved_tool_id,
                        workobject_id=resolved_wobj_id,
                    )
                if cmd.command_type == 'move_l' and self.motion_manager.physical_movel_enabled:
                    return self.driver.move_linear(
                        cmd.target.pose_mm_deg,
                        speed_pct=cmd.requested_speed_pct,
                        tool_id=resolved_tool_id,
                        workobject_id=resolved_wobj_id,
                    )
                if cmd.command_type == 'jog' and self.motion_manager.physical_jog_enabled:
                    return self.driver.start_jog(
                        cmd.target.jog_axis,
                        cmd.target.jog_direction,
                        cmd.target.jog_step,
                        frame=cmd.target.jog_frame or 'joint',
                        speed_pct=cmd.requested_speed_pct,
                    )
                if cmd.command_type == 'enable' and self.motion_manager.physical_service_controls_enabled:
                    return self.driver.set_robot_enable(True)
                if cmd.command_type == 'disable' and self.motion_manager.physical_service_controls_enabled:
                    return self.driver.set_robot_enable(False)
                if cmd.command_type == 'reset_error' and self.motion_manager.physical_service_controls_enabled:
                    return self.driver.reset_all_error()
                if cmd.command_type == 'activate_gripper' and self.motion_manager.physical_service_controls_enabled:
                    return self.driver.activate_gripper(index=cmd.target.gripper_index or 2, action=1)
                if cmd.command_type == 'reset_gripper' and self.motion_manager.physical_service_controls_enabled:
                    return self.driver.activate_gripper(index=cmd.target.gripper_index or 2, action=0)
                if cmd.command_type == 'set_gripper' and self.motion_manager.physical_service_controls_enabled:
                    return self.driver.move_gripper(
                        cmd.target.gripper_pos_pct if cmd.target.gripper_pos_pct is not None else 100.0,
                        speed_pct=cmd.requested_speed_pct,
                        force_pct=cmd.target.gripper_force_pct if cmd.target.gripper_force_pct is not None else 50.0,
                        index=cmd.target.gripper_index or 2,
                    )
                if cmd.command_type == 'open_gripper' and self.motion_manager.physical_service_controls_enabled:
                    return self.driver.open_gripper()
                if cmd.command_type == 'close_gripper' and self.motion_manager.physical_service_controls_enabled:
                    return self.driver.close_gripper()
                if cmd.command_type == 'stop' and (
                    self.motion_manager.physical_movej_enabled
                    or self.motion_manager.physical_jog_enabled
                    or self.motion_manager.physical_movel_enabled
                    or self.motion_manager.physical_service_controls_enabled
                ):
                    return self.driver.stop()

            raise PhysicalMotionBlockedError(
                f'Command {cmd.command_type!r} on driver={active_driver!r} is disabled in Phase 3.2.'
            )

        record = self.motion_manager.approve_command(command_id, snap, _execute, dispatch_allowed, lease_token=lease_token, epoch=self.connection_epoch if epoch is None else epoch)
        with self.lock:
            post = self._fresh_status_for_motion()
            try:
                return self.motion_manager.get_command(record.command_id, post)
            except Exception:
                return record.model_dump()

    def reject_motion(self, command_id: str, reason: str = 'Operator rejected request.') -> dict:
        with self.lock:
            return self.motion_manager.reject_command(command_id, reason=reason).model_dump()

    def cancel_motion(self, command_id: str, reason: str = 'Operator cancelled request.') -> dict:
        with self.lock:
            return self.motion_manager.cancel_command(command_id, reason=reason).model_dump()

    def reconcile_execution(self) -> dict:
        with self.lock:
            snap = self._fresh_status_for_motion()
            try:
                return self.motion_manager.reconcile_execution(snap)
            except MotionConflictError as exc:
                if 'second fresh controller frame' not in str(exc).lower():
                    raise
            # Observe a genuine second advancing controller frame within a short window
            # so a single explicit operator reconciliation succeeds when live CNDE is advancing.
            last_exc: Exception | None = None
            for _ in range(5):
                time.sleep(0.06)
                snap2 = self._fresh_status_for_motion()
                try:
                    return self.motion_manager.reconcile_execution(snap2)
                except MotionConflictError as exc:
                    last_exc = exc
                    if 'not advanced' not in str(exc).lower():
                        raise
            if last_exc is not None:
                raise last_exc
            raise MotionConflictError('Controller frame has not advanced.')

    def stop_motion(self) -> dict | None:
        return self.stop_motion_oob()

    def _stop_callable(self):
        oob_stop = getattr(self.driver, 'stop_out_of_band', None)
        return oob_stop if callable(oob_stop) else self.driver.stop

    def stop_motion_oob(self) -> dict | None:
        """Execute out-of-band software stop WITHOUT blocking on RobotService.lock or telemetry queue."""
        last_driver = (self._last_status or {}).get('driver')
        if not last_driver:
            # Fallback inspect driver metadata directly without locking
            last_driver = 'fairino' if hasattr(self.driver, 'ip') else 'mock'
        stop_fn = self._stop_callable()
        res = self.motion_manager.request_stop(last_driver, stop_fn)
        # Update non-blocking if possible; otherwise return stop_requested cleanly
        if self.lock.acquire(blocking=False):
            try:
                if self.pending:
                    self._finish('cancelled', 'Software Stop')
                post = self._fresh_status_for_motion()
                self.motion_manager.refresh_from_status(post)
                return self.motion_manager.get_command(res.command_id, post) if res is not None else None
            finally:
                self.lock.release()
        return res.model_dump() if res is not None else None

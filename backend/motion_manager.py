"""Backend Motion Manager: state machine, Phase 3.3 Jog/Teach caps, interlocks & FSM."""
from __future__ import annotations

from collections import deque
from datetime import datetime, timedelta, timezone
from threading import RLock
import time
from typing import Any
import uuid

from backend.motion_models import (
    ALLOWED_STATE_TRANSITIONS,
    InterlockCheckItem,
    MotionCapabilitiesModel,
    MotionCommandRecord,
    MotionRequestCreate,
    StateTransitionEntry,
    TERMINAL_LIFECYCLE_STATES,
    utc_now_iso,
)


FR5_URDF_LIMITS_DEG: list[tuple[float, float]] = [
    (-175.0, 175.0),
    (-265.0, 85.0),
    (-162.0, 162.0),
    (-265.0, 85.0),
    (-175.0, 175.0),
    (-175.0, 175.0),
]

FAIRINO_READ_ONLY_REASONS = [
    'Controller physical motion is disabled by configuration (`read_only: true` or `physical_movej_enabled: false` / `physical_jog_enabled: false`).',
    'Set `read_only: false` and opt in via `motion.physical_movej_enabled` / `motion.physical_jog_enabled` in `config/robot_config.local.yaml`, then run Stationary Verification.',
]


class MotionError(RuntimeError):
    """Base error raised by MotionManager with explicit HTTP-friendly code."""

    def __init__(self, code: str, message: str, status_code: int = 400):
        self.code = code
        self.status_code = status_code
        super().__init__(message)


class PhysicalMotionBlockedError(MotionError):
    """Raised whenever an operation would require locked physical robot motion."""

    def __init__(self, message: str):
        super().__init__('physical_motion_blocked', message, status_code=403)


class MotionConflictError(MotionError):
    """Raised on duplicate or concurrent motion command attempts."""

    def __init__(self, message: str):
        super().__init__('motion_conflict', message, status_code=409)


class MotionNotFoundError(MotionError):
    def __init__(self, command_id: str):
        super().__init__('motion_command_not_found', f'Motion command {command_id!r} was not found.', status_code=404)


class MotionManager:
    """Thread-safe coordinator managing motion requests, validation, supervised caps, and FSM transitions."""

    GRIPPER_FEEDBACK_TIMEOUT_SEC = 12.0
    GRIPPER_POSITION_TOLERANCE_PCT = 2

    def __init__(
        self,
        *,
        robot_id: str = 'fr5_primary',
        ttl_sec: float = 60.0,
        execution_timeout_sec: float = 12.0,
        history_size: int = 50,
        physical_movej_enabled: bool = False,
        physical_jog_enabled: bool = False,
        physical_movel_enabled: bool = False,
        physical_service_controls_enabled: bool = False,
        unrestricted_limits: bool = False,
        require_stationary_check: bool = True,
        max_step_deg: float = 5.0,
        max_teach_step_deg: float = 15.0,
        max_jog_step_deg: float = 5.0,
        max_speed_pct: float = 10.0,
    ):
        self.ttl_sec = float(ttl_sec)
        self.execution_timeout_sec = max(0.02, float(execution_timeout_sec))
        self.robot_id = robot_id
        self.physical_movej_enabled = bool(physical_movej_enabled)
        self.physical_jog_enabled = bool(physical_jog_enabled)
        self.physical_movel_enabled = bool(physical_movel_enabled)
        self.physical_service_controls_enabled = bool(physical_service_controls_enabled)
        self.unrestricted_limits = bool(unrestricted_limits)
        self.require_stationary_check = bool(require_stationary_check)
        self.max_step_deg = max(0.5, min(360.0 if self.unrestricted_limits else 15.0, float(max_step_deg)))
        self.max_teach_step_deg = max(1.0, min(360.0 if self.unrestricted_limits else 30.0, float(max_teach_step_deg)))
        self.max_jog_step_deg = max(0.2, min(30.0 if self.unrestricted_limits else 5.0, float(max_jog_step_deg)))
        self.max_speed_pct = max(1.0, min(100.0 if self.unrestricted_limits else 20.0, float(max_speed_pct)))
        self._lock = RLock()

        self._active: MotionCommandRecord | None = None
        self._lease_token = None
        self._lease_owner = None
        self._lease_epoch = None
        self._lease_release_pending = False
        self._execution_inhibited = False
        self._unknown_outcome = False
        self._execution_generation = 0
        self._dispatch_inflight = False
        self._late_stop_fn = None
        self._late_stop_inflight = False
        self._stop_call_inflight = False
        self._stop_without_command = False
        self._stop_requested_at_utc = None
        self._reconcile_candidate_frame = None
        self._last_seen_status_generation = 0
        self._stop_status_generation = 0
        self._deadline_mono: float = 0.0
        self._exec_started_mono: float = 0.0
        self._last_exec_frame: int | None = None
        self._stop_feedback_frame: int | None = None
        self._gripper_was_moving = False
        self._gripper_unrecognized_status: int | None = None
        self._gripper_unconfirmed_sdk_fault: int | None = None
        self._gripper_start_position: float | None = None
        self._exec_start_joints: tuple[float, ...] | None = None
        self._mock_sim_modes: dict[str, str | None] = {}
        self._stationary_report: dict[str, Any] | None = None
        self._history: deque[MotionCommandRecord] = deque(maxlen=max(10, int(history_size)))

    def acquire_execution_lease(self, owner: str, epoch: int) -> str:
        with self._lock:
            self._expire_if_needed()
            if self._execution_inhibited or self._lease_token or self._active:
                raise MotionConflictError('Execution is already owned or requires reconciliation.')
            self._lease_token = uuid.uuid4().hex
            self._lease_owner = owner
            self._lease_epoch = epoch
            self._lease_release_pending = False
            return self._lease_token

    def assert_execution_lease(self, token: str | None, epoch: int) -> None:
        with self._lock:
            if self._execution_inhibited:
                raise MotionConflictError('Execution outcome requires reconciliation.')
            if self._lease_token is None:
                if token is not None:
                    raise MotionConflictError('Execution lease is no longer active.')
            elif token != self._lease_token or epoch != self._lease_epoch:
                raise MotionConflictError('Execution is owned by another path or connection generation.')

    def assert_legacy_available(self, epoch: int) -> None:
        with self._lock:
            self.assert_execution_lease(None, epoch)
            self._expire_if_needed()
            if self._active:
                raise MotionConflictError('Another motion command is active.')

    def release_execution_lease(self, token: str, epoch: int) -> bool:
        with self._lock:
            if token != self._lease_token or epoch != self._lease_epoch:
                return False
            if self._execution_inhibited:
                return False
            if self._active is not None:
                self._lease_release_pending = True
                return False
            self._lease_token = None
            self._lease_owner = None
            self._lease_epoch = None
            self._lease_release_pending = False
            return True

    def execution_ownership(self) -> dict[str, Any]:
        with self._lock:
            return dict(owner=self._lease_owner, active=self._lease_token is not None,
                        connection_epoch=self._lease_epoch, execution_inhibited=self._execution_inhibited,
                        generation=self._execution_generation, outcome_unknown=self._unknown_outcome,
                        dispatch_inflight=self._dispatch_inflight)

    @staticmethod
    def _remaining_ttl(deadline_mono: float) -> float:
        return round(max(0.0, deadline_mono - time.monotonic()), 2)

    def _effective_limits(self) -> list[tuple[float, float]]:
        ctrl_limits = self._stationary_report.get('controller_soft_limits_deg') if self._stationary_report else None
        if not ctrl_limits or len(ctrl_limits) != 6:
            return list(FR5_URDF_LIMITS_DEG)
        tighter: list[tuple[float, float]] = []
        for (u_lo, u_hi), (c_lo, c_hi) in zip(FR5_URDF_LIMITS_DEG, ctrl_limits):
            tighter.append((max(u_lo, float(c_lo)), min(u_hi, float(c_hi))))
        return tighter

    def record_stationary_verification(self, report: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._stationary_report = dict(report)
            return dict(self._stationary_report)

    def clear_stationary_verification(self) -> None:
        with self._lock:
            self._stationary_report = None

    def _transition(
        self,
        cmd: MotionCommandRecord,
        to_state: str,
        reason: str = '',
        *,
        approval_state: str | None = None,
        execution_state: str | None = None,
        actual_completion_state: str | None = None,
        sdk_return_code: int | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
        progress_pct: float | None = None,
    ) -> MotionCommandRecord:
        allowed = ALLOWED_STATE_TRANSITIONS.get(cmd.lifecycle_state, frozenset())
        if to_state not in allowed:
            raise MotionConflictError(f'Illegal transition {cmd.lifecycle_state} -> {to_state}')

        history = list(cmd.state_history)
        history.append(
            StateTransitionEntry(
                from_state=cmd.lifecycle_state,
                to_state=to_state,
                at_utc=utc_now_iso(),
                reason=reason,
            )
        )
        updated = cmd.model_copy(
            update={
                'lifecycle_state': to_state,
                'approval_state': approval_state or cmd.approval_state,
                'execution_state': execution_state or cmd.execution_state,
                'actual_completion_state': actual_completion_state or cmd.actual_completion_state,
                'sdk_return_code': sdk_return_code if sdk_return_code is not None else cmd.sdk_return_code,
                'error_code': error_code if error_code is not None else cmd.error_code,
                'error_message': error_message if error_message is not None else cmd.error_message,
                'progress_pct': progress_pct if progress_pct is not None else cmd.progress_pct,
                'state_history': history,
            }
        )
        if to_state == 'execution_unknown':
            self._execution_inhibited = True
            self._unknown_outcome = True
        elif to_state == 'stopped' and not self._unknown_outcome:
            self._execution_inhibited = False
        self._active = None if to_state in TERMINAL_LIFECYCLE_STATES else updated
        if to_state in TERMINAL_LIFECYCLE_STATES:
            if self._lease_release_pending and not self._execution_inhibited:
                self._lease_token = None
                self._lease_owner = None
                self._lease_epoch = None
                self._lease_release_pending = False
            self._history.appendleft(updated)
            self._mock_sim_modes.pop(cmd.command_id, None)
            self._exec_start_joints = None
        return updated

    def _expire_if_needed(self) -> None:
        if self._active and self._active.lifecycle_state == 'pending':
            if time.monotonic() >= self._deadline_mono:
                self._transition(
                    self._active,
                    'expired',
                    reason='Pending request TTL elapsed without operator approval.',
                    approval_state='expired',
                    execution_state='not_started',
                    error_code='expired',
                    error_message='Request expired prior to approval.',
                )

    def _is_stationary_verified(self) -> bool:
        return bool(self._stationary_report and self._stationary_report.get('verified') and self._stationary_report.get('stop_channel_ok'))

    def get_capabilities(self, status_snap: dict[str, Any]) -> MotionCapabilitiesModel:
        driver = str(status_snap.get('driver') or 'unknown')
        is_mock = driver == 'mock'
        stationary_ok = self._is_stationary_verified()
        stop_ok = bool(self._stationary_report and self._stationary_report.get('stop_channel_ok'))
        fairino_movej = (driver == 'fairino') and self.physical_movej_enabled
        fairino_jog = (driver == 'fairino') and self.physical_jog_enabled
        fairino_movel = (driver == 'fairino') and self.physical_movel_enabled
        fairino_service = (driver == 'fairino') and self.physical_service_controls_enabled
        any_fairino_unlocked = fairino_movej or fairino_jog or fairino_movel or fairino_service

        euler_info = (self._stationary_report or {}).get('euler_check') or {}
        euler_verified = bool(euler_info.get('verified', False))
        euler_note = str(euler_info.get('note') or '')

        blocked: list[str] = []
        if not is_mock:
            if not any_fairino_unlocked:
                blocked.extend(FAIRINO_READ_ONLY_REASONS)
            elif self.require_stationary_check and not stationary_ok:
                blocked.append('Run Stationary Verification first to validate TCP 8080 StopMove & controller soft limits.')

        supported = []
        if is_mock:
            supported = ['move_j', 'jog', 'move_home', 'stop', 'set_speed', 'open_gripper', 'close_gripper']
        else:
            if fairino_movej:
                supported.append('move_j')
            if fairino_jog:
                supported.append('jog')
            if fairino_movel:
                supported.append('move_l')
            if fairino_service:
                supported.extend(['enable', 'disable', 'reset_error'])
            if supported:
                supported.append('stop')

        return MotionCapabilitiesModel(
            driver=driver,
            robot_id=self.robot_id,
            read_only=(not is_mock) and (not any_fairino_unlocked),
            physical_motion_enabled=fairino_movej,
            physical_jog_enabled=fairino_jog,
            physical_movel_enabled=fairino_movel,
            physical_service_controls_enabled=fairino_service,
            unrestricted_limits=self.unrestricted_limits,
            mock_execution_allowed=is_mock,
            require_stationary_check=self.require_stationary_check,
            stationary_verified=stationary_ok,
            stationary_checked_at_utc=self._stationary_report.get('checked_at_utc') if self._stationary_report else None,
            euler_convention_verified=euler_verified,
            euler_check_note=euler_note,
            max_step_deg=self.max_step_deg,
            max_teach_step_deg=self.max_teach_step_deg,
            max_jog_step_deg=self.max_jog_step_deg,
            max_speed_pct=self.max_speed_pct,
            supported_commands=supported,
            mock_commands=['move_j', 'jog', 'move_home', 'stop', 'set_speed', 'open_gripper', 'close_gripper'],
            speed_range_pct=(1.0, 100.0 if is_mock else self.max_speed_pct),
            urdf_soft_limits_deg=list(FR5_URDF_LIMITS_DEG),
            controller_soft_limits_deg=self._stationary_report.get('controller_soft_limits_deg') if self._stationary_report else None,
            stop_architecture_verified=True if is_mock else stop_ok,
            blocked_reasons=blocked,
        )

    def _is_command_unlocked_for_fairino(self, command_type: str) -> bool:
        if command_type == 'move_j':
            return self.physical_movej_enabled
        if command_type == 'jog':
            return self.physical_jog_enabled
        if command_type == 'move_l':
            return self.physical_movel_enabled
        if command_type in ('enable', 'disable', 'reset_error', 'activate_gripper', 'reset_gripper', 'set_gripper', 'open_gripper', 'close_gripper'):
            return self.physical_service_controls_enabled
        if command_type == 'stop':
            return (
                self.physical_movej_enabled
                or self.physical_jog_enabled
                or self.physical_movel_enabled
                or self.physical_service_controls_enabled
            )
        return False

    def _ensure_command_allowed(self, driver: str, command_type: str) -> None:
        if driver == 'mock':
            return
        if driver == 'fairino' and self._is_command_unlocked_for_fairino(command_type):
            return
        raise PhysicalMotionBlockedError(
            f'Physical command {command_type!r} is locked for driver={driver!r} (`read_only` / motion gate disabled).'
        )

    def evaluate_interlocks(
        self,
        req: MotionRequestCreate,
        status_snap: dict[str, Any],
        *,
        for_execution: bool = False,
    ) -> list[InterlockCheckItem]:
        driver = str(status_snap.get('driver') or 'unknown')
        is_mock = driver == 'mock'
        cmd_unlocked = is_mock or (driver == 'fairino' and self._is_command_unlocked_for_fairino(req.command_type))
        connected = bool(status_snap.get('connected'))
        stale = bool(status_snap.get('stale', True))
        motion_supported = bool(status_snap.get('motion_supported'))
        host_freshness = str(status_snap.get('host_freshness') or ('fresh' if (connected and not stale) else 'unavailable'))
        ctrl_freshness = str(status_snap.get('controller_freshness') or 'unknown')
        mode = str(status_snap.get('robot_mode') or 'unknown')
        robot_state = status_snap.get('robot_state')
        motion_complete = status_snap.get('motion_complete')
        main_err = status_snap.get('main_error_code')
        sub_err = status_snap.get('sub_error_code')
        estop = status_snap.get('emergency_stop')
        collision = status_snap.get('collision_detected')
        ss0 = status_snap.get('safety_stop0')
        ss1 = status_snap.get('safety_stop1')
        enabled = status_snap.get('enabled')
        joints = status_snap.get('joints_deg')
        stationary_ok = self._is_stationary_verified()

        is_service_cmd = req.command_type in ('enable', 'disable', 'reset_error', 'activate_gripper', 'reset_gripper', 'set_gripper', 'open_gripper', 'close_gripper')
        bypass_stationary = (
            is_mock
            or not self.require_stationary_check
            or req.command_type in ('disable', 'reset_error', 'activate_gripper', 'reset_gripper', 'set_gripper', 'open_gripper', 'close_gripper')
            or (req.command_source == 'teach_point' and self.unrestricted_limits)
        )
        checks: list[InterlockCheckItem] = [
            InterlockCheckItem(
                name='driver_motion_gate',
                passed=cmd_unlocked,
                severity='blocker',
                detail='Mock simulation execution allowed.'
                if is_mock
                else (
                    f'Supervised {req.command_type} opted-in.'
                    if cmd_unlocked
                    else f'Physical {req.command_type} disabled for driver={driver}.'
                ),
            ),
            InterlockCheckItem(
                name='stationary_safety_verification',
                passed=True if bypass_stationary else stationary_ok,
                severity='blocker',
                detail='Verified out-of-band TCP 8080 Stop & stationary snapshot.'
                if (stationary_ok or bypass_stationary)
                else 'Stationary verification probe has not passed for this connection.',
            ),
            InterlockCheckItem(
                name='connection_state',
                passed=connected,
                severity='blocker',
                detail='Connected.' if connected else 'Robot driver is disconnected.',
            ),
            InterlockCheckItem(
                name='motion_capability',
                passed=True if (is_service_cmd and cmd_unlocked) else motion_supported,
                severity='blocker',
                detail='Driver reports motion capability enabled.' if (motion_supported or (is_service_cmd and cmd_unlocked)) else 'Driver reports motion_supported=False.',
            ),
            InterlockCheckItem(
                name='telemetry_freshness',
                passed=not stale and host_freshness == 'fresh',
                severity='blocker',
                detail=f'host_freshness={host_freshness}' if not stale else f'Telemetry stale/unavailable ({host_freshness}).',
            ),
            InterlockCheckItem(
                name='controller_packet_freshness',
                passed=True,
                severity='warning' if (not is_mock and ctrl_freshness == 'unknown') else 'info',
                detail=f'controller_freshness={ctrl_freshness} (NOT certified safety proof).',
            ),
            InterlockCheckItem(
                name='operating_mode',
                passed=mode in ('simulation', 'manual', 'automatic') or not is_mock,
                severity='warning' if mode == 'unknown' else 'blocker',
                detail=f'robot_mode={mode}',
            ),
            InterlockCheckItem(
                name='controller_fault_and_stops',
                passed=True
                if req.command_type in ('reset_error', 'disable')
                else (
                    (not estop and not collision and not ss0 and not ss1)
                    if req.command_type in ('activate_gripper', 'reset_gripper', 'set_gripper')
                    else (
                        (main_err in (None, 0))
                        and (sub_err in (None, 0))
                        and not estop
                        and not collision
                        and not ss0
                        and not ss1
                    )
                ),
                severity='info' if req.command_type in ('reset_error', 'disable') else 'blocker',
                detail='Bypassed for error-reset / servo-disable.'
                if req.command_type in ('reset_error', 'disable')
                else (
                    'No E-Stop/collision active (peripheral fault codes allowed for gripper recovery).'
                    if req.command_type in ('activate_gripper', 'reset_gripper', 'set_gripper')
                    and not estop
                    and not collision
                    and not ss0
                    and not ss1
                    else (
                        'No software-reported fault/estop flags (not safety-rated).'
                        if not estop and not collision and (main_err in (None, 0))
                        else f'Fault/Stop active: err={main_err}/{sub_err}, estop={estop}, collision={collision}, ss0={ss0}, ss1={ss1}'
                    )
                ),
            ),
            InterlockCheckItem(
                name='servo_enable_state',
                passed=True if (is_mock or is_service_cmd) else (enabled is True),
                severity='info' if (is_mock or is_service_cmd) else 'blocker',
                detail='Simulated mock servo ready.'
                if is_mock
                else (
                    'Service command allowed regardless of current servo enable state.'
                    if is_service_cmd
                    else ('Robot servo enabled by operator.' if enabled is True else f'Servo not enabled (enabled={enabled}); operator must enable manually.')
                ),
            ),
            InterlockCheckItem(
                name='robot_stationary_before_dispatch',
                passed=True if (is_mock or is_service_cmd) else (robot_state == 'stopped' and motion_complete is not False),
                severity='info' if is_service_cmd else 'blocker',
                detail=f'robot_state={robot_state}, motion_complete={motion_complete}',
            ),
            InterlockCheckItem(
                name='command_authorization',
                passed=True,
                severity='info',
                detail='Explicit local approval required.' if not for_execution else 'Operator approval verified.',
            ),
        ]

        max_spd = 100.0 if is_mock else self.max_speed_pct
        if not is_mock and req.command_type == 'set_gripper':
            checks.append(InterlockCheckItem(
                name='gripper_feedback_device',
                passed=req.target.gripper_index in (None, 2),
                severity='blocker',
                detail='Physical gripper feedback is bound to the configured ELGPS40-100 (ID 2).',
            ))
        speed_ok = 0.0 < req.requested_speed_pct <= max_spd
        checks.append(
            InterlockCheckItem(
                name='speed_validity',
                passed=speed_ok,
                severity='blocker',
                detail=f'requested_speed_pct={req.requested_speed_pct}% (cap {max_spd}%).',
            )
        )

        # Resolve prospective target vector (explicit MoveJ joints OR computed Jog destination)
        limits = self._effective_limits()
        prospective_joints: list[float] | None = req.target.joints_deg
        if req.command_type == 'jog':
            frame = req.target.jog_frame or 'joint'
            if frame != 'joint' and not self.physical_movel_enabled:
                checks.append(
                    InterlockCheckItem(
                        name='jog_frame_policy',
                        passed=False,
                        severity='blocker',
                        detail=f'Jog frame {frame!r} requires physical_movel_enabled=True.',
                    )
                )
            else:
                step_val = float(req.target.jog_step or 0.0)
                step_ok = 0.0 < step_val <= self.max_jog_step_deg
                checks.append(
                    InterlockCheckItem(
                        name='supervised_jog_step_cap',
                        passed=step_ok,
                        severity='blocker',
                        detail=f'Jog step {step_val:.2f} <= cap {self.max_jog_step_deg:.2f}.'
                        if step_ok
                        else f'Jog step {step_val:.2f} exceeds supervised cap ({self.max_jog_step_deg:.2f}).',
                    )
                )
            if frame == 'joint' and isinstance(joints, (list, tuple)) and len(joints) == 6 and req.target.jog_axis and req.target.jog_direction and req.target.jog_step:
                pj = [float(v) for v in joints]
                pj[req.target.jog_axis - 1] += float(req.target.jog_direction) * float(req.target.jog_step)
                prospective_joints = pj

        if prospective_joints is not None:
            violations = [
                f'J{i + 1}={val:.2f}° outside [{lo}, {hi}]'
                for i, (val, (lo, hi)) in enumerate(zip(prospective_joints, limits))
                if not (lo <= val <= hi)
            ]
            checks.append(
                InterlockCheckItem(
                    name='joint_target_envelope',
                    passed=len(violations) == 0,
                    severity='blocker',
                    detail='Within software/controller joint envelope.' if not violations else '; '.join(violations),
                )
            )
        else:
            checks.append(
                InterlockCheckItem(
                    name='joint_target_envelope',
                    passed=True,
                    severity='info',
                    detail='No joint target vector.',
                )
            )

        # Supervised Step Cap & Teach Point Provenance Check for MoveJ on Fairino
        if not is_mock and req.command_type == 'move_j' and req.target.joints_deg is not None:
            is_teach_replay = req.command_source == 'teach_point'
            if is_teach_replay and req.target.source_position_driver is not None and req.target.source_position_driver != driver:
                checks.append(
                    InterlockCheckItem(
                        name='teach_point_provenance',
                        passed=False,
                        severity='blocker',
                        detail=f'Cross-driver Teach Point blocked ({req.target.source_position_driver} point cannot replay on {driver}).',
                    )
                )
            step_cap = self.max_teach_step_deg if is_teach_replay else self.max_step_deg
            if isinstance(joints, (list, tuple)) and len(joints) == 6:
                max_delta = max(abs(float(req.target.joints_deg[i]) - float(joints[i])) for i in range(6))
                step_ok = max_delta <= step_cap
                checks.append(
                    InterlockCheckItem(
                        name='supervised_step_delta_cap',
                        passed=step_ok,
                        severity='blocker',
                        detail=f'Max joint step {max_delta:.2f}° <= cap {step_cap:.2f}°.'
                        if step_ok
                        else f'Max joint step {max_delta:.2f}° exceeds supervised limit ({step_cap:.2f}°).',
                    )
                )
            else:
                checks.append(
                    InterlockCheckItem(
                        name='supervised_step_delta_cap',
                        passed=False,
                        severity='blocker',
                        detail='Current actual joint angles unavailable to verify step delta.',
                    )
                )

        # Command type policy check
        if is_mock:
            cmd_ok = req.command_type not in ('move_l', 'enable', 'disable')
        else:
            cmd_ok = self._is_command_unlocked_for_fairino(req.command_type)
        if not cmd_ok:
            checks.append(
                InterlockCheckItem(
                    name='command_type_policy',
                    passed=False,
                    severity='blocker',
                    detail=f'Command {req.command_type!r} is disabled by current configuration.',
                )
            )

        duplicate = False
        if not for_execution and self._active is not None:
            checks.append(
                InterlockCheckItem(
                    name='concurrency_guard',
                    passed=False,
                    severity='blocker',
                    detail=f'Another command ({self._active.command_id}) is active in state {self._active.lifecycle_state}.',
                )
            )
            if req.target.joints_deg is not None and self._active.target.joints_deg == req.target.joints_deg:
                duplicate = True
        else:
            if (
                not for_execution
                and req.command_type == 'move_j'
                and req.target.joints_deg is not None
                and isinstance(joints, (list, tuple))
                and len(joints) == 6
                and all(abs(float(a) - float(b)) < 1e-4 for a, b in zip(joints, req.target.joints_deg))
            ):
                duplicate = True
            checks.append(
                InterlockCheckItem(
                    name='concurrency_guard',
                    passed=True,
                    severity='info',
                    detail='No conflicting active motion command.',
                )
            )

        checks.append(
            InterlockCheckItem(
                name='duplicate_command_guard',
                passed=not duplicate,
                severity='blocker' if duplicate else 'info',
                detail='Target matches current pose or active target (duplicate).' if duplicate else 'Distinct target.',
            )
        )
        return checks

    def request_command(self, req: MotionRequestCreate, status_snap: dict[str, Any], *, lease_token: str | None = None, epoch: int = 0) -> MotionCommandRecord:
        with self._lock:
            self._expire_if_needed()
            self.assert_execution_lease(lease_token, epoch)
            driver = str(status_snap.get('driver') or 'unknown')
            self._ensure_command_allowed(driver, req.command_type)

            if driver != 'mock' and req.mock_simulation_mode is not None:
                raise MotionError('invalid_parameter', 'mock_simulation_mode is only valid for MockDriver.', status_code=400)

            if self._active is not None and self._active.command_type == 'set_gripper':
                self.refresh_from_status(status_snap)
                if (
                    self._active is not None
                    and self._active.command_type == 'set_gripper'
                    and self._active.lifecycle_state == 'executing'
                    and req.command_type == 'set_gripper'
                    and (time.monotonic() - self._exec_started_mono) >= 1.5
                ):
                    self._transition(
                        self._active,
                        'completed',
                        reason='Previous gripper command (rc=0) superseded by new operator Set command.',
                        execution_state='completed',
                        actual_completion_state='confirmed',
                        progress_pct=100.0,
                    )
            if self._active is not None:
                raise MotionConflictError(
                    f'Cannot queue concurrent request: command {self._active.command_id} is {self._active.lifecycle_state}.'
                )

            interlocks = self.evaluate_interlocks(req, status_snap, for_execution=False)
            failed_blockers = [item for item in interlocks if not item.passed and item.severity == 'blocker']
            if failed_blockers:
                detail = '; '.join(f'{b.name}: {b.detail}' for b in failed_blockers)
                raise MotionError('interlock_rejected', f'Motion request blocked by software interlocks: {detail}', status_code=400)

            # Resolve target joints for Joint Jog so completion arrival verification can track progress!
            target_payload = req.target
            if req.command_type == 'jog' and (target_payload.jog_frame or 'joint') == 'joint' and target_payload.joints_deg is None:
                joints = status_snap.get('joints_deg')
                if isinstance(joints, (list, tuple)) and len(joints) == 6 and target_payload.jog_axis and target_payload.jog_direction and target_payload.jog_step:
                    expected_q = [round(float(v), 4) for v in joints]
                    expected_q[target_payload.jog_axis - 1] = round(
                        expected_q[target_payload.jog_axis - 1] + float(target_payload.jog_direction) * float(target_payload.jog_step),
                        4,
                    )
                    target_payload = target_payload.model_copy(update={'joints_deg': expected_q})

            now_dt = datetime.now(timezone.utc)
            exp_dt = now_dt + timedelta(seconds=self.ttl_sec)
            cmd_id = uuid.uuid4().hex[:16]
            is_mock = driver == 'mock'
            record = MotionCommandRecord(
                command_id=cmd_id,
                robot_id=self.robot_id,
                driver=driver,
                driver_identity=f'{driver}:{status_snap.get("controller_ip") or "local"}',
                is_mock=is_mock,
                command_type=req.command_type,
                command_source=req.command_source,
                created_at_utc=now_dt.isoformat(),
                expires_at_utc=exp_dt.isoformat(),
                expires_in_sec=self.ttl_sec,
                target=target_payload,
                requested_speed_pct=req.requested_speed_pct,
                approval_state='pending',
                execution_state='not_started',
                lifecycle_state='pending',
                note=req.note,
                interlocks=interlocks,
                state_history=[
                    StateTransitionEntry(
                        from_state=None,
                        to_state='pending',
                        at_utc=now_dt.isoformat(),
                        reason='Motion request validated and queued for local approval.',
                    )
                ],
            )
            self._active = record
            self._deadline_mono = time.monotonic() + self.ttl_sec
            self._mock_sim_modes[cmd_id] = req.mock_simulation_mode
            return record

    def approve_command(
        self,
        command_id: str,
        status_snap: dict[str, Any],
        executor,
        dispatch_allowed=None,
        *, lease_token: str | None = None, epoch: int = 0,
    ) -> MotionCommandRecord:
        with self._lock:
            self._expire_if_needed()
            self.assert_execution_lease(lease_token, epoch)
            if self._active is None or self._active.command_id != command_id:
                hist = self._find_in_history(command_id)
                if hist and hist.lifecycle_state == 'expired':
                    raise MotionError('command_expired', f'Command {command_id} has expired.', status_code=409)
                raise MotionNotFoundError(command_id)

            cmd = self._active
            if cmd.lifecycle_state != 'pending':
                raise MotionConflictError(f'Command {command_id} is {cmd.lifecycle_state}, expected pending.')
            if dispatch_allowed is not None and not dispatch_allowed():
                return self.cancel_command(command_id, reason='Sequence stopped before dispatch.')

            driver = str(status_snap.get('driver') or 'unknown')
            self._ensure_command_allowed(driver, cmd.command_type)
            if driver != cmd.driver:
                raise MotionConflictError(f'Driver changed ({cmd.driver} -> {driver}) while command awaited approval.')

            eval_target = cmd.target.model_copy(update={'joints_deg': None}) if cmd.command_type == 'jog' else cmd.target
            dummy_req = MotionRequestCreate(
                command_type=cmd.command_type,
                command_source=cmd.command_source,
                requested_speed_pct=cmd.requested_speed_pct,
                target=eval_target,
                note=cmd.note,
            )
            interlocks = self.evaluate_interlocks(dummy_req, status_snap, for_execution=True)
            failed = [i for i in interlocks if not i.passed and i.severity == 'blocker']
            if failed:
                detail = '; '.join(f'{b.name}: {b.detail}' for b in failed)
                raise MotionError('interlock_rejected', f'Approval blocked: {detail}', status_code=409)

            if dispatch_allowed is not None and not dispatch_allowed():
                return self.cancel_command(command_id, reason='Sequence stopped before dispatch.')

            approved = self._transition(
                cmd.model_copy(update={'interlocks': interlocks, 'expires_in_sec': 0.0}),
                'approved',
                reason='Local operator approved motion command.',
                approval_state='approved',
            )

            joints = status_snap.get('joints_deg')
            self._exec_start_joints = tuple(float(v) for v in joints) if isinstance(joints, (list, tuple)) and len(joints) == 6 else None

            sim_mode = self._mock_sim_modes.get(command_id)
            seen = status_snap.get('status_generation')
            if isinstance(seen, int):
                self._last_seen_status_generation = max(self._last_seen_status_generation, seen)
            self._exec_started_mono = time.monotonic()
            self._last_exec_frame = status_snap.get('controller_frame')
            self._gripper_was_moving = False
            self._gripper_unrecognized_status = None
            self._gripper_unconfirmed_sdk_fault = None
            start_position = status_snap.get('gripper_position_pct')
            self._gripper_start_position = (
                float(start_position) if isinstance(start_position, (int, float))
                and 0 <= start_position <= 100 else None
            )
            executing = self._transition(
                approved, 'executing',
                reason='Dispatch started; awaiting driver response and fresh telemetry.',
                execution_state='executing', actual_completion_state='in_progress',
                progress_pct=0.0,
            )
            self._dispatch_inflight = True
            generation = self._execution_generation

        # No state lock is held during the potentially blocking transport call.
        with self._lock:
            if generation != self._execution_generation:
                self._dispatch_inflight = False
                self._late_stop_fn = None
                return self._active or self._find_in_history(command_id)
        sdk_rc = None
        error = None
        try:
            sdk_rc = int(executor(executing, sim_mode))
        except Exception as exc:
            error = exc
        late_stop = None
        with self._lock:
            self._dispatch_inflight = False
            if generation != self._execution_generation:
                late_stop = self._late_stop_fn
                self._late_stop_fn = None
                self._late_stop_inflight = late_stop is not None
                current = self._active
                if error is not None and current and current.command_id == command_id and current.lifecycle_state == 'stop_requested':
                    result = self._transition(
                        current, 'execution_unknown',
                        reason='Driver response failed after Stop was requested.',
                        execution_state='execution_unknown', actual_completion_state='unknown',
                        error_code='late_driver_exception', error_message=type(error).__name__,
                    )
                else:
                    result = current or self._find_in_history(command_id)
            elif error is not None or time.monotonic() - self._exec_started_mono >= self._execution_timeout(executing):
                result = self._transition(
                    self._active, 'execution_unknown',
                    reason='Driver transport raised or exceeded feedback deadline.',
                    execution_state='execution_unknown', actual_completion_state='unknown',
                    error_code='driver_timeout_or_exception',
                    error_message=type(error).__name__ if error is not None else 'Driver response exceeded deadline.',
                )
            elif sdk_rc != 0:
                result = self._transition(
                    self._active, 'failed',
                    reason=f'Driver returned nonzero SDK code {sdk_rc}.',
                    execution_state='failed', actual_completion_state='failed',
                    sdk_return_code=sdk_rc, error_code=f'sdk_error_{sdk_rc}',
                    error_message=f'Driver returned code {sdk_rc}.',
                )
            else:
                current = self._active.model_copy(update={'sdk_return_code': 0})
                self._active = current
                if current.command_type in ('enable', 'disable', 'reset_error', 'activate_gripper', 'reset_gripper', 'open_gripper', 'close_gripper'):
                    result = self._transition(
                        current, 'completed', reason=f'Command {current.command_type} completed (rc=0).',
                        execution_state='completed', actual_completion_state='confirmed',
                        sdk_return_code=0, progress_pct=100.0,
                    )
                else:
                    result = current
        if late_stop is not None:
            try:
                rc = late_stop()
                if rc not in (None, 0):
                    raise RuntimeError(f'Late Stop returned code {rc}.')
            except Exception:
                with self._lock:
                    self._late_stop_inflight = False
                    current = self._active
                    if current and current.command_id == command_id and current.lifecycle_state == 'stop_requested':
                        result = self._transition(
                            current, 'execution_unknown',
                            reason='Follow-up Stop after late driver response failed.',
                            execution_state='execution_unknown', actual_completion_state='unknown',
                            error_code='late_stop_failed', error_message='Follow-up Stop failed.',
                        )
            else:
                with self._lock:
                    self._late_stop_inflight = False
        return result

    def reject_command(self, command_id: str, reason: str = 'Operator rejected request.') -> MotionCommandRecord:
        with self._lock:
            self._expire_if_needed()
            if self._active is None or self._active.command_id != command_id:
                raise MotionNotFoundError(command_id)
            if self._active.lifecycle_state != 'pending':
                raise MotionConflictError(f'Cannot reject command in state {self._active.lifecycle_state}.')
            return self._transition(
                self._active,
                'rejected',
                reason=reason,
                approval_state='rejected',
                execution_state='not_started',
            )

    def cancel_command(self, command_id: str, reason: str = 'Operator cancelled pending request.') -> MotionCommandRecord:
        with self._lock:
            self._expire_if_needed()
            if self._active is None or self._active.command_id != command_id:
                raise MotionNotFoundError(command_id)
            if self._active.lifecycle_state not in ('pending', 'approved'):
                raise MotionConflictError(
                    f'Only pending requests can be cancelled; active motion ({self._active.lifecycle_state}) must use Stop.'
                )
            return self._transition(
                self._active,
                'cancelled',
                reason=reason,
                approval_state='cancelled',
                execution_state='not_started',
            )

    def request_stop(self, driver_name: str, stop_fn) -> MotionCommandRecord | None:
        with self._lock:
            self._expire_if_needed()
            self._ensure_command_allowed(driver_name, 'stop')
            if self._stop_call_inflight:
                return self._active
            self._execution_generation += 1
            self._execution_inhibited = True
            self._stop_requested_at_utc = utc_now_iso()
            self._stop_status_generation = self._last_seen_status_generation
            self._stop_feedback_frame = None
            self._reconcile_candidate_frame = None
            cmd = self._active
            if cmd and cmd.lifecycle_state in ('pending', 'approved') and not self._dispatch_inflight:
                cancelled = self._transition(
                    cmd, 'cancelled', reason='Cancelled by operator Stop before dispatch.',
                    approval_state='cancelled', execution_state='not_started',
                )
                self._execution_inhibited = self._unknown_outcome
                return cancelled
            if cmd and cmd.lifecycle_state == 'executing':
                cmd = self._transition(
                    cmd, 'stop_requested', reason='Operator issued Software Stop.',
                    execution_state='stop_requested',
                )
            self._stop_without_command = cmd is None
            if self._dispatch_inflight:
                self._late_stop_fn = stop_fn
            self._stop_call_inflight = True
        try:
            rc = stop_fn()
            if rc not in (None, 0):
                raise RuntimeError(f'Software stop returned code {rc}.')
        except Exception:
            with self._lock:
                self._stop_call_inflight = False
                current = self._active
                if current and current.lifecycle_state == 'stop_requested':
                    return self._transition(
                        current, 'execution_unknown', reason='Stop transport failed.',
                        execution_state='execution_unknown', actual_completion_state='unknown',
                        error_code='stop_failed', error_message='Software Stop transport failed.',
                    )
                self._unknown_outcome = True
                self._execution_inhibited = True
                return current
        with self._lock:
            self._stop_call_inflight = False
            if self._unknown_outcome and cmd is not None:
                return self._find_in_history(cmd.command_id) or self._active or cmd
            return self._active or cmd

    def mark_execution_unknown(self) -> None:
        with self._lock:
            self._unknown_outcome = True
            self._execution_inhibited = True

    def reconcile_execution(self, status_snap: dict[str, Any]) -> dict[str, Any]:
        # Explicit operator reconciliation after an unknown outcome.
        with self._lock:
            if not self._unknown_outcome:
                raise MotionConflictError('No unknown execution outcome requires reconciliation.')
            if self._dispatch_inflight or self._stop_call_inflight or self._late_stop_inflight:
                raise MotionConflictError('Transport is still in flight.')
            if not status_snap.get('connected') or status_snap.get('stale'):
                raise MotionConflictError('Fresh connected telemetry is required.')
            if status_snap.get('robot_state') != 'stopped' or status_snap.get('motion_complete') is not True:
                raise MotionConflictError('Controller has not confirmed a stationary state.')
            if any(status_snap.get(key) not in (None, 0, False) for key in ('main_error_code', 'sub_error_code', 'emergency_stop', 'collision_detected', 'safety_stop0', 'safety_stop1')):
                raise MotionConflictError('Controller fault or safety stop is still active.')
            frame = status_snap.get('controller_frame')
            if status_snap.get('driver') != 'mock':
                if frame is None:
                    raise MotionConflictError('Fresh controller frame is required.')
                if self._reconcile_candidate_frame is None:
                    self._reconcile_candidate_frame = frame
                    raise MotionConflictError('A second fresh controller frame is required.')
                if frame == self._reconcile_candidate_frame:
                    raise MotionConflictError('Controller frame has not advanced.')
            self._unknown_outcome = False
            self._execution_inhibited = False
            self._stop_without_command = False
            self._lease_token = None
            self._lease_owner = None
            self._lease_epoch = None
            self._lease_release_pending = False
            return self.execution_ownership()

    def _compute_progress(self, cmd: MotionCommandRecord, joints: Any) -> float | None:
        if cmd.command_type not in ('move_j', 'jog') or not cmd.target.joints_deg or not self._exec_start_joints:
            return None
        if not isinstance(joints, (list, tuple)) or len(joints) != 6:
            return None
        total = max(abs(cmd.target.joints_deg[i] - self._exec_start_joints[i]) for i in range(6))
        if total < 1e-4:
            return 100.0
        rem = max(abs(cmd.target.joints_deg[i] - float(joints[i])) for i in range(6))
        pct = max(0.0, min(100.0, (1.0 - (rem / total)) * 100.0))
        return round(pct, 1)

    def needs_gripper_feedback(self, status_snap: dict[str, Any]) -> bool:
        with self._lock:
            cmd = self._active
            return bool(
                cmd and not cmd.is_mock and cmd.command_type == 'set_gripper'
                and cmd.lifecycle_state == 'executing'
                and time.monotonic() - self._exec_started_mono < self._execution_timeout(cmd)
                and (
                    status_snap.get('controller_frame') in (None, self._last_exec_frame)
                    or status_snap.get('gripper_motion_status') not in (1, 2)
                    or status_snap.get('gripper_fault') is None
                )
            )

    def _execution_timeout(self, cmd: MotionCommandRecord) -> float:
        if cmd.command_type == 'set_gripper':
            return min(self.execution_timeout_sec, self.GRIPPER_FEEDBACK_TIMEOUT_SEC)
        return self.execution_timeout_sec

    def _fresh_stop_feedback(self, status_snap: dict[str, Any]) -> bool:
        if not status_snap.get('connected') or status_snap.get('stale'):
            return False
        if status_snap.get('robot_state') != 'stopped' or status_snap.get('motion_complete') is not True:
            return False
        generation = status_snap.get('status_generation')
        if isinstance(generation, int):
            return generation > self._stop_status_generation
        stamp = status_snap.get('host_received_at_utc')
        if not stamp or not self._stop_requested_at_utc:
            return False
        try:
            return datetime.fromisoformat(stamp) > datetime.fromisoformat(self._stop_requested_at_utc)
        except (TypeError, ValueError):
            return False

    def refresh_from_status(self, status_snap: dict[str, Any]) -> None:
        with self._lock:
            self._expire_if_needed()
            generation = status_snap.get('status_generation')
            if isinstance(generation, int) and not status_snap.get('stale'):
                self._last_seen_status_generation = max(self._last_seen_status_generation, generation)
            cmd = self._active
            if self._dispatch_inflight or self._late_stop_inflight or self._stop_call_inflight:
                return
            if cmd is None:
                if self._stop_without_command and not self._stop_call_inflight and not self._unknown_outcome:
                    if self._fresh_stop_feedback(status_snap):
                        self._stop_without_command = False
                        self._execution_inhibited = False
                return

            if cmd.lifecycle_state == 'pending':
                self._active = cmd.model_copy(update={'expires_in_sec': self._remaining_ttl(self._deadline_mono)})
                return

            connected = bool(status_snap.get('connected'))
            stale = bool(status_snap.get('stale', True))
            robot_state = status_snap.get('robot_state')
            motion_complete = status_snap.get('motion_complete')
            main_err = status_snap.get('main_error_code')
            sub_err = status_snap.get('sub_error_code')
            joints = status_snap.get('joints_deg')
            progress = status_snap.get('motion_progress_pct')
            if progress is None:
                progress = self._compute_progress(cmd, joints)

            if not connected or stale:
                self._transition(
                    cmd,
                    'execution_unknown',
                    reason='Communication lost or telemetry stale while motion was active.',
                    execution_state='execution_unknown',
                    actual_completion_state='unknown',
                    error_code='communication_lost',
                    error_message='Connection dropped or telemetry became stale during active motion.',
                )
                return

            if (main_err not in (None, 0)) or (sub_err not in (None, 0)):
                self._transition(
                    cmd,
                    'failed',
                    reason=f'Controller fault observed: {main_err}/{sub_err}.',
                    execution_state='failed',
                    actual_completion_state='failed',
                    error_code=f'controller_fault_{main_err}',
                    error_message=f'Fault {main_err}/{sub_err} during execution.',
                )
                return

            elapsed_exec = time.monotonic() - self._exec_started_mono
            timeout = self._execution_timeout(cmd)
            if elapsed_exec >= timeout:
                reason = ('Gripper completion could not be verified.' if cmd.command_type == 'set_gripper'
                          else 'Motion timed out before arrival confirmation.')
                if cmd.command_type == 'set_gripper' and self._gripper_unrecognized_status is not None:
                    reason += f' Gripper reported unrecognized motion status {self._gripper_unrecognized_status}.'
                if cmd.command_type == 'set_gripper' and self._gripper_unconfirmed_sdk_fault is not None:
                    reason += f' SDK fault={self._gripper_unconfirmed_sdk_fault} was not corroborated by a fresh CNDE packet.'
                self._transition(
                    cmd,
                    'execution_unknown',
                    reason=f'Execution exceeded the {timeout:g}s feedback deadline.',
                    execution_state='execution_unknown',
                    actual_completion_state='unknown',
                    error_code='execution_timeout',
                    error_message=f'{reason} Outcome unknown.',
                )
                return

            if cmd.lifecycle_state == 'stop_requested':
                frame = status_snap.get('controller_frame')
                fresh_feedback = cmd.is_mock and self._fresh_stop_feedback(status_snap)
                if frame is not None and frame != self._last_exec_frame:
                    # The first frame may already have been cached when StopMove returned.
                    fresh_feedback = self._stop_feedback_frame is not None and frame != self._stop_feedback_frame
                    self._stop_feedback_frame = frame
                if cmd.command_type != 'set_gripper' and fresh_feedback and motion_complete is True and robot_state == 'stopped':
                    self._transition(
                        cmd,
                        'stopped',
                        reason='Telemetry confirmed robot stopped after Stop request.',
                        execution_state='stopped',
                        actual_completion_state='stopped',
                        progress_pct=float(progress) if progress is not None else cmd.progress_pct,
                    )
                return

            if cmd.lifecycle_state == 'executing':
                previous_frame = self._last_exec_frame
                if status_snap.get('controller_frame') is not None:
                    self._last_exec_frame = status_snap['controller_frame']
                if cmd.command_type == 'set_gripper':
                    self._refresh_gripper(cmd, status_snap, previous_frame)
                    return
                if motion_complete is True and robot_state == 'stopped':
                    if (
                        not cmd.is_mock
                        and cmd.command_type in ('move_j', 'jog')
                        and cmd.target.joints_deg is not None
                        and isinstance(joints, (list, tuple))
                        and len(joints) == 6
                    ):
                        max_err = max(abs(float(joints[i]) - float(cmd.target.joints_deg[i])) for i in range(6))
                        if max_err > 1.0 and elapsed_exec < 0.25:
                            self._active = cmd.model_copy(
                                update={'progress_pct': float(progress) if progress is not None else cmd.progress_pct}
                            )
                            return
                        if max_err > 1.5:
                            self._transition(
                                cmd,
                                'stopped',
                                reason=f'Robot stopped {max_err:.2f}° short of target.',
                                execution_state='stopped',
                                actual_completion_state='stopped',
                                progress_pct=float(progress) if progress is not None else cmd.progress_pct,
                            )
                            return

                    self._transition(
                        cmd,
                        'completed',
                        reason='Fresh telemetry confirmed robot stopped & target arrival.',
                        execution_state='completed',
                        actual_completion_state='confirmed',
                        progress_pct=100.0,
                    )
                elif progress is not None:
                    self._active = cmd.model_copy(update={'progress_pct': float(progress)})

    def _refresh_gripper(self, cmd: MotionCommandRecord, snap: dict[str, Any], previous_frame: int | None) -> None:
        frame = snap.get('controller_frame')
        fresh_packet = cmd.is_mock or (frame is not None and previous_frame is not None and frame != previous_frame)
        explicit_feedback = snap.get('gripper_motion_feedback')
        if not fresh_packet and explicit_feedback is None:
            return
        packet_fault = snap.get('gripper_fault') if fresh_packet else None
        explicit_position = None
        explicit_position_fault = None
        if isinstance(explicit_feedback, dict):
            fault = explicit_feedback.get('fault')
            feedback = explicit_feedback.get('status')
            explicit_position = explicit_feedback.get('position_pct')
            explicit_position_fault = explicit_feedback.get('position_fault')
        else:
            fault, feedback = explicit_feedback or (packet_fault, snap.get('gripper_motion_status'))
        stop_flags = [
            flag for flag in ('emergency_stop', 'collision_detected', 'safety_stop0', 'safety_stop1')
            if snap.get(flag)
        ]
        # Older controller/adapted-gripper combinations can expose a pass-through
        # value in the SDK ``fault`` slot.  The bounded SDK read may also arrive
        # before the first post-dispatch CNDE frame.  SDK fault alone therefore
        # stays provisional.  A fresh CNDE fault can fail the command, while a
        # fresh healthy CNDE packet plus completion evidence can complete it.
        sdk_fault_disagrees = (
            explicit_feedback is not None
            and fault not in (None, 0)
            and packet_fault == 0
        )
        if explicit_feedback is not None and fault not in (None, 0):
            self._gripper_unconfirmed_sdk_fault = fault
        if packet_fault not in (None, 0):
            self._gripper_unconfirmed_sdk_fault = None
        reported_faults = []
        if packet_fault not in (None, 0):
            reported_faults.append(f'CNDE={packet_fault}')
        if stop_flags or reported_faults:
            if stop_flags:
                detail = 'Controller stop reported during gripper travel: ' + ', '.join(stop_flags) + '.'
                error_code = 'gripper_controller_stop'
            else:
                detail = 'Controller reported gripper fault: ' + ', '.join(reported_faults) + '.'
                error_code = 'gripper_fault'
            self._transition(cmd, 'failed', reason=detail, execution_state='failed',
                             actual_completion_state='failed', error_code=error_code, error_message=detail)
            return
        if feedback not in (None, 0, 1, 2):
            # Adapted grippers can pass through vendor-specific motion states.
            self._gripper_unrecognized_status = feedback
            return
        if feedback is not None:
            self._gripper_unrecognized_status = None
        position = explicit_position if explicit_position is not None else (
            snap.get('gripper_position_pct') if fresh_packet else None
        )
        target = cmd.target.gripper_pos_pct if cmd.target.gripper_pos_pct is not None else 100.0
        if feedback == 0:
            self._gripper_was_moving = True
        tolerance = 0 if cmd.is_mock else self.GRIPPER_POSITION_TOLERANCE_PCT
        arrived = position is not None and 0 <= position <= 100 and abs(round(target) - position) <= tolerance
        moved_from_start = (
            explicit_position is not None
            and self._gripper_start_position is not None
            and abs(explicit_position - self._gripper_start_position) > tolerance
        )
        direct_position_confirmation = arrived and (
            moved_from_start
            or (explicit_position is not None and (self._gripper_start_position is None or abs(explicit_position - self._gripper_start_position) <= tolerance))
        )
        if fault != 0 and not sdk_fault_disagrees and not direct_position_confirmation:
            return
        grasped = self._gripper_was_moving and target == 100 and feedback == 2
        observed_completion = self._gripper_was_moving and snap.get('gripper_position_pct') is None and feedback == 1
        if feedback in (1, 2) and (arrived or grasped or observed_completion):
            reason = 'Fresh gripper feedback confirmed travel or grasp completion.'
            if sdk_fault_disagrees:
                reason += f' Ignored contradictory SDK fault={fault} because fresh CNDE fault=0.'
                self._gripper_unconfirmed_sdk_fault = None
            elif direct_position_confirmation and fault not in (None, 0):
                if moved_from_start and self._gripper_start_position is not None:
                    reason += (
                        f' Direct position moved from {self._gripper_start_position:g}% to {explicit_position:g}% '
                        f'and reached target despite provisional SDK fault={fault}'
                        + (f' and position fault={explicit_position_fault}.' if explicit_position_fault not in (None, 0) else '.')
                    )
                else:
                    reason += (
                        f' Direct position confirmed at {explicit_position:g}% '
                        f'despite provisional SDK fault={fault}.'
                    )
                self._gripper_unconfirmed_sdk_fault = None
            self._transition(cmd, 'completed', reason=reason,
                             execution_state='completed', actual_completion_state='confirmed', progress_pct=100.0)

    def on_disconnect(self, late_stop_fn=None) -> None:
        with self._lock:
            self._stationary_report = None
            self._execution_generation += 1
            if self._dispatch_inflight and late_stop_fn is not None:
                self._late_stop_fn = late_stop_fn
            if self._dispatch_inflight or self._lease_owner == 'hand_guide':
                self._unknown_outcome = True
                self._execution_inhibited = True
            cmd = self._active
            if cmd is None:
                return
            if cmd.lifecycle_state in ('pending', 'approved'):
                self._transition(
                    cmd,
                    'cancelled',
                    reason='Driver disconnected prior to execution.',
                    approval_state='cancelled',
                    execution_state='not_started',
                )
            elif cmd.lifecycle_state in ('executing', 'stop_requested'):
                self._transition(
                    cmd,
                    'execution_unknown',
                    reason='Driver disconnected mid-execution.',
                    execution_state='execution_unknown',
                    actual_completion_state='unknown',
                    error_code='disconnected_during_motion',
                    error_message='Disconnected while motion was active; outcome unknown.',
                )

    def _find_in_history(self, command_id: str) -> MotionCommandRecord | None:
        for item in self._history:
            if item.command_id == command_id:
                return item
        return None

    def get_status(self, status_snap: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self.refresh_from_status(status_snap)
            caps = self.get_capabilities(status_snap)
            return {
                'ownership': self.execution_ownership(),
                'capabilities': caps.model_dump(),
                'active_command': self._active.model_dump() if self._active else None,
                'last_command': self._history[0].model_dump() if self._history else None,
                'history': [c.model_dump() for c in self._history],
            }

    def list_commands(self, status_snap: dict[str, Any]) -> list[dict[str, Any]]:
        with self._lock:
            self.refresh_from_status(status_snap)
            items: list[dict[str, Any]] = []
            if self._active is not None:
                items.append(self._active.model_dump())
            items.extend(c.model_dump() for c in self._history)
            return items

    def settle_unverified_gripper(self, command_id: str, status_snap: dict[str, Any]) -> dict[str, Any]:
        """Settle a rc=0 set_gripper command after travel dwell when adapted gripper lacks CNDE feedback."""
        with self._lock:
            self.refresh_from_status(status_snap)
            cmd = self._active
            if (
                cmd is not None
                and cmd.command_id == command_id
                and cmd.command_type == 'set_gripper'
                and cmd.lifecycle_state == 'executing'
                and cmd.sdk_return_code == 0
            ):
                stop_flags = [
                    flag for flag in ('emergency_stop', 'collision_detected', 'safety_stop0', 'safety_stop1')
                    if status_snap.get(flag)
                ]
                if not stop_flags and status_snap.get('connected', False):
                    self._transition(
                        cmd,
                        'completed',
                        reason='Gripper command (rc=0) settled after travel dwell (adapted gripper without CNDE feedback).',
                        execution_state='completed',
                        actual_completion_state='confirmed',
                        progress_pct=100.0,
                    )
            return self.get_command(command_id, status_snap)

    def get_command(self, command_id: str, status_snap: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self.refresh_from_status(status_snap)
            if self._active is not None and self._active.command_id == command_id:
                return self._active.model_dump()
            found = self._find_in_history(command_id)
            if found is not None:
                return found.model_dump()
            raise MotionNotFoundError(command_id)

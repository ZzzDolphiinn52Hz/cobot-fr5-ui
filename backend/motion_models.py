"""Unified Pydantic v2 models and 11-state lifecycle definitions for Phase 3.1/3.2 Motion Control."""
from __future__ import annotations

from datetime import datetime, timezone
import math
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


MotionCommandType = Literal[
    'move_j',
    'move_l',
    'jog',
    'set_speed',
    'enable',
    'disable',
    'reset_error',
    'stop',
    'move_home',
    'activate_gripper',
    'reset_gripper',
    'set_gripper',
    'open_gripper',
    'close_gripper',
]

MotionApprovalState = Literal['pending', 'approved', 'rejected', 'expired', 'cancelled']

MotionExecutionState = Literal[
    'not_started',
    'executing',
    'completed',
    'failed',
    'stop_requested',
    'stopped',
    'execution_unknown',
]

MotionLifecycleState = Literal[
    'pending',
    'approved',
    'rejected',
    'expired',
    'executing',
    'completed',
    'failed',
    'cancelled',
    'stop_requested',
    'stopped',
    'execution_unknown',
]

TERMINAL_LIFECYCLE_STATES: frozenset[str] = frozenset({
    'rejected',
    'expired',
    'completed',
    'failed',
    'cancelled',
    'stopped',
    'execution_unknown',
})

ACTIVE_LIFECYCLE_STATES: frozenset[str] = frozenset({
    'pending',
    'approved',
    'executing',
    'stop_requested',
})

ALLOWED_STATE_TRANSITIONS: dict[str, frozenset[str]] = {
    'pending': frozenset({'approved', 'rejected', 'expired', 'cancelled'}),
    'approved': frozenset({'executing', 'failed', 'cancelled'}),
    'executing': frozenset({'completed', 'failed', 'stop_requested', 'execution_unknown'}),
    'stop_requested': frozenset({'stopped', 'completed', 'failed', 'execution_unknown'}),
}


def _check_finite_floats(values: list[float], expected_len: int, field_name: str) -> list[float]:
    if len(values) != expected_len:
        raise ValueError(f'{field_name} must contain exactly {expected_len} numbers.')
    out: list[float] = []
    for idx, val in enumerate(values):
        fval = float(val)
        if not math.isfinite(fval):
            raise ValueError(f'{field_name}[{idx}] must be a finite number (NaN/Infinity rejected).')
        out.append(round(fval, 4))
    return out


class MotionTargetPayload(BaseModel):
    """Strict, unit-explicit target parameters; rejects NaN, Infinity, or mismatched lengths."""

    model_config = ConfigDict(extra='forbid')

    joints_deg: list[float] | None = None
    pose_mm_deg: list[float] | None = None
    jog_axis: int | None = Field(default=None, ge=1, le=6)
    jog_direction: Literal[-1, 1] | None = None
    jog_step: float | None = Field(default=None, gt=0.0, le=30.0)
    jog_frame: Literal['joint', 'base', 'tool', 'workobject'] | None = None
    tool_id: int | None = Field(default=None, ge=0, le=14)
    workobject_id: int | None = Field(default=None, ge=0, le=14)
    gripper_index: int | None = Field(default=None, ge=1, le=8)
    gripper_pos_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    gripper_force_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    source_position_name: str | None = Field(default=None, max_length=80)
    source_position_driver: Literal['mock', 'fairino'] | None = None
    units: dict[str, str] = Field(
        default_factory=lambda: {'joints': 'deg', 'pose_position': 'mm', 'pose_orientation': 'deg', 'speed': 'percent'}
    )

    @field_validator('joints_deg')
    @classmethod
    def validate_joints(cls, v: list[float] | None) -> list[float] | None:
        if v is None:
            return None
        return _check_finite_floats(v, 6, 'joints_deg')

    @field_validator('pose_mm_deg')
    @classmethod
    def validate_pose(cls, v: list[float] | None) -> list[float] | None:
        if v is None:
            return None
        return _check_finite_floats(v, 6, 'pose_mm_deg')

    @field_validator('jog_step')
    @classmethod
    def validate_jog_step(cls, v: float | None) -> float | None:
        if v is not None and not math.isfinite(v):
            raise ValueError('jog_step must be finite.')
        return v


class MotionRequestCreate(BaseModel):
    """Unified motion request payload submitted via REST or MCP."""

    model_config = ConfigDict(extra='forbid')

    command_type: MotionCommandType
    command_source: str = Field(default='web_ui', min_length=1, max_length=64)
    requested_speed_pct: float = Field(default=10.0, gt=0.0, le=100.0)
    target: MotionTargetPayload = Field(default_factory=MotionTargetPayload)
    note: str = Field(default='', max_length=256)
    mock_simulation_mode: Literal['normal', 'failure', 'timeout', 'disconnect'] | None = None

    @field_validator('requested_speed_pct')
    @classmethod
    def validate_speed(cls, v: float) -> float:
        fval = float(v)
        if not math.isfinite(fval):
            raise ValueError('requested_speed_pct must be finite.')
        return round(fval, 2)

    @model_validator(mode='after')
    def validate_command_parameters(self) -> 'MotionRequestCreate':
        if self.command_type == 'move_j':
            if self.target.joints_deg is None:
                raise ValueError('move_j requires target.joints_deg (6 values in degrees).')
        elif self.command_type == 'move_l':
            if self.target.pose_mm_deg is None:
                raise ValueError('move_l requires target.pose_mm_deg (6 values in mm/degrees).')
        elif self.command_type == 'jog':
            if self.target.jog_axis is None or self.target.jog_direction is None or self.target.jog_step is None:
                raise ValueError('jog requires target.jog_axis (1..6), jog_direction (-1|1), and jog_step (>0).')
        return self


class InterlockCheckItem(BaseModel):
    name: str
    passed: bool
    severity: Literal['blocker', 'warning', 'info'] = 'blocker'
    detail: str


class StationaryVerificationReport(BaseModel):
    verified: bool
    checked_at_utc: str
    controller_ip: str | None = None
    joints_deg: list[float] | None = None
    tcp_mm_deg: list[float] | None = None
    controller_fk_pose_mm_deg: list[float] | None = None
    fk_note: str = ''
    euler_check: dict[str, Any] | None = None
    cnde_liveliness: str = 'unknown'
    controller_soft_limits_deg: list[tuple[float, float]] | None = None
    limit_note: str = ''
    stop_channel_ok: bool = False
    stop_note: str = ''
    enabled: bool | None = None
    robot_mode: str | None = None


class MotionCapabilitiesModel(BaseModel):
    driver: str
    robot_id: str
    read_only: bool
    physical_motion_enabled: bool
    physical_jog_enabled: bool = False
    physical_movel_enabled: bool = False
    physical_service_controls_enabled: bool = False
    unrestricted_limits: bool = False
    mock_execution_allowed: bool
    require_stationary_check: bool = True
    stationary_verified: bool = False
    stationary_checked_at_utc: str | None = None
    euler_convention_verified: bool = False
    euler_check_note: str = ''
    max_step_deg: float = 5.0
    max_teach_step_deg: float = 15.0
    max_jog_step_deg: float = 5.0
    max_speed_pct: float = 10.0
    supported_commands: list[str] = Field(default_factory=list)
    mock_commands: list[str] = Field(default_factory=list)
    speed_range_pct: tuple[float, float] = (1.0, 100.0)
    urdf_soft_limits_deg: list[tuple[float, float]] = Field(default_factory=list)
    controller_soft_limits_deg: list[tuple[float, float]] | None = None
    urdf_limits_disclaimer: str = (
        'URDF limits are host visual/sanity envelopes only and do NOT represent verified controller safety limits.'
    )
    stop_architecture_verified: bool = False
    blocked_reasons: list[str] = Field(default_factory=list)


class StateTransitionEntry(BaseModel):
    from_state: str | None
    to_state: str
    at_utc: str
    reason: str = ''


class MotionCommandRecord(BaseModel):
    command_id: str
    robot_id: str
    driver: str
    driver_identity: str
    is_mock: bool
    command_type: MotionCommandType
    command_source: str
    created_at_utc: str
    expires_at_utc: str
    expires_in_sec: float
    target: MotionTargetPayload
    requested_speed_pct: float
    approval_state: MotionApprovalState
    execution_state: MotionExecutionState
    lifecycle_state: MotionLifecycleState
    sdk_return_code: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    actual_completion_state: Literal['not_started', 'in_progress', 'confirmed', 'stopped', 'failed', 'unknown'] = 'not_started'
    progress_pct: float | None = None
    note: str = ''
    interlocks: list[InterlockCheckItem] = Field(default_factory=list)
    state_history: list[StateTransitionEntry] = Field(default_factory=list)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

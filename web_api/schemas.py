"""Pydantic v2 request, response, error, and WebSocket message schemas."""
from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field

from backend.motion_models import MotionCapabilitiesModel, MotionCommandRecord, StationaryVerificationReport


class ErrorDetail(BaseModel):
    code: str
    message: str
    detail: Any | None = None


class ErrorResponse(BaseModel):
    request_id: str
    error: ErrorDetail


class HealthResponse(BaseModel):
    request_id: str
    status: Literal['ok', 'degraded']
    driver: str
    connected: bool
    stale: bool
    host_freshness: str
    telemetry_running: bool
    ws_clients: int
    uptime_sec: float


class SystemInfoResponse(BaseModel):
    request_id: str
    app_name: str
    version: str
    phase: str
    driver: str
    read_only: bool
    physical_motion_enabled: bool
    sdk_version: str | None = None
    controller_version: str | None = None
    urdf_model: str | None = None
    multi_user_ready: dict[str, Any]
    capabilities: dict[str, bool]


class RobotStatusResponse(BaseModel):
    request_id: str
    sequence: int
    connected: bool
    stale: bool
    driver: str
    controller_ip: str | None = None
    sdk_version: str | None = None
    controller_version: str | None = None
    joints_deg: list[float] | None = None
    tcp_mm_deg: list[float] | None = None
    flange_pose_mm_deg: list[float] | None = None
    tool_offset_mm_deg: list[float] | None = None
    wobj_offset_mm_deg: list[float] | None = None
    ft_sensor_data: list[float] | None = None
    gripper: str = 'unknown'
    motion_supported: bool = False
    robot_mode: str | None = None
    robot_mode_code: int | None = None
    robot_state: str | None = None
    robot_state_code: int | None = None
    program_state: str | None = None
    program_state_code: int | None = None
    enabled: bool | None = None
    motion_complete: bool | None = None
    motion_progress_pct: float | None = None
    main_error_code: int | None = None
    sub_error_code: int | None = None
    tool_id: int | None = None
    workobject_id: int | None = None
    emergency_stop: bool | None = None
    collision_detected: bool | None = None
    safety_stop0: bool | None = None
    safety_stop1: bool | None = None
    host_received_at_utc: str | None = None
    data_age_sec: float | None = None
    host_freshness: str
    controller_freshness: str
    end_to_end_latency: str
    telemetry_source: str | None = None
    controller_frame: int | None = None
    read_duration_ms: float | None = None
    sample_rate_hz: float | None = None
    skipped_polls: int = 0
    rate_degraded: bool = False
    effective_poll_hz: float | None = None
    diagnostics: list[str] = Field(default_factory=list)
    note: str = ''
    cache_updated_at_utc: str | None = None
    cache_disclaimer: str
    pending: dict[str, Any] | None = None
    last_request: dict[str, Any] | None = None
    request_history: list[dict[str, Any]] = Field(default_factory=list)


class JointsResponse(BaseModel):
    request_id: str
    connected: bool
    stale: bool
    host_freshness: str
    controller_freshness: str
    joint_names: list[str]
    units: str = 'degrees'
    joints_deg: list[float] | None = None
    joints_rad: list[float] | None = None
    host_received_at_utc: str | None = None
    data_age_sec: float | None = None


class TcpResponse(BaseModel):
    request_id: str
    connected: bool
    stale: bool
    host_freshness: str
    controller_freshness: str
    units: dict[str, str]
    tcp_mm_deg: list[float] | None = None
    tool_id: int | None = None
    workobject_id: int | None = None
    tool_offset_mm_deg: list[float] | None = None
    wobj_offset_mm_deg: list[float] | None = None
    euler_convention_verified: bool = False
    host_received_at_utc: str | None = None
    data_age_sec: float | None = None


class FlangeResponse(BaseModel):
    request_id: str
    connected: bool
    stale: bool
    host_freshness: str
    units: dict[str, str]
    sdk_flange_pose_mm_deg: list[float] | None = None
    fk_flange_pose_mm_deg: list[float] | None = None
    flange_offset_z_m: float
    fk_provenance: str
    euler_convention_verified: bool = False
    host_received_at_utc: str | None = None
    data_age_sec: float | None = None


class DiagnosticsResponse(BaseModel):
    request_id: str
    connected: bool
    stale: bool
    driver: str
    host_freshness: str
    controller_freshness: str
    end_to_end_latency: str
    main_error_code: int | None = None
    sub_error_code: int | None = None
    emergency_stop: bool | None = None
    collision_detected: bool | None = None
    safety_stop0: bool | None = None
    safety_stop1: bool | None = None
    diagnostics: list[str] = Field(default_factory=list)
    note: str = ''
    cache_disclaimer: str


class ConnectionActionResponse(BaseModel):
    request_id: str
    action: Literal['connect', 'disconnect']
    connected: bool
    driver: str
    stale: bool
    message: str


class PerformanceResponse(BaseModel):
    request_id: str
    driver: str
    connected: bool
    telemetry_running: bool
    configured_telemetry_hz: int
    effective_poll_hz: float | None = None
    rate_degraded: bool
    sample_rate_hz: float | None = None
    read_duration_ms: float | None = None
    skipped_polls: int
    telemetry_source: str | None = None
    host_sample_age_sec: float | None = None
    host_freshness: str
    controller_freshness: str
    ws_client_count: int
    ws_broadcast_rate_hz: float
    ws_dropped_messages: int


class LinkVisualAsset(BaseModel):
    link_name: str
    mesh_url: str
    origin_xyz: list[float]
    origin_rpy: list[float]
    scale: list[float]


class JointDescription(BaseModel):
    name: str
    parent_link: str
    child_link: str
    axis: list[float]
    origin_xyz: list[float]
    origin_rpy: list[float]
    limit_lower_deg: float | None = None
    limit_upper_deg: float | None = None


class RobotDescriptionResponse(BaseModel):
    request_id: str
    robot_name: str
    urdf_url: str
    coordinate_frame: str
    joint_order: list[int]
    joint_names: list[str]
    units: dict[str, str]
    flange_offset_z_m: float
    euler_convention_verified: bool
    joints: list[JointDescription]
    links: list[LinkVisualAsset]


class PositionItemSchema(BaseModel):
    id: int | None = None
    name: str
    driver: str
    controller_identity: str | None = None
    joints_deg: list[float]
    tcp_mm_deg: list[float] | None = None
    units: dict[str, str]
    captured_at_utc: str
    host_telemetry_received_at_utc: str | None = None
    tool_id: int | None = None
    workobject_id: int | None = None
    validation_state: str


class PositionListResponse(BaseModel):
    request_id: str
    count: int
    positions: list[PositionItemSchema]


class PositionDetailResponse(BaseModel):
    request_id: str
    position: PositionItemSchema


class PositionCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    overwrite: bool = False


class PositionDeleteResponse(BaseModel):
    request_id: str
    deleted: str


class WsTelemetryMessage(BaseModel):
    schema_version: str = '1.0'
    type: Literal['telemetry', 'heartbeat', 'error']
    timestamp_utc: str
    sequence: int = 0
    data: dict[str, Any] | None = None
    detail: str | None = None


class MotionCapabilitiesResponse(BaseModel):
    request_id: str
    capabilities: MotionCapabilitiesModel


class MotionStatusResponse(BaseModel):
    request_id: str
    ownership: dict[str, Any] = Field(default_factory=dict)
    capabilities: MotionCapabilitiesModel
    active_command: MotionCommandRecord | None = None
    last_command: MotionCommandRecord | None = None
    history: list[MotionCommandRecord] = Field(default_factory=list)


class MotionCommandResponse(BaseModel):
    request_id: str
    command: MotionCommandRecord


class MotionCommandListResponse(BaseModel):
    request_id: str
    count: int
    commands: list[MotionCommandRecord] = Field(default_factory=list)


class MotionDecisionRequest(BaseModel):
    reason: str = Field(default='', max_length=256)


class MotionStopResponse(BaseModel):
    request_id: str
    stopped: bool
    outcome: Literal['confirmed', 'cancelled_pending', 'unknown', 'requested']
    message: str
    command: MotionCommandRecord | None = None


class MotionStationaryVerifyResponse(BaseModel):
    request_id: str
    report: StationaryVerificationReport

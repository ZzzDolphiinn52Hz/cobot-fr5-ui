from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class RobotStatus:
    connected: bool
    driver: str
    joints_deg: tuple[float, ...] | None = None
    tcp_mm_deg: tuple[float, ...] | None = None
    gripper: str = 'unknown'
    motion_supported: bool = False
    note: str = ''
    controller_ip: str | None = None
    sdk_version: str | None = None
    controller_version: str | None = None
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
    stale: bool = True
    controller_freshness: str = 'unknown'
    diagnostics: tuple[str, ...] = ()
    flange_pose_mm_deg: tuple[float, ...] | None = None
    tool_offset_mm_deg: tuple[float, ...] | None = None
    wobj_offset_mm_deg: tuple[float, ...] | None = None
    ft_sensor_data: tuple[float, ...] | None = None
    telemetry_source: str | None = None
    read_duration_ms: float | None = None
    end_to_end_latency: str = 'unknown'
    controller_frame: int | None = None
    gripper_motion_status: int | None = None
    gripper_position_pct: int | None = None
    gripper_fault: int | None = None


class RobotInterface(ABC):
    """Driver contract. Units: degrees, TCP position mm, TCP orientation degrees.
    Methods are synchronous; RobotService serializes all calls.
    This is not a safety-rated interface.
    """

    @abstractmethod
    def connect(self) -> None: ...

    @abstractmethod
    def disconnect(self) -> None: ...

    @abstractmethod
    def get_status(self) -> RobotStatus: ...

    @abstractmethod
    def move_home(self) -> None: ...

    @abstractmethod
    def open_gripper(self) -> None: ...

    @abstractmethod
    def close_gripper(self) -> None: ...

    @abstractmethod
    def stop(self) -> None: ...

    # Phase 3.1 extended motion abstraction contract (default safe stubs preserve existing subclasses).
    def get_motion_capabilities(self) -> dict[str, Any]:
        return {
            'driver': 'unknown',
            'physical_motion_enabled': False,
            'supported_commands': [],
            'stop_architecture_verified': False,
        }

    def move_joints(self, joints_deg: tuple[float, ...] | list[float], speed_pct: float = 20.0, **kwargs) -> int:
        raise NotImplementedError('move_joints is not implemented by this driver.')

    def move_linear(self, pose_mm_deg: tuple[float, ...] | list[float], speed_pct: float = 20.0, **kwargs) -> int:
        raise NotImplementedError('move_linear is not implemented by this driver.')

    def start_jog(self, axis: int, direction: int, step: float, frame: str = 'joint', speed_pct: float = 20.0) -> int:
        raise NotImplementedError('start_jog is not implemented by this driver.')

    def stop_jog(self, frame: str = 'joint') -> int:
        raise NotImplementedError('stop_jog is not implemented by this driver.')

    def set_speed_override(self, speed_pct: float) -> int:
        raise NotImplementedError('set_speed_override is not implemented by this driver.')

    def set_robot_enable(self, enabled: bool) -> int:
        raise NotImplementedError('set_robot_enable is not implemented by this driver.')

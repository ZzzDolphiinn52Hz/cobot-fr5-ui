from datetime import datetime, timezone
import math
import time
from typing import Any
from interfaces.robot_interface import RobotInterface, RobotStatus


class MockDriver(RobotInterface):
    """Simulation-only robot driver supporting Phase 3.1 time-interpolated joint motion tests."""

    def __init__(self, home):
        self.home = tuple(map(float, home))
        if len(self.home) != 6 or not all(map(math.isfinite, self.home)):
            raise ValueError('Mock home must contain 6 finite joint angles')
        self.connected = False
        self.joints = (0.0,) * 6
        self.gripper = 'unknown'
        self._gripper_position_pct: int | None = None
        self.speed_override_pct = 20.0
        self.enabled = True
        self._sim_motion: dict[str, Any] | None = None
        self._last_progress_pct: float | None = None

    def connect(self):
        self.connected = True
        self._sim_motion = None
        self._last_progress_pct = None

    def disconnect(self):
        self.connected = False
        self._sim_motion = None
        self._last_progress_pct = None

    def _require(self):
        if not self.connected:
            raise RuntimeError('Mock is disconnected')

    def _advance_simulation(self) -> tuple[str | None, bool | None, float | None]:
        if not self.connected:
            return None, None, None

        plan = self._sim_motion
        if plan is None:
            return 'stopped', True, self._last_progress_pct

        elapsed = max(0.0, time.monotonic() - plan['started_mono'])
        mode = plan.get('simulate_mode')
        if mode == 'disconnect' and elapsed >= 0.02:
            self.connected = False
            self._sim_motion = None
            return None, None, None
        if mode == 'timeout':
            self._last_progress_pct = 50.0
            return 'running', False, 50.0

        duration = max(0.001, float(plan['duration_sec']))
        alpha = min(1.0, elapsed / duration)
        start_q = plan['start_joints']
        target_q = plan['target_joints']
        self.joints = tuple(round(start_q[i] + alpha * (target_q[i] - start_q[i]), 4) for i in range(6))

        if alpha >= 1.0:
            self.joints = target_q
            self._sim_motion = None
            self._last_progress_pct = 100.0
            return 'stopped', True, 100.0

        pct = round(alpha * 100.0, 1)
        self._last_progress_pct = pct
        return 'running', False, pct

    def get_motion_capabilities(self) -> dict[str, Any]:
        return {
            'driver': 'mock',
            'physical_motion_enabled': False,
            'physical_jog_enabled': False,
            'mock_execution_allowed': True,
            'supported_commands': ['move_j', 'jog', 'move_home', 'stop', 'set_speed', 'open_gripper', 'close_gripper'],
            'stop_architecture_verified': False,
        }

    def get_status(self):
        robot_state, motion_complete, progress_pct = self._advance_simulation()
        return RobotStatus(
            connected=self.connected,
            driver='mock',
            joints_deg=self.joints if self.connected else None,
            tcp_mm_deg=None,
            gripper=self.gripper,
            gripper_motion_status=1 if self._gripper_position_pct is not None else None,
            gripper_position_pct=self._gripper_position_pct,
            gripper_fault=0,
            motion_supported=self.connected,
            note='Simulation only; no FK, collision, dynamics, physical movement, or safety validation.',
            robot_mode='simulation',
            robot_state=robot_state,
            enabled=self.enabled if self.connected else None,
            motion_complete=motion_complete,
            motion_progress_pct=progress_pct,
            host_received_at_utc=datetime.now(timezone.utc).isoformat(),
            data_age_sec=0.0,
            stale=not self.connected,
            controller_freshness='not applicable (mock)',
            telemetry_source='mock',
            end_to_end_latency='not applicable (mock)',
            diagnostics=('Mock telemetry only.',),
        )

    def move_joints(
        self,
        joints_deg,
        speed_pct: float = 20.0,
        duration_override_sec: float | None = None,
        simulate_mode: str | None = None,
    ) -> int:
        self._require()
        target = tuple(float(v) for v in joints_deg)
        if len(target) != 6 or not all(math.isfinite(v) for v in target):
            raise ValueError('Target joints must contain 6 finite degrees')
        spd = float(speed_pct)
        if not math.isfinite(spd) or not (0.0 < spd <= 100.0):
            raise ValueError('Speed must be in (0, 100]%')

        if simulate_mode == 'failure':
            return 101

        max_delta = max(abs(target[i] - self.joints[i]) for i in range(6))
        if duration_override_sec is not None:
            duration = max(0.01, float(duration_override_sec))
        else:
            # Smooth realistic visual glide proportional to delta/speed, capped for crisp UI & tests.
            deg_per_sec = max(5.0, spd * 1.8)
            duration = min(4.0, max(0.25, max_delta / deg_per_sec))

        self._last_progress_pct = 0.0
        self._sim_motion = {
            'start_joints': self.joints,
            'target_joints': target,
            'started_mono': time.monotonic(),
            'duration_sec': duration,
            'simulate_mode': simulate_mode,
        }
        return 0

    def set_speed_override(self, speed_pct: float) -> int:
        self._require()
        spd = float(speed_pct)
        if not math.isfinite(spd) or not (0.0 < spd <= 100.0):
            return 4
        self.speed_override_pct = round(spd, 2)
        return 0

    def start_jog(self, axis: int, direction: int, step: float, frame: str = 'joint', speed_pct: float = 10.0) -> int:
        self._require()
        if frame != 'joint':
            raise ValueError('Only joint frame jog is supported in Phase 3.3')
        ax = int(axis)
        if not 1 <= ax <= 6:
            raise ValueError('Jog axis must be in 1..6')
        dir_sign = 1 if int(direction) >= 0 else -1
        target = list(self.joints)
        target[ax - 1] += dir_sign * float(step)
        return self.move_joints(target, speed_pct=speed_pct)

    def stop_jog(self, frame: str = 'joint') -> int:
        self.stop()
        return 0

    def move_home(self):
        self._require()
        self._sim_motion = None
        self._last_progress_pct = 100.0
        self.joints = self.home

    def open_gripper(self):
        self._require()
        self.gripper = 'open'

    def close_gripper(self):
        self._require()
        self.gripper = 'closed'

    def activate_gripper(self, index: int = 1, action: int = 1) -> int:
        self._require()
        self.gripper = 'activated' if int(action) == 1 else 'reset'
        return 0

    def move_gripper(self, pos_pct: float, speed_pct: float = 50.0, force_pct: float = 50.0, index: int = 2) -> int:
        self._require()
        p = max(0, min(100, int(round(float(pos_pct)))))
        self.gripper = 'open' if p == 0 else ('closed' if p == 100 else f'{p}%')
        self._gripper_position_pct = p
        return 0

    def stop(self):
        self._require()
        # Capture intermediate angle if stopping mid-simulation.
        if self._sim_motion is not None:
            self._advance_simulation()
            self._sim_motion = None

    def set_robot_enable(self, enabled: bool) -> int:
        self._require()
        self.enabled = bool(enabled)
        return 0

    def reset_all_error(self) -> int:
        self._require()
        return 0

    def set_drag_teach(self, enabled: bool) -> int:
        self._require()
        self.drag_teach_enabled = bool(enabled)
        return 0

    def verify_stationary(self) -> dict[str, Any]:
        self._require()
        return {
            'verified': True,
            'checked_at_utc': datetime.now(timezone.utc).isoformat(),
            'controller_ip': None,
            'joints_deg': list(self.joints),
            'tcp_mm_deg': None,
            'controller_fk_pose_mm_deg': None,
            'fk_note': 'Mock simulation only; no real kinematics check.',
            'cnde_liveliness': 'not applicable (mock)',
            'controller_soft_limits_deg': None,
            'limit_note': 'Mock uses URDF host sanity limits only.',
            'stop_channel_ok': True,
            'stop_note': 'Mock instant stop verified.',
            'enabled': self.enabled,
            'robot_mode': 'simulation',
        }

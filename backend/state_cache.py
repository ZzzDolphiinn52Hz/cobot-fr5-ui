"""Thread-safe robot state cache shared by REST API, WebSocket, and MCP."""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
from threading import Lock
import time


class RobotStateCache:
    """Stores the latest RobotStatus snapshot without fabricating missing SDK values.

    Distinguishes host sample freshness (measured from host monotonic receipt time)
    from controller packet freshness (explicitly 'unknown' unless verified by SDK).
    """

    def __init__(self, driver_name: str, stale_after_sec: float = 3.0, controller_ip: str | None = None):
        self._lock = Lock()
        self.stale_after_sec = float(stale_after_sec)
        self._sequence = 0
        self._received_monotonic: float | None = None
        self._snapshot = self._initial_snapshot(driver_name, controller_ip)

    @staticmethod
    def _initial_snapshot(driver_name: str, controller_ip: str | None) -> dict:
        is_mock = driver_name == 'mock'
        return {
            'sequence': 0,
            'connected': False,
            'stale': True,
            'driver': driver_name,
            'controller_ip': controller_ip if not is_mock else None,
            'sdk_version': None,
            'controller_version': None,
            'joints_deg': None,
            'tcp_mm_deg': None,
            'flange_pose_mm_deg': None,
            'tool_offset_mm_deg': None,
            'wobj_offset_mm_deg': None,
            'gripper': 'unknown',
            'motion_supported': False,
            'robot_mode': None,
            'robot_mode_code': None,
            'robot_state': None,
            'robot_state_code': None,
            'program_state': None,
            'program_state_code': None,
            'enabled': None,
            'motion_complete': None,
            'motion_progress_pct': None,
            'main_error_code': None,
            'sub_error_code': None,
            'tool_id': None,
            'workobject_id': None,
            'ft_sensor_data': None,
            'emergency_stop': None,
            'collision_detected': None,
            'safety_stop0': None,
            'safety_stop1': None,
            'host_received_at_utc': None,
            'data_age_sec': None,
            'host_freshness': 'unavailable',
            'controller_freshness': 'not applicable (mock)' if is_mock else 'unknown',
            'end_to_end_latency': 'not applicable (mock)' if is_mock else 'unknown',
            'telemetry_source': None,
            'controller_frame': None,
            'read_duration_ms': None,
            'sample_rate_hz': 0.0,
            'skipped_polls': 0,
            'rate_degraded': False,
            'effective_poll_hz': None,
            'diagnostics': [],
            'note': 'Disconnected; awaiting explicit connect.',
            'cache_updated_at_utc': datetime.now(timezone.utc).isoformat(),
            'cache_disclaimer': (
                'Reading cached state does not prove live physical controller connectivity '
                'or active CNDE packet arrival.'
            ),
            'pending': None,
            'last_request': None,
            'request_history': [],
        }

    @staticmethod
    def _normalize_six(values):
        if values is None:
            return None
        return [float(v) for v in values]

    def update(
        self,
        status: dict,
        *,
        skipped_polls: int = 0,
        rate_degraded: bool = False,
        effective_poll_hz: float | None = None,
    ) -> dict:
        now_mono = time.monotonic()
        now_utc = datetime.now(timezone.utc).isoformat()
        with self._lock:
            self._sequence += 1
            snap = deepcopy(status)
            for key in ('joints_deg', 'tcp_mm_deg', 'flange_pose_mm_deg', 'tool_offset_mm_deg', 'wobj_offset_mm_deg', 'ft_sensor_data'):
                snap[key] = self._normalize_six(snap.get(key))
            snap['diagnostics'] = list(snap.get('diagnostics') or ())
            snap['sequence'] = self._sequence
            snap['skipped_polls'] = int(skipped_polls)
            snap['rate_degraded'] = bool(rate_degraded)
            snap['effective_poll_hz'] = effective_poll_hz
            snap['cache_updated_at_utc'] = now_utc
            snap['cache_disclaimer'] = (
                'Reading cached state does not prove live physical controller connectivity '
                'or active CNDE packet arrival.'
            )

            connected = bool(snap.get('connected'))
            stale = bool(snap.get('stale', True))
            if connected and not stale and snap.get('host_received_at_utc'):
                self._received_monotonic = now_mono
                snap['host_freshness'] = 'fresh'
            elif connected:
                if self._received_monotonic is None:
                    snap['host_freshness'] = 'unavailable'
                else:
                    snap['host_freshness'] = 'stale'
            else:
                self._received_monotonic = None
                snap['host_freshness'] = 'unavailable'

            self._snapshot = snap
            return self._materialize_unlocked(now_mono)

    def mark_unavailable(
        self,
        reason: str,
        *,
        driver_name: str | None = None,
        controller_ip: str | None = None,
        skipped_polls: int = 0,
        rate_degraded: bool = False,
        effective_poll_hz: float | None = None,
    ) -> dict:
        now_mono = time.monotonic()
        now_utc = datetime.now(timezone.utc).isoformat()
        with self._lock:
            self._sequence += 1
            snap = deepcopy(self._snapshot)
            if driver_name is not None:
                snap['driver'] = driver_name
            if controller_ip is not None:
                snap['controller_ip'] = controller_ip
            snap['sequence'] = self._sequence
            snap['connected'] = False
            snap['stale'] = True
            snap['host_freshness'] = 'unavailable'
            snap['sample_rate_hz'] = 0.0
            snap['skipped_polls'] = int(skipped_polls)
            snap['rate_degraded'] = bool(rate_degraded)
            snap['effective_poll_hz'] = effective_poll_hz
            snap['cache_updated_at_utc'] = now_utc
            diags = list(snap.get('diagnostics') or ())
            if reason and (not diags or diags[-1] != reason):
                diags.append(reason)
            snap['diagnostics'] = diags[-20:]
            snap['note'] = reason
            self._received_monotonic = None
            self._snapshot = snap
            return self._materialize_unlocked(now_mono)

    def _materialize_unlocked(self, now_mono: float) -> dict:
        snap = deepcopy(self._snapshot)
        if self._received_monotonic is not None:
            age = max(0.0, now_mono - self._received_monotonic)
            snap['data_age_sec'] = round(age, 3)
            if age > self.stale_after_sec:
                snap['stale'] = True
                snap['host_freshness'] = 'stale'
        elif not snap.get('connected'):
            snap['stale'] = True
            snap['host_freshness'] = 'unavailable'
        return snap

    def snapshot(self) -> dict:
        with self._lock:
            return self._materialize_unlocked(time.monotonic())

    @property
    def sequence(self) -> int:
        with self._lock:
            return self._sequence

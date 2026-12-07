"""Read-only adapter for the ROS 2 Gateway contract v0.1."""
from datetime import datetime, timezone
import json
import math
import os
from threading import Event, Lock, Thread
import time
from urllib.parse import urlsplit, urlunsplit

import httpx
from websockets.sync.client import connect as ws_connect

from interfaces.robot_interface import RobotInterface, RobotStatus


class ROS2Driver(RobotInterface):
    def __init__(self, base_url, robot_id='fr5_primary', stale_after_sec=3.0):
        parsed = urlsplit(base_url)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ('', '/'):
            raise ValueError('Gateway URL must be an HTTP(S) origin without credentials or path.')
        self.base_url = base_url.rstrip('/')
        self.ws_url = urlunsplit(('wss' if parsed.scheme == 'https' else 'ws', parsed.netloc, '/ws/v1/telemetry', '', ''))
        self.robot_id = robot_id
        self.stale_after_sec = float(stale_after_sec)
        self._lock = Lock()
        self._stop = Event()
        self._thread = None
        self._ws = None
        self._latest = None
        self._received = 0.0
        self._session = None
        self._sequence = -1
        self._connected = False
        self._planning_available = False

    def _headers(self):
        token = os.environ.get('TELEKIN_GATEWAY_TOKEN', '')
        if not token:
            raise RuntimeError('TELEKIN_GATEWAY_TOKEN is required.')
        return {'Authorization': 'Bearer ' + token}

    def _validate(self, data):
        if not isinstance(data, dict) or data.get('schema_version') != '0.1' or data.get('robot_id') != self.robot_id:
            raise ValueError('Gateway telemetry identity or schema mismatch.')
        if data.get('hardware_mode') != 'fake':
            raise ValueError('M1 requires Gateway fake hardware mode.')
        names = data.get('joint_names')
        values = data.get('joint_positions_rad')
        if not isinstance(names, list) or set(names) != {f'j{i}' for i in range(1, 7)} or len(names) != 6:
            raise ValueError('Invalid joint names.')
        if not isinstance(values, list) or len(values) != 6 or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in values):
            raise ValueError('Invalid joint positions.')
        session = data.get('session_id')
        sequence = data.get('sequence')
        if not isinstance(session, str) or not session or not isinstance(sequence, int) or isinstance(sequence, bool) or sequence < 0:
            raise ValueError('Invalid telemetry session or sequence.')
        timestamp = datetime.fromisoformat(str(data.get('timestamp')).replace('Z', '+00:00'))
        if timestamp.utcoffset() is None:
            raise ValueError('Telemetry timestamp must include UTC offset.')
        if not isinstance(data.get('connected'), bool) or not isinstance(data.get('stale'), bool):
            raise ValueError('Invalid telemetry connection status.')
        joints = dict(zip(names, values))
        return session, sequence, tuple(math.degrees(joints[f'j{i}']) for i in range(1, 7))

    def _accept(self, data):
        session, sequence, joints = self._validate(data)
        with self._lock:
            if self._session == session and sequence <= self._sequence:
                return
            self._session, self._sequence = session, sequence
            self._latest = (dict(data), joints)
            self._received = time.monotonic()

    def connect(self):
        if self._thread and self._thread.is_alive():
            return
        headers = self._headers()
        try:
            with httpx.Client(base_url=self.base_url, headers=headers, timeout=3.0, trust_env=False) as client:
                health = client.get('/api/v1/health')
                health.raise_for_status()
                if not isinstance(health.json(), dict) or not health.json().get('status') or not health.json().get('version'):
                    raise ValueError('Invalid Gateway health response.')
                capabilities = client.get('/api/v1/capabilities')
                capabilities.raise_for_status()
                caps = capabilities.json()
                if caps.get('telemetry') is not True:
                    raise ValueError('Gateway telemetry is unavailable.')
                readonly = caps.get('planning') is False and caps.get('execution') is False
                fake_motion = (
                    caps.get('planning') is True and caps.get('execution') is True
                    and caps.get('hardware_mode') == 'fake'
                )
                if not (readonly or fake_motion):
                    raise ValueError('Gateway capabilities are incompatible or not fake.')

                response = client.get('/api/v1/robot/state')
                response.raise_for_status()
                initial = response.json()
                self._validate(initial)
            ws = ws_connect(self.ws_url, additional_headers=headers, open_timeout=3, close_timeout=1, proxy=None, legacy=True)
        except Exception as exc:
            raise RuntimeError(f'Gateway connection failed ({type(exc).__name__}).') from None
        with self._lock:
            self._session, self._sequence = None, -1
            self._connected = True
            self._planning_available = fake_motion
            self._ws = ws
        self._accept(initial)
        self._stop.clear()
        self._thread = Thread(target=self._receive, daemon=True, name='ros2-gateway-telemetry')
        self._thread.start()

    def _receive(self):
        try:
            while not self._stop.is_set():
                with self._lock:
                    ws = self._ws
                self._accept(json.loads(ws.recv()))
        except Exception:
            pass
        finally:
            with self._lock:
                self._connected = False
                ws = self._ws
                self._ws = None
            if ws:
                ws.close()

    def disconnect(self):
        self._stop.set()
        with self._lock:
            ws, self._ws = self._ws, None
            self._connected = False
        if ws:
            ws.close()
        if self._thread:
            self._thread.join(timeout=2)
            self._thread = None

    def get_status(self):
        with self._lock:
            connected, latest, received = self._connected, self._latest, self._received
        age = time.monotonic() - received if received else None
        stale = not connected or latest is None or latest[0]['stale'] or age is None or age > self.stale_after_sec
        data, joints = latest if latest else ({}, None)
        return RobotStatus(
            connected=connected and data.get('connected', False), driver='ros2',
            joints_deg=joints, motion_supported=False, stale=stale,
            robot_mode='simulation', robot_state=data.get('robot_state', 'unknown'),
            host_received_at_utc=data.get('timestamp'), data_age_sec=age,
            controller_freshness='stale' if stale else 'fresh',
            telemetry_source='ros2_gateway', note='ROS 2 Gateway fake hardware; read-only telemetry.',
        )

    def plan_joint_motion(self, joints_deg, velocity_scaling):
        with self._lock:
            permitted = self._connected and self._planning_available
            session = self._session
            latest = self._latest
            received = self._received
        if not permitted or latest is None or latest[0]['stale'] or not latest[0]['connected'] or time.monotonic() - received > self.stale_after_sec:
            raise RuntimeError('Fresh fake Gateway telemetry and planning capability are required.')
        if len(joints_deg) != 6 or any(not math.isfinite(float(v)) for v in joints_deg):
            raise ValueError('Six finite joint angles are required.')
        if not 0 < float(velocity_scaling) <= 1:
            raise ValueError('Velocity scaling must be greater than zero and at most one.')
        try:
            with httpx.Client(base_url=self.base_url, headers=self._headers(), timeout=5.0, trust_env=False) as client:
                response = client.post('/api/v1/plans', json={
                    'joint_positions_rad': [math.radians(float(v)) for v in joints_deg],
                    'velocity_scaling': float(velocity_scaling),
                })
                response.raise_for_status()
                result = response.json()
        except Exception as exc:
            raise RuntimeError(f'Gateway planning failed ({type(exc).__name__}).') from None
        if not isinstance(result, dict) or result.get('session_id') != session or result.get('status') != 'planned':
            raise RuntimeError('Invalid plan or Gateway session changed.')
        names = result.get('joint_names')
        points = result.get('trajectory')
        if not isinstance(result.get('plan_id'), str) or not result['plan_id'] or not isinstance(names, list) or len(names) != 6 or set(names) != {f'j{i}' for i in range(1, 7)}:
            raise RuntimeError('Invalid Gateway plan identity or joint names.')
        try:
            expiry = datetime.fromisoformat(str(result['expires_at']).replace('Z', '+00:00'))
            if expiry.utcoffset() is None or expiry <= datetime.now(timezone.utc):
                raise ValueError()
            if not isinstance(points, list) or not points:
                raise ValueError()
            trajectory = []
            previous = -1.0
            for point in points:
                seconds = float(point['time_from_start_sec'])
                positions = point['positions_rad']
                if not math.isfinite(seconds) or seconds < 0 or seconds <= previous or not isinstance(positions, list) or len(positions) != 6:
                    raise ValueError()
                if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in positions):
                    raise ValueError()
                ordered = dict(zip(names, positions))
                trajectory.append({'time_from_start_sec': seconds, 'positions_deg': [math.degrees(ordered[f'j{i}']) for i in range(1, 7)]})
                previous = seconds
        except (KeyError, TypeError, ValueError, OverflowError):
            raise RuntimeError('Invalid Gateway trajectory or expiry.') from None
        with self._lock:
            if not self._connected or self._session != session:
                raise RuntimeError('Gateway session changed during planning.')
        return {'plan_id': result['plan_id'], 'session_id': session, 'status': 'planned',
                'joint_names': [f'j{i}' for i in range(1, 7)], 'trajectory': trajectory,
                'expires_at': result['expires_at']}

    def move_home(self):
        raise RuntimeError('ROS2 mode is read-only.')

    def open_gripper(self):
        raise RuntimeError('ROS2 mode is read-only.')

    def close_gripper(self):
        raise RuntimeError('ROS2 mode is read-only.')

    def stop(self):
        raise RuntimeError('ROS2 mode is read-only.')

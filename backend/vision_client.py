"""Read-only vision transport (real v0.3, simulated v0.5) using the ROS2 Gateway credentials."""
import math
import time
from threading import Event, Lock, Thread
from urllib.parse import urlsplit, urlunsplit

import httpx
from websockets.sync.client import connect as ws_connect


SIMULATED_STATES = {'available', 'attached'}


def _finite_vector(value, size):
    return isinstance(value, list) and len(value) == size and all(
        not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(v) for v in value)


class VisionClient:
    def __init__(self, driver, stale_after_sec=3, source='real'):
        if source not in ('real', 'simulated'):
            raise ValueError('Unknown vision source')
        self.driver = driver
        self.source = source
        self.schema_version = '0.5' if source == 'simulated' else '0.3'
        parsed = urlsplit(driver.base_url)
        self.ws_url = urlunsplit(('wss' if parsed.scheme == 'https' else 'ws', parsed.netloc, '/ws/v1/vision',
                                  'source=simulated' if source == 'simulated' else '', ''))
        self.stale_after_sec = stale_after_sec
        self.lock = Lock()
        self.stop_event = Event()
        self.thread = None
        self.ws = None
        self.latest = None
        self.received = 0
        self.sequence = -1

    def accept(self, data):
        if not isinstance(data, dict) or data.get('schema_version') != self.schema_version or not isinstance(data.get('sequence'), int) or isinstance(data['sequence'], bool):
            raise ValueError('Invalid vision schema')
        if not isinstance(data.get('objects'), list) or not isinstance(data.get('stale'), bool) or not isinstance(data.get('calibration_valid'), bool):
            raise ValueError('Invalid vision snapshot')
        for obj in data['objects']:
            if not isinstance(obj, dict) or not isinstance(obj.get('object_id'), str):
                raise ValueError('Invalid vision object')
            for key in ('position_m', 'base_position_m'):
                p = obj.get(key)
                if p is not None and (not isinstance(p, list) or len(p) != 3 or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in p)):
                    raise ValueError('Invalid vision coordinates')
            if self.source == 'simulated':
                self._check_simulated(obj)
        with self.lock:
            if data['sequence'] <= self.sequence:
                return
            self.latest, self.sequence, self.received = data, data['sequence'], time.monotonic()

    @staticmethod
    def _check_simulated(obj):
        if (not _finite_vector(obj.get('dimensions_m'), 3) or any(v <= 0 for v in obj['dimensions_m'])
                or not _finite_vector(obj.get('orientation_xyzw'), 4)
                or obj.get('state') not in SIMULATED_STATES
                or isinstance(obj.get('revision'), bool) or not isinstance(obj.get('revision'), int)):
            raise ValueError('Invalid simulated vision object')

    def start(self):
        self.stop_event.clear()
        self.thread = Thread(target=self._receive, daemon=True, name='gateway-vision')
        self.thread.start()

    def _receive(self):
        while not self.stop_event.is_set():
            try:
                with ws_connect(self.ws_url, additional_headers=self.driver._headers(), open_timeout=3, close_timeout=1, proxy=None, legacy=True) as ws:
                    self.ws = ws
                    while not self.stop_event.is_set():
                        self.accept(__import__('json').loads(ws.recv()))
            except Exception:
                self.stop_event.wait(1)
            finally:
                self.ws = None

    def snapshot(self):
        with self.lock:
            data = dict(self.latest) if self.latest else None
            age = time.monotonic() - self.received
        if data is None:
            simulated = self.source == 'simulated'
            return {'schema_version': self.schema_version, 'source': 'simulated' if simulated else 'gateway/unavailable',
                    'sequence': 0, 'timestamp': 0, 'timestamp_clock': 'ros',
                    'frame_id': 'base_link' if simulated else '', 'stale': True, 'calibration_valid': False,
                    'calibration_id': None, 'objects': [], 'simulation': False, 'connected': False}
        data['stale'] = data['stale'] or age > self.stale_after_sec or not self.driver.get_status().connected
        data['connected'] = not data['stale']
        data['simulation'] = False
        return data

    def close(self):
        self.stop_event.set()
        if self.ws:
            self.ws.close()
        if self.thread:
            self.thread.join(timeout=2)

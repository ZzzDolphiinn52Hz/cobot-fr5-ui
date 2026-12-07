"""Vision snapshot service with an explicit offline Fake Gateway mode for M3."""
from __future__ import annotations

import copy
import os
import threading
import time


class VisionService:
    def __init__(self, *, fake: bool = True):
        self.fake = fake
        self._lock = threading.Lock()
        self._sequence = 0
        self._started = time.time()
        self._snapshot = self._make_snapshot()

    def _make_snapshot(self) -> dict:
        self._sequence += 1
        t = time.time()
        # Base-frame coordinates are deliberately supplied only for demo markers.
        objects = [
            {'object_id': 'red_01', 'class_name': 'red', 'position_m': [0.10, 0.02, 0.50],
             'position_semantics': 'visible_surface_sample', 'base_position_m': [0.28, 0.08, 0.04],
             'depth_valid': True, 'grasp_candidate_valid': False},
            {'object_id': 'blue_01', 'class_name': 'blue', 'position_m': [-0.08, 0.04, 0.46],
             'position_semantics': 'visible_surface_sample', 'base_position_m': None,
             'depth_valid': True, 'grasp_candidate_valid': False},
        ]
        return {'schema_version': '0.3', 'source': 'telekin/mock-vision', 'sequence': self._sequence,
                'timestamp': t, 'timestamp_clock': 'host', 'frame_id': 'camera_color_optical_frame',
                'stale': False, 'calibration_valid': False, 'calibration_id': None, 'objects': objects,
                'simulation': True}

    def snapshot(self) -> dict:
        with self._lock:
            if self.fake and time.time() - self._started > 0.2:
                self._snapshot = self._make_snapshot()
            return copy.deepcopy(self._snapshot)

    def mark_stale(self) -> None:
        with self._lock:
            self._snapshot['stale'] = True

    @property
    def connected(self) -> bool:
        return bool(self.fake)

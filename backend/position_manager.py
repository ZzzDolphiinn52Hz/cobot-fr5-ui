"""Validated, atomic local persistence for unverified taught snapshots."""
from __future__ import annotations

import math
import os
import tempfile
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path

import yaml

SCHEMA_VERSION = 1

class PositionStoreError(RuntimeError):
    pass

def _six(values, field, nullable=False):
    if values is None and nullable: return None
    if not isinstance(values, (list, tuple)) or len(values) != 6:
        raise ValueError(f'{field} must contain exactly six values')
    try: result = [float(value) for value in values]
    except (TypeError, ValueError) as exc: raise ValueError(f'{field} must be numeric') from exc
    if not all(math.isfinite(value) for value in result):
        raise ValueError(f'{field} must contain only finite values')
    return result

class PositionManager:
    def __init__(self, path):
        self.path = Path(path)

    def _empty(self): return {'schema_version': SCHEMA_VERSION, 'positions': []}

    def _load(self):
        if not self.path.exists(): return self._empty()
        try:
            raw = yaml.safe_load(self.path.read_text(encoding='utf-8'))
        except (OSError, yaml.YAMLError) as exc:
            raise PositionStoreError(f'Cannot read position store; file was left unchanged: {exc}') from exc
        if not isinstance(raw, dict) or raw.get('schema_version') != SCHEMA_VERSION or not isinstance(raw.get('positions'), list):
            raise PositionStoreError('Malformed or unsupported position store; file was left unchanged')
        positions = []
        names = set()
        try:
            for entry in raw['positions']:
                if not isinstance(entry, dict): raise ValueError('position entry must be a mapping')
                item = deepcopy(entry)
                if not isinstance(item.get('name'), str) or not item['name'].strip(): raise ValueError('invalid name')
                folded = item['name'].casefold()
                if folded in names: raise ValueError('duplicate position name')
                names.add(folded)
                if item.get('driver') not in ('mock', 'fairino'): raise ValueError('invalid driver')
                item['joints_deg'] = _six(item.get('joints_deg'), 'joints_deg')
                item['tcp_mm_deg'] = _six(item.get('tcp_mm_deg'), 'tcp_mm_deg', nullable=True)
                if item.get('validation_state') != 'unverified': raise ValueError('invalid validation state')
                positions.append(item)
        except (TypeError, ValueError) as exc:
            raise PositionStoreError(f'Malformed position store; file was left unchanged: {exc}') from exc
        return {'schema_version': SCHEMA_VERSION, 'positions': positions}

    def _write(self, data):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp_name = None
        try:
            with tempfile.NamedTemporaryFile('w', encoding='utf-8', newline='\n',
                                             dir=self.path.parent, prefix=self.path.name + '.',
                                             suffix='.tmp', delete=False) as handle:
                temp_name = handle.name
                yaml.safe_dump(data, handle, sort_keys=False, allow_unicode=True)
                handle.flush(); os.fsync(handle.fileno())
            os.replace(temp_name, self.path)
        except OSError as exc:
            if temp_name:
                try: Path(temp_name).unlink()
                except OSError: pass
            raise PositionStoreError(f'Could not save positions atomically: {exc}') from exc

    def list_positions(self, driver=None):
        items = self._load()['positions']
        if driver is not None: items = [item for item in items if item['driver'] == driver]
        return deepcopy(items)

    def save_snapshot(self, name, status, overwrite=False):
        name = str(name).strip()
        if not name or len(name) > 80 or any(ch in name for ch in '\\/:*?"<>|'):
            raise ValueError('Name must be 1-80 characters and contain no path-reserved characters')
        joints = _six(status.get('joints_deg'), 'joints_deg')
        tcp = _six(status.get('tcp_mm_deg'), 'tcp_mm_deg', nullable=True)
        data = self._load()
        matches = [i for i, item in enumerate(data['positions']) if item['name'].casefold() == name.casefold()]
        if matches and not overwrite: raise FileExistsError(f'A position named {name!r} already exists')
        entry = {
            'name': name, 'driver': status.get('driver'),
            'controller_identity': status.get('controller_ip'),
            'joints_deg': joints, 'tcp_mm_deg': tcp,
            'units': {'joints': 'degrees', 'tcp_position': 'millimetres', 'tcp_orientation': 'degrees'},
            'captured_at_utc': datetime.now(timezone.utc).isoformat(),
            'host_telemetry_received_at_utc': status.get('host_received_at_utc'),
            'tool_id': status.get('tool_id'), 'workobject_id': status.get('workobject_id'),
            'validation_state': 'unverified',
        }
        if entry['driver'] not in ('mock', 'fairino'): raise ValueError('Unsupported position provenance')
        if matches: data['positions'][matches[0]] = entry
        else: data['positions'].append(entry)
        self._write(data)
        return deepcopy(entry)

    def delete(self, name):
        data = self._load(); folded = str(name).strip().casefold()
        kept = [item for item in data['positions'] if item['name'].casefold() != folded]
        if len(kept) == len(data['positions']): raise KeyError(f'No position named {name!r}')
        data['positions'] = kept; self._write(data)

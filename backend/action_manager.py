"""Teach Action storage (atomic YAML) and sequential background ActionRunner."""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
import math
import os
from pathlib import Path
import tempfile
from threading import Event, RLock, Thread
import time
from typing import Any, Literal
import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from backend.motion_models import MotionRequestCreate

SCHEMA_VERSION = 1


class ActionStoreError(RuntimeError):
    """Raised when the Teach Action store is malformed or cannot be written."""


class ActionStep(BaseModel):
    """A single no-code step inside a Teach Action sequence."""

    model_config = ConfigDict(extra='forbid')

    id: str = Field(default='', max_length=64)
    type: Literal['move_j', 'gripper', 'wait']
    label: str = Field(default='', max_length=80)
    joints_deg: list[float] | None = None
    tcp_mm_deg: list[float] | None = None
    speed_pct: float = Field(default=20.0, gt=0.0, le=100.0)
    gripper_pos_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    gripper_force_pct: float = Field(default=50.0, ge=1.0, le=100.0)
    gripper_index: int = Field(default=2, ge=1, le=8)
    wait_sec: float | None = Field(default=None, ge=0.05, le=60.0)

    @field_validator('joints_deg')
    @classmethod
    def _val_joints(cls, v: list[float] | None) -> list[float] | None:
        if v is None:
            return None
        if len(v) != 6 or not all(math.isfinite(float(x)) for x in v):
            raise ValueError('move_j step requires exactly 6 finite joint degrees.')
        return [round(float(x), 3) for x in v]

    @model_validator(mode='after')
    def _val_step(self) -> 'ActionStep':
        if self.type == 'move_j' and self.joints_deg is None:
            raise ValueError('move_j step requires joints_deg.')
        if self.type == 'gripper' and self.gripper_pos_pct is None:
            raise ValueError('gripper step requires gripper_pos_pct (0..100).')
        if self.type == 'wait' and self.wait_sec is None:
            raise ValueError('wait step requires wait_sec.')
        return self


class TeachActionSaveRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    name: str = Field(min_length=1, max_length=80)
    steps: list[ActionStep] = Field(min_length=1, max_length=100)
    overwrite: bool = True


class TeachActionRunRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    name: str = Field(default='Untitled Action', max_length=80)
    steps: list[ActionStep] = Field(min_length=1, max_length=100)
    loop_count: int = Field(default=1, ge=0, le=1000)


class ActionManager:
    """Atomic YAML persistence for Teach Actions, provenance-tagged by driver."""

    def __init__(self, path: str | Path):
        self.path = Path(path)
        self._lock = RLock()

    def _load(self) -> dict[str, Any]:
        if not self.path.exists():
            return {'schema_version': SCHEMA_VERSION, 'actions': []}
        try:
            with open(self.path, encoding='utf-8') as f:
                raw = yaml.safe_load(f)
        except (OSError, yaml.YAMLError) as exc:
            raise ActionStoreError(f'Could not read action store: {exc}') from exc
        if not isinstance(raw, dict) or raw.get('schema_version') != SCHEMA_VERSION or not isinstance(raw.get('actions'), list):
            raise ActionStoreError('Malformed action store.')
        return raw

    def _write(self, data: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp_name = None
        try:
            with tempfile.NamedTemporaryFile(
                'w',
                encoding='utf-8',
                newline='\n',
                dir=self.path.parent,
                prefix=self.path.name + '.',
                suffix='.tmp',
                delete=False,
            ) as handle:
                temp_name = handle.name
                yaml.safe_dump(data, handle, sort_keys=False, allow_unicode=True)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_name, self.path)
        except OSError as exc:
            if temp_name:
                try:
                    Path(temp_name).unlink()
                except OSError:
                    pass
            raise ActionStoreError(f'Could not save actions atomically: {exc}') from exc

    def list_actions(self, driver: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            items = self._load()['actions']
            if driver is not None:
                items = [item for item in items if item.get('driver') == driver]
            return deepcopy(items)

    def save_action(
        self,
        name: str,
        steps: list[ActionStep],
        *,
        driver: str,
        overwrite: bool = True,
    ) -> dict[str, Any]:
        clean_name = name.strip()
        if not clean_name or len(clean_name) > 80 or any(ch in clean_name for ch in '\\/:*?"<>|'):
            raise ValueError('Action name must be 1-80 characters with no path-reserved characters.')
        if driver not in ('mock', 'fairino'):
            raise ValueError(f'Unsupported driver {driver!r}.')

        with self._lock:
            data = self._load()
            folded = clean_name.casefold()
            match_idx = None
            for idx, item in enumerate(data['actions']):
                if str(item.get('name', '')).casefold() == folded:
                    if item.get('driver') != driver:
                        raise PermissionError(
                            f'Cannot overwrite {item.get("driver")!r} action while running driver={driver!r}.'
                        )
                    match_idx = idx
                    break
            if match_idx is not None and not overwrite:
                raise FileExistsError(f'Action {clean_name!r} already exists.')

            now = datetime.now(timezone.utc).isoformat()
            created = data['actions'][match_idx]['created_at_utc'] if match_idx is not None else now
            entry = {
                'name': clean_name,
                'driver': driver,
                'steps': [s.model_dump() for s in steps],
                'created_at_utc': created,
                'updated_at_utc': now,
            }
            if match_idx is not None:
                data['actions'][match_idx] = entry
            else:
                data['actions'].append(entry)
            self._write(data)
            return deepcopy(entry)

    def delete_action(self, name: str, *, driver: str) -> dict[str, Any]:
        folded = name.strip().casefold()
        with self._lock:
            data = self._load()
            kept = []
            deleted = None
            for item in data['actions']:
                if str(item.get('name', '')).casefold() == folded:
                    if item.get('driver') != driver:
                        raise PermissionError(
                            f'Cannot delete {item.get("driver")!r} action while running driver={driver!r}.'
                        )
                    deleted = item['name']
                else:
                    kept.append(item)
            if deleted is None:
                raise KeyError(f'Action {name!r} not found.')
            data['actions'] = kept
            self._write(data)
            return {'deleted': deleted}


class ActionRunner:
    """Executes a Teach Action step-by-step on RobotService with immediate OOB stop."""

    def __init__(self, service: Any, telemetry_service: Any):
        self._service = service
        self._telemetry = telemetry_service
        self._lock = RLock()
        self._stop_event = Event()
        self._stopping = False
        self._thread: Thread | None = None
        self._drag_teach = False
        self._hand_guide_lease: str | None = None
        self._state: dict[str, Any] = {
            'running': False,
            'state': 'idle',
            'action_name': None,
            'current_step_index': None,
            'total_steps': 0,
            'current_loop': 0,
            'loop_count': 1,
            'drag_teach': False,
            'message': '',
        }

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            snap = dict(self._state)
            snap['drag_teach'] = self._drag_teach
            return snap

    def set_drag_teach(self, enabled: bool) -> dict[str, Any]:
        with self._lock:
            if self._state['running'] and enabled:
                raise RuntimeError('Cannot enable Hand-Guide while an action sequence is running.')
        lease_token = None
        lease_epoch = self._service.connection_epoch
        if enabled:
            lease_token, lease_epoch = self._service.acquire_execution_lease('hand_guide')
        else:
            ownership = self._service.motion_manager.execution_ownership()
            if self._hand_guide_lease and ownership['active']:
                self._service.assert_execution_lease(self._hand_guide_lease, lease_epoch)
            else:
                lease_token, lease_epoch = self._service.acquire_execution_lease('hand_guide_disable')
        try:
            rc = self._telemetry.run_serialized(self._service.driver.set_drag_teach, bool(enabled))
        except Exception:
            if lease_token:
                self._service.release_execution_lease(lease_token, lease_epoch)
            raise
        if int(rc) != 0:
            if lease_token:
                self._service.release_execution_lease(lease_token, lease_epoch)
            raise RuntimeError(f'DragTeachSwitch returned error code {rc}.')
        with self._lock:
            self._drag_teach = bool(enabled)
            if enabled:
                self._hand_guide_lease = lease_token
            else:
                if self._hand_guide_lease or lease_token:
                    self._service.release_execution_lease(lease_token or self._hand_guide_lease, lease_epoch)
                self._hand_guide_lease = None
            return self.get_status()

    def start(self, name: str, steps: list[ActionStep], loop_count: int = 1) -> dict[str, Any]:
        with self._lock:
            if self._state['running'] or self._stopping:
                raise RuntimeError('Another Teach Action is already running.')
            if self._drag_teach:
                raise RuntimeError('Disable Hand-Guide before starting a Teach Action.')
            lease_token, epoch = self._service.acquire_execution_lease('teach_action')
            self._stop_event.clear()
            self._state = {
                'running': True,
                'state': 'running',
                'action_name': name,
                'current_step_index': 0,
                'total_steps': len(steps),
                'current_loop': 1,
                'loop_count': int(loop_count),
                'drag_teach': self._drag_teach,
                'message': f'Running "{name}"...',
            }
            self._thread = Thread(
                target=self._run_loop,
                args=(name, list(steps), int(loop_count), epoch, lease_token),
                daemon=True,
                name='fr5-action-runner',
            )
            self._thread.start()
            return self.get_status()

    def stop(self) -> dict[str, Any]:
        with self._lock:
            self._stopping = True
            self._stop_event.set()
        command = None
        try:
            command = self._service.stop_motion_oob()
            lifecycle = command['lifecycle_state'] if command else None
            outcome = {
                'stopped': 'confirmed',
                'cancelled': 'cancelled_pending',
                'execution_unknown': 'unknown',
            }.get(lifecycle, 'requested')
            if self._service.motion_manager.execution_ownership()['outcome_unknown']:
                outcome = 'unknown'
        except Exception:
            outcome = 'unknown'
        finally:
            with self._lock:
                self._stopping = False
        return {
            **self.get_status(),
            'stop_outcome': outcome,
            'stop_command': command,
        }

    def _sleep_interruptible(self, seconds: float, epoch: int | None = None) -> bool:
        deadline = time.monotonic() + max(0.0, float(seconds))
        while time.monotonic() < deadline:
            if self._stop_event.is_set() or (epoch is not None and self._service.connection_epoch != epoch):
                return False
            time.sleep(min(0.05, max(0.0, deadline - time.monotonic())))
        return not self._stop_event.is_set() and (epoch is None or self._service.connection_epoch == epoch)

    def _run_loop(self, name: str, steps: list[ActionStep], loop_count: int, epoch: int, lease_token: str) -> None:
        def dispatch_allowed():
            return not self._stop_event.is_set() and self._service.connection_epoch == epoch

        def dispatch_step(req):
            if not dispatch_allowed():
                return None
            command = self._service.request_motion(req, lease_token=lease_token, epoch=epoch)
            command_id = command['command_id']
            try:
                return self._service.approve_motion(command_id, dispatch_allowed, lease_token=lease_token, epoch=epoch)
            except RuntimeError:
                try:
                    self._service.cancel_motion(command_id, 'Sequence dispatch did not proceed.')
                except RuntimeError:
                    pass  # A concurrent software stop may already have cancelled it.
                raise

        try:
            # Ensure Hand-Guide (DragTeach) is turned OFF before automated execution
            if self._drag_teach and dispatch_allowed():
                rc = self._telemetry.run_serialized(self._service.driver.set_drag_teach, False)
                if int(rc) != 0:
                    raise RuntimeError('Could not disable Hand-Guide before running the sequence.')
                with self._lock:
                    self._drag_teach = False

            loop_num = 0
            while not self._stop_event.is_set():
                loop_num += 1
                if loop_count > 0 and loop_num > loop_count:
                    break
                with self._lock:
                    self._state['current_loop'] = loop_num

                for idx, step in enumerate(steps):
                    if self._stop_event.is_set():
                        break
                    if self._service.connection_epoch != epoch:
                        raise RuntimeError('Robot connection changed during the sequence.')
                    with self._lock:
                        self._state['current_step_index'] = idx
                        self._state['message'] = f'Step {idx + 1}/{len(steps)}: {step.label or step.type}'

                    if step.type == 'wait':
                        if not self._sleep_interruptible(float(step.wait_sec or 0.5), epoch):
                            if self._service.connection_epoch != epoch:
                                raise RuntimeError('Robot connection changed during the sequence.')
                            break
                        continue

                    if step.type == 'gripper':
                        req = MotionRequestCreate(
                            command_type='set_gripper',
                            command_source='teach_point',
                            requested_speed_pct=50.0,
                            target={
                                'gripper_index': step.gripper_index,
                                'gripper_pos_pct': step.gripper_pos_pct,
                                'gripper_force_pct': step.gripper_force_pct,
                            },
                        )
                    else:
                        req = MotionRequestCreate(
                            command_type='move_j',
                            command_source='teach_point',
                            requested_speed_pct=step.speed_pct,
                            target={
                                'joints_deg': step.joints_deg,
                                'source_position_name': step.label or f'Step {idx + 1}',
                            },
                        )
                    try:
                        res = self._telemetry.run_serialized(dispatch_step, req)
                    except RuntimeError:
                        if self._stop_event.is_set():
                            break
                        raise
                    if self._stop_event.is_set():
                        break
                    if res is None:
                        raise RuntimeError('Robot connection changed before dispatch.')
                    cmd_id = res['command_id']
                    step_started = time.monotonic()
                    while res['lifecycle_state'] in ('pending', 'approved', 'executing', 'stop_requested'):
                        if (
                            step.type == 'gripper'
                            and res['lifecycle_state'] == 'executing'
                            and res.get('sdk_return_code') == 0
                            and (time.monotonic() - step_started) >= 1.5
                        ):
                            res = self._telemetry.run_serialized(self._service.settle_unverified_gripper, cmd_id)
                            break
                        if not self._sleep_interruptible(0.1, epoch):
                            break
                        res = self._telemetry.run_serialized(self._service.get_motion_command, cmd_id)
                    if self._service.connection_epoch != epoch and not self._stop_event.is_set():
                        raise RuntimeError('Robot connection changed during the sequence.')
                    if self._stop_event.is_set():
                        break
                    if res['lifecycle_state'] != 'completed':
                        raise RuntimeError(res.get('error_message') or f'{step.type} step {idx + 1} ended in {res["lifecycle_state"]}.')

            if self._service.connection_epoch != epoch and not self._stop_event.is_set():
                raise RuntimeError('Robot connection changed during the sequence.')
            with self._lock:
                self._state['running'] = False
                if self._stop_event.is_set():
                    self._state['state'] = 'stopped'
                    self._state['message'] = f'Sequence "{name}" cancelled. Check motion feedback for hardware status.'
                else:
                    self._state['state'] = 'completed'
                    self._state['current_step_index'] = None
                    self._state['message'] = f'Completed "{name}".'
        except Exception as exc:
            with self._lock:
                self._state['running'] = False
                self._state['state'] = 'failed'
                self._state['message'] = str(exc)
        finally:
            self._service.release_execution_lease(lease_token, epoch)

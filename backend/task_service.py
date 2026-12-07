"""Operator-approved fake Gateway task execution coordinated with MotionManager."""
from datetime import datetime, timezone
import math
from threading import RLock
import uuid

from backend.motion_manager import MotionConflictError
from backend.task_gateway_client import TaskGatewayClient

# Gateway plans have either the legacy 8 stages or 9 with a leading Home stage (its trajectory may be empty).
# Stages are matched by name, never by position.
STAGES = ['Home', 'Pre-grasp', 'Approach', 'Grasp', 'Lift', 'Transfer', 'Place', 'Release', 'Retreat']
REQUIRED_STAGES = STAGES[1:]


def stage_key(name):
    return str(name).lower().replace('-', '_').replace(' ', '_')


STAGE_BY_KEY = {stage_key(name): name for name in STAGES}


def display_stage(name):
    """Canonical display name for a Gateway stage name; unknown names are returned unchanged."""
    return STAGE_BY_KEY.get(stage_key(name), name) if isinstance(name, str) else name
ACTIVE = {'accepted', 'executing', 'cancel_requested'}
TERMINAL = {'succeeded', 'failed', 'cancelled'}


class TaskService:
    def __init__(self, service, ros2_motion):
        self.service, self.motion = service, ros2_motion
        self.gateway = TaskGatewayClient(service.driver)
        self.lock = RLock()
        self.plans = {}
        self.execution = None
        self.lease = None
        self.context = None
        self.inflight = False

    def plan(self, object_id, pick, place):
        context = self.motion.context()
        # Simulated objects (pick is None) are resolved by the Gateway from its registry; never send a pick XYZ.
        body = {'object_id': object_id, 'place_position_m': place}
        if pick is not None:
            body['pick_position_m'] = pick
        data = self.gateway.plan(body)
        try:
            expiry = datetime.fromisoformat(data['expires_at'].replace('Z', '+00:00'))
            if expiry.utcoffset() is None or expiry <= datetime.now(timezone.utc):
                raise ValueError()
            if data['status'] != 'planned' or data['session_id'] != context[1] or not isinstance(data['task_plan_id'], str) or not data['task_plan_id'] or len(data['task_plan_id']) > 128:
                raise ValueError()
            stages = data['stages']
            if not isinstance(stages, list):
                raise ValueError()
            names = []
            for stage in stages:
                if not isinstance(stage, dict) or stage_key(stage.get('name', '')) not in STAGE_BY_KEY:
                    raise ValueError()
                stage['name'] = STAGE_BY_KEY[stage_key(stage['name'])]
                names.append(stage['name'])
            # Every required stage exactly once, Home optional, all in canonical order.
            if len(set(names)) != len(names) or not set(REQUIRED_STAGES) <= set(names) \
                    or [STAGES.index(n) for n in names] != sorted(STAGES.index(n) for n in names):
                raise ValueError()
            for stage in stages:
                trajectory = stage['trajectory']
                if not isinstance(trajectory, list) or (stage['name'] in ('Grasp', 'Release') and trajectory):
                    raise ValueError()
                previous = -1.0
                for point in trajectory:
                    t, positions = point['time_from_start_sec'], point['positions_rad']
                    if isinstance(t, bool) or not isinstance(t, (int, float)) or not math.isfinite(t) or t < 0 or t <= previous or not isinstance(positions, list) or len(positions) != 6 or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in positions):
                        raise ValueError()
                    previous = t
                    point['positions_deg'] = [math.degrees(v) for v in positions]
            if not any(stage['trajectory'] for stage in stages):
                raise ValueError()
        except (KeyError, TypeError, ValueError, OverflowError):
            raise MotionConflictError('Invalid task plan returned by Gateway.') from None
        with self.lock:
            if self.motion.context() != context:
                raise MotionConflictError('Gateway session changed during planning.')
            self.plans[data['task_plan_id']] = (data, context)
        return data

    def execute(self, plan_id):
        with self.lock:
            item = self.plans.pop(plan_id, None)
            if not item:
                raise MotionConflictError('Task plan is missing or already used.')
            plan, context = item
            if context != self.motion.context() or datetime.fromisoformat(plan['expires_at'].replace('Z', '+00:00')) <= datetime.now(timezone.utc):
                raise MotionConflictError('Task plan expired or connection changed.')
            if self.execution and self.execution['status'] not in TERMINAL:
                raise MotionConflictError('Task execution is active or unknown.')
            self.lease = self.service.acquire_execution_lease('ros2_task')
            self.context = context
            self.execution = {'execution_id': None, 'status': 'unknown', 'current_stage': None, 'completed_stages': [], 'error': None}
            self.inflight = True
        try:
            result = self.gateway.execute({'task_plan_id': plan_id, 'request_id': str(uuid.uuid4())})
            if not isinstance(result.get('execution_id'), str) or not result['execution_id'] or len(result['execution_id']) > 128 or result.get('status') not in ACTIVE | TERMINAL | {'unknown'}:
                raise ValueError()
            with self.lock:
                self.execution.update(execution_id=result['execution_id'], status=result['status'])
                if self.motion.context() != context:
                    self.execution['status'] = 'unknown'
                self.inflight = False
                self._settle()
                return dict(self.execution)
        except Exception:
            with self.lock:
                self.inflight = False
                self.execution['status'] = 'unknown'
                self._settle()
            raise MotionConflictError('Task execution outcome unknown; no retry attempted.') from None

    def _settle(self):
        if self.execution['status'] == 'unknown':
            self.service.motion_manager.mark_execution_unknown()
        elif self.execution['status'] in TERMINAL and self.lease:
            self.service.release_execution_lease(*self.lease)
            self.lease = None

    def status(self):
        with self.lock:
            current = dict(self.execution) if self.execution else None
            if self.inflight or not current or current['status'] not in ACTIVE:
                return current
        try:
            if self.motion.context() != self.context:
                raise ValueError()
            result = self.gateway.status(current['execution_id'])
            if result.get('execution_id') != current['execution_id'] or result.get('status') not in ACTIVE | TERMINAL | {'unknown'} or not isinstance(result.get('completed_stages'), list):
                raise ValueError()
            with self.lock:
                if self.execution['status'] != current['status']:
                    return dict(self.execution)
                if self.motion.context() != self.context:
                    raise ValueError()
                self.execution.update(status=result['status'], current_stage=display_stage(result.get('current_stage')), completed_stages=[display_stage(n) for n in result['completed_stages']], error=result.get('error'))
                self._settle()
                return dict(self.execution)
        except Exception:
            with self.lock:
                self.execution['status'] = 'unknown'
                self._settle()
                return dict(self.execution)

    def cancel(self):
        with self.lock:
            current = dict(self.execution) if self.execution else None
            if self.inflight or not current or current['status'] not in ACTIVE:
                raise MotionConflictError('No cancellable task execution.')
        try:
            if self.motion.context() != self.context:
                raise ValueError()
            result = self.gateway.cancel(current['execution_id'])
            if result.get('execution_id') != current['execution_id'] or result.get('status') not in {'cancel_requested', 'cancelled', 'unknown'}:
                raise ValueError()
            with self.lock:
                if self.motion.context() != self.context:
                    raise ValueError()
                if self.execution['status'] not in TERMINAL:
                    self.execution['status'] = result['status']
                self._settle()
                return dict(self.execution)
        except Exception:
            with self.lock:
                self.execution['status'] = 'unknown'
                self._settle()
            raise MotionConflictError('Task cancellation outcome unknown.') from None

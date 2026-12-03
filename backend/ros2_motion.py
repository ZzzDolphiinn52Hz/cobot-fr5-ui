"""Gateway fake-motion coordinator: plan snapshot, execution lease and cancellation."""
from datetime import datetime, timezone
from threading import RLock
import time
import uuid
from urllib.parse import quote

import httpx

from backend.motion_manager import MotionConflictError


class ROS2MotionCoordinator:
    STATES = {'accepted', 'executing', 'succeeded', 'failed', 'cancel_requested', 'cancelled', 'unknown'}

    def __init__(self, service):
        self.service = service
        self.lock = RLock()
        self.plans = {}
        self.execution = None
        self.lease = None
        self.dispatching = False
        self.execution_context = None

    def context(self):
        driver = self.service.driver
        if not hasattr(driver, 'plan_joint_motion'):
            raise MotionConflictError('ROS 2 mode is required.')
        with driver._lock:
            latest = driver._latest
            if (not driver._connected or not driver._planning_available or latest is None
                    or latest[0].get('hardware_mode') != 'fake' or latest[0]['stale']
                    or not latest[0]['connected'] or time.monotonic() - driver._received > driver.stale_after_sec):
                raise MotionConflictError('Fresh fake Gateway telemetry and motion capability are required.')
            session = driver._session
        return (self.service.connection_epoch, session,
                self.service.motion_manager.execution_ownership()['generation'])

    def request(self, method, path, body=None):
        driver = self.service.driver
        try:
            with httpx.Client(base_url=driver.base_url, headers=driver._headers(),
                              timeout=5.0, trust_env=False) as client:
                response = client.request(method, path, json=body)
                response.raise_for_status()
                result = response.json()
            if not isinstance(result, dict):
                raise ValueError('Malformed response')
            return result
        except Exception as exc:
            raise MotionConflictError(f'Gateway request failed ({type(exc).__name__}).') from None

    def plan(self, joints_deg, velocity):
        context = self.context()
        plan = self.service.driver.plan_joint_motion(joints_deg, velocity)
        with self.lock:
            if context != self.context():
                raise MotionConflictError('Gateway session changed during planning.')
            if len(self.plans) >= 64:
                self.plans.clear()
            self.plans[plan['plan_id']] = (plan, context)
        return plan

    def execute(self, plan_id):
        with self.lock:
            item = self.plans.pop(plan_id, None)
            if item is None:
                raise MotionConflictError('Plan is missing, expired or already used.')
            plan, context = item
            if context != self.context() or datetime.fromisoformat(plan['expires_at'].replace('Z', '+00:00')) <= datetime.now(timezone.utc):
                raise MotionConflictError('Plan expired or connection changed.')
            if self.execution and self.execution['status'] in ('accepted', 'executing', 'cancel_requested', 'unknown'):
                raise MotionConflictError('An execution is active or unknown.')
            self.lease = self.service.acquire_execution_lease('ros2_execution')
            self.execution = {'plan_id': plan_id, 'execution_id': None, 'status': 'unknown', 'error': None}
            self.dispatching = True
            self.execution_context = context
        try:
            result = self.request('POST', '/api/v1/executions',
                                  {'plan_id': plan_id, 'request_id': str(uuid.uuid4())})
            execution_id = result['execution_id']
            if not isinstance(execution_id, str) or not execution_id or len(execution_id) > 128:
                raise ValueError('Invalid execution id')
            state = result['status']
            if state not in self.STATES:
                raise ValueError('Invalid execution state')
            with self.lock:
                self.execution.update(execution_id=execution_id, status=state)
                if context != self.context():
                    self.execution['status'] = 'unknown'
                self.dispatching = False
                self._settle()
                return dict(self.execution)
        except Exception:
            with self.lock:
                self.dispatching = False
                self.execution['status'] = 'unknown'
                self._settle()
            raise MotionConflictError('Execution outcome unknown; no retry was attempted.') from None

    def _settle(self):
        if self.execution['status'] == 'unknown':
            self.service.motion_manager.mark_execution_unknown()
        elif self.execution['status'] in ('succeeded', 'failed', 'cancelled') and self.lease:
            self.service.release_execution_lease(*self.lease)
            self.lease = None

    def status(self):
        with self.lock:
            current = dict(self.execution) if self.execution else None
            if self.dispatching:
                return current
        if not current or not current['execution_id'] or current['status'] in ('succeeded', 'failed', 'cancelled', 'unknown'):
            return current
        try:
            if self.context() != self.execution_context:
                raise MotionConflictError('Gateway session changed.')
            result = self.request('GET', '/api/v1/executions/' + quote(current['execution_id'], safe=''))
            if (result.get('execution_id') != current['execution_id']
                    or result.get('plan_id') != current['plan_id'] or result.get('status') not in self.STATES):
                raise ValueError('Invalid execution status')
            with self.lock:
                if self.execution['status'] != current['status']:
                    return dict(self.execution)
                if self.context() != self.execution_context:
                    self.execution['status'] = 'unknown'
                else:
                    self.execution.update(status=result['status'], error=result.get('error'))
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
            if self.dispatching or not current or not current['execution_id'] or current['status'] not in ('accepted', 'executing', 'cancel_requested'):
                raise MotionConflictError('No cancellable execution.')
        try:
            if self.context() != self.execution_context:
                raise MotionConflictError('Gateway session changed.')
            result = self.request('POST', '/api/v1/executions/' + quote(current['execution_id'], safe='') + '/cancel')
            if result.get('execution_id') != current['execution_id'] or result.get('status') not in ('cancel_requested', 'cancelled', 'unknown'):
                raise ValueError('Invalid cancellation response')
            with self.lock:
                self.execution['status'] = result['status'] if self.context() == self.execution_context else 'unknown'
                self._settle()
                return dict(self.execution)
        except Exception:
            with self.lock:
                self.execution['status'] = 'unknown'
                self._settle()
            raise MotionConflictError('Cancellation outcome unknown.') from None

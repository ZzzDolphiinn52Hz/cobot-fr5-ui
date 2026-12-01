"""In-memory, bounded queue of single-use AI and MCP plans."""
from dataclasses import dataclass
import logging
from threading import RLock
from time import monotonic
from typing import Literal
from uuid import uuid4

from backend.action_manager import TeachActionRunRequest

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class PendingPlan:
    plan_id: str
    payload: str
    source: Literal['ai', 'mcp']
    summary: str
    context: tuple
    deadline: float

    def public(self) -> dict:
        return {
            **TeachActionRunRequest.model_validate_json(self.payload).model_dump(),
            'plan_id': self.plan_id,
            'source': self.source,
            'summary': self.summary,
            'expires_in_sec': max(0, int(self.deadline - monotonic() + 0.999)),
        }


class PlanApprovalQueue:
    def __init__(self, ttl_sec: float):
        self._ttl = ttl_sec
        self._lock = RLock()
        self._pending: dict[str, PendingPlan] = {}

    def _prune(self) -> None:
        now = monotonic()
        self._pending = {key: plan for key, plan in self._pending.items() if plan.deadline > now}

    def propose(self, request: TeachActionRunRequest, source: Literal['ai', 'mcp'], summary: str, context: tuple) -> dict:
        plan = PendingPlan(uuid4().hex, request.model_dump_json(), source, summary, context, monotonic() + self._ttl)
        with self._lock:
            self._prune()
            if len(self._pending) >= 64:
                raise RuntimeError('Too many pending plans. Wait for existing plans to expire.')
            self._pending[plan.plan_id] = plan
        log.info('Plan proposed id=%s source=%s', plan.plan_id, source)
        return plan.public()

    def list_mcp(self, context: tuple) -> list[dict]:
        with self._lock:
            self._prune()
            return [p.public() for p in self._pending.values() if p.source == 'mcp' and p.context == context]

    def invalidate(self) -> None:
        with self._lock:
            self._pending.clear()

    def approve_and_start(self, plan_id: str, context: tuple, start) -> dict:
        with self._lock:
            self._prune()
            plan = self._pending.pop(plan_id, None)
            if plan is None or plan.context != context:
                raise RuntimeError('Plan expired, was already used, or belongs to a previous robot session.')
            request = TeachActionRunRequest.model_validate_json(plan.payload)
            log.info('Operator approved plan id=%s source=%s', plan_id, plan.source)
            return start(request)

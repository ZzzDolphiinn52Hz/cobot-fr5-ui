"""Dependency injection, RequestContext, and authorization extension points."""
from __future__ import annotations

from dataclasses import dataclass
import hmac
import os
import time
from typing import Any

from fastapi import HTTPException, Request, status

from backend.local_bridge import LocalBridge
from backend.plan_approval import PlanApprovalQueue
from backend.robot_service import RobotService
from backend.state_cache import RobotStateCache
from backend.telemetry_service import HeadlessTelemetryService
from frontend.fr5_kinematics import FR5Model


LOCALHOST_CLIENTS = {'127.0.0.1', '::1', 'localhost', 'testclient'}


@dataclass(frozen=True)
class RequestContext:
    """Per-request metadata prepared for Phase 2.6 multi-user auth/audit expansion."""
    request_id: str
    client_host: str
    is_localhost: bool
    user_id: str | None = None
    role: str = 'local_unauthenticated'


class CommandAuthorizer:
    """Centralized authorization hook for Phase 2.6 RBAC & ownership."""

    def authorize_connection_control(self, ctx: RequestContext) -> None:
        if not ctx.is_localhost:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail='Connection management is restricted to localhost in Phase 2.4.',
            )

    def authorize_mock_position_mutation(
        self, ctx: RequestContext, driver_name: str, *, read_only: bool = True
    ) -> None:
        if not ctx.is_localhost:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail='Position mutations are restricted to localhost.',
            )
        if driver_name == 'mock':
            return
        if driver_name == 'fairino' and not read_only:
            return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail='Web position write/delete requires Mock Mode or read_only=false on Fairino; real Teach Point data is protected.',
        )

    def authorize_stationary_probe(self, ctx: RequestContext) -> None:
        if not ctx.is_localhost:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail='Stationary hardware verification is restricted to localhost.',
            )

    def authorize_motion_control(self, ctx: RequestContext, driver_name: str, physical_unlocked: bool = False) -> None:
        if not ctx.is_localhost:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail='Motion endpoints are restricted to localhost.',
            )
        if driver_name == 'mock':
            return
        if driver_name == 'fairino' and physical_unlocked:
            return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail='Physical motion control is locked (`read_only: true` or `motion.physical_movej_enabled: false`).',
        )


class AppContainer:
    """Single shared backend container owned by FastAPI lifespan."""

    def __init__(
        self,
        *,
        config: dict[str, Any],
        service: RobotService,
        state_cache: RobotStateCache,
        telemetry_service: HeadlessTelemetryService,
        ws_manager: Any,
        fr5_model: FR5Model | None = None,
        local_bridge: LocalBridge | None = None,
        action_manager: Any = None,
        action_runner: Any = None,
        ai_assistant: Any = None,
    ):
        self.config = config
        self.service = service
        self.state_cache = state_cache
        self.telemetry_service = telemetry_service
        self.ws_manager = ws_manager
        self.fr5_model = fr5_model
        self.local_bridge = local_bridge
        self.action_manager = action_manager
        self.action_runner = action_runner
        self.ai_assistant = ai_assistant
        self.authorizer = CommandAuthorizer()
        self.plan_approvals = PlanApprovalQueue(service.ttl)
        self._operator_token = os.environ.get('FR5_OPERATOR_APPROVAL_TOKEN', '')
        self._stop_generation = 0
        self.started_monotonic = time.monotonic()

    def authorize_operator(self, token: str) -> None:
        if not self._operator_token and self.config['driver'] == 'mock':
            return
        if len(self._operator_token) < 24:
            raise HTTPException(status_code=403, detail='Physical sequence approval requires a configured operator credential.')
        if not hmac.compare_digest(token.encode('utf-8'), self._operator_token.encode('utf-8')):
            raise HTTPException(status_code=403, detail='Invalid operator approval credential.')

    def plan_context(self) -> tuple:
        return (
            self.config['driver'],
            self.service.motion_manager.robot_id,
            self.service.connection_epoch,
            self._stop_generation,
        )

    def stop_control(self) -> dict:
        self._stop_generation += 1
        self.plan_approvals.invalidate()
        return self.action_runner.stop()


def get_container(request: Request) -> AppContainer:
    container = getattr(request.app.state, 'container', None)
    if container is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail='Backend services are not initialized.',
        )
    return container


def get_request_context(request: Request) -> RequestContext:
    req_id = getattr(request.state, 'request_id', 'unknown')
    client_host = request.client.host if request.client else 'unknown'
    return RequestContext(
        request_id=req_id,
        client_host=client_host,
        is_localhost=client_host in LOCALHOST_CLIENTS,
    )

"""Phase 4 AI / MCP REST routes (Provider config, Chat with MCP tools, Operator-Approved Plan Execution)."""
from __future__ import annotations

import asyncio
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from backend.action_manager import TeachActionRunRequest
from backend.ai_assistant import AIChatRequest, AIConfigUpdate
from backend.config import is_physical_movej_unlocked, is_physical_service_controls_unlocked
from web_api.dependencies import AppContainer, RequestContext, get_container, get_request_context

router = APIRouter(prefix='/ai', tags=['ai'])


class PlanApprovalRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    plan_id: str = Field(pattern=r'^[a-f0-9]{32}$')


@router.get('/config')
async def get_ai_config(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    return {'request_id': ctx.request_id, 'config': container.ai_assistant.get_public_config()}


@router.post('/config')
async def update_ai_config(
    body: AIConfigUpdate,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    container.authorizer.authorize_connection_control(ctx)
    updated = await asyncio.to_thread(container.ai_assistant.update_config, body)
    return {'request_id': ctx.request_id, 'config': updated}


@router.post('/chat')
async def ai_chat(
    body: AIChatRequest,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    container.authorizer.authorize_connection_control(ctx)
    try:
        context = container.plan_context()
        result = await asyncio.to_thread(container.ai_assistant.chat, body, container)
        plan = result['proposed_plan']
        if plan is not None:
            sequence = TeachActionRunRequest.model_validate({key: plan[key] for key in ('name', 'steps', 'loop_count')})
            result['proposed_plan'] = container.plan_approvals.propose(sequence, 'ai', plan['summary'], context)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail='AI proposal contains invalid steps.') from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, **result}


@router.get('/plans')
async def list_mcp_plans(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    container.authorizer.authorize_connection_control(ctx)
    return {'request_id': ctx.request_id, 'plans': container.plan_approvals.list_mcp(container.plan_context())}


@router.post('/execute-plan')
async def execute_ai_plan(
    body: PlanApprovalRequest,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
    operator_token: str = Header(default='', alias='X-Operator-Approval'),
):
    unlocked = is_physical_movej_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    container.authorize_operator(operator_token)

    def start(sequence):
        if container.config['driver'] == 'fairino' and not is_physical_service_controls_unlocked(container.config):
            if any(step.type == 'gripper' for step in sequence.steps):
                raise RuntimeError('Physical gripper controls are locked.')
        return container.action_runner.start(sequence.name, sequence.steps, sequence.loop_count)

    def approve():
        snap = container.service.get_status()
        if not snap['connected'] or snap['stale'] or snap['driver'] != container.config['driver']:
            raise RuntimeError('A fresh robot connection is required. Create a new proposal after reconnecting.')
        return container.plan_approvals.approve_and_start(body.plan_id, container.plan_context(), start)

    try:
        st = await asyncio.to_thread(container.telemetry_service.run_serialized, approve)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, 'runner': st}

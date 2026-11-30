"""Phase 4 AI / MCP REST routes (Provider config, Chat with MCP tools, Operator-Approved Plan Execution)."""
from __future__ import annotations

import asyncio
from fastapi import APIRouter, Depends, HTTPException, status

from backend.action_manager import TeachActionRunRequest
from backend.ai_assistant import AIChatRequest, AIConfigUpdate
from backend.config import is_physical_movej_unlocked
from web_api.dependencies import AppContainer, RequestContext, get_container, get_request_context

router = APIRouter(prefix='/ai', tags=['ai'])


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
        result = await asyncio.to_thread(container.ai_assistant.chat, body, container)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, **result}


@router.post('/execute-plan')
async def execute_ai_plan(
    body: TeachActionRunRequest,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    unlocked = is_physical_movej_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    try:
        st = await asyncio.to_thread(container.action_runner.start, body.name, body.steps, body.loop_count)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, 'runner': st}

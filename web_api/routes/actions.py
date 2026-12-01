"""Teach Action REST routes (CRUD + Hand-Guide DragTeach + Sequential Runner)."""
from __future__ import annotations

import asyncio
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from backend.action_manager import ActionStoreError, TeachActionRunRequest, TeachActionSaveRequest
from backend.config import (
    is_physical_jog_unlocked,
    is_physical_movej_unlocked,
    is_physical_movel_unlocked,
    is_physical_service_controls_unlocked,
)
from web_api.dependencies import AppContainer, RequestContext, get_container, get_request_context

router = APIRouter(prefix='/actions', tags=['actions'])


class DragTeachRequest(BaseModel):
    enabled: bool


class TeachActionProposalRequest(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=80)
    loop_count: int = Field(default=1, strict=True, ge=0, le=1000)


@router.get('')
async def list_actions(
    driver: str | None = Query(default=None, pattern='^(mock|fairino)$'),
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    try:
        items = await asyncio.to_thread(container.action_manager.list_actions, driver)
    except ActionStoreError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, 'count': len(items), 'actions': items}


@router.post('', status_code=status.HTTP_201_CREATED)
async def save_action(
    body: TeachActionSaveRequest,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    driver_name = container.config['driver']
    read_only = bool(container.config.get('read_only', True))
    container.authorizer.authorize_mock_position_mutation(ctx, driver_name, read_only=read_only)
    try:
        saved = await asyncio.to_thread(
            container.action_manager.save_action,
            body.name,
            body.steps,
            driver=driver_name,
            overwrite=body.overwrite,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except FileExistsError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except ActionStoreError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, 'action': saved}


@router.delete('/{name}')
async def delete_action(
    name: str,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    driver_name = container.config['driver']
    read_only = bool(container.config.get('read_only', True))
    container.authorizer.authorize_mock_position_mutation(ctx, driver_name, read_only=read_only)
    try:
        res = await asyncio.to_thread(container.action_manager.delete_action, name, driver=driver_name)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ActionStoreError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, 'deleted': res['deleted']}


@router.post('/drag-teach')
async def toggle_drag_teach(
    body: DragTeachRequest,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    unlocked = is_physical_service_controls_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    try:
        st = await asyncio.to_thread(container.action_runner.set_drag_teach, body.enabled)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, 'runner': st}


@router.get('/runner/status')
async def get_runner_status(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    return {'request_id': ctx.request_id, 'runner': container.action_runner.get_status()}


@router.post('/runner/run')
async def run_action(
    body: TeachActionRunRequest,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
    operator_token: str = Header(default='', alias='X-Operator-Approval'),
):
    unlocked = is_physical_movej_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    container.authorize_operator(operator_token)
    try:
        st = await asyncio.to_thread(container.action_runner.start, body.name, body.steps, body.loop_count)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, 'runner': st}


@router.post('/runner/propose', status_code=status.HTTP_201_CREATED)
async def propose_action(
    body: TeachActionProposalRequest,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    container.authorizer.authorize_connection_control(ctx)
    context = container.plan_context()
    actions = await asyncio.to_thread(container.action_manager.list_actions, context[0])
    match = next((item for item in actions if item['name'].casefold() == body.name.casefold()), None)
    if match is None:
        raise HTTPException(status_code=404, detail='Teach Action not found for the active driver.')
    try:
        sequence = TeachActionRunRequest(name=match['name'], steps=match['steps'], loop_count=body.loop_count)
        summary = f'MCP: {sequence.name} ({len(sequence.steps)} steps)'
        plan = container.plan_approvals.propose(sequence, 'mcp', summary, context)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail='Saved action contains invalid steps.') from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {'request_id': ctx.request_id, 'approval_state': 'pending', 'proposed_plan': plan}


@router.post('/runner/stop')
async def stop_action(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    unlocked = (
        is_physical_movej_unlocked(container.config)
        or is_physical_jog_unlocked(container.config)
        or is_physical_movel_unlocked(container.config)
        or is_physical_service_controls_unlocked(container.config)
    )
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    st = await asyncio.to_thread(container.stop_control)
    return {'request_id': ctx.request_id, 'runner': st}

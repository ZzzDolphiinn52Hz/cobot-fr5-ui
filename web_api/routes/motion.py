"""Phase 3.1/3.2 REST Motion Control routes (Mock + Gated Supervised MoveJ + OOB Stop)."""
from __future__ import annotations

import asyncio
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
import math

from backend.config import (
    is_physical_jog_unlocked,
    is_physical_movej_unlocked,
    is_physical_movel_unlocked,
    is_physical_service_controls_unlocked,
)
from backend.motion_models import MotionRequestCreate
from web_api.dependencies import AppContainer, RequestContext, get_container, get_request_context
from web_api.schemas import (
    MotionCapabilitiesResponse,
    MotionCommandListResponse,
    MotionCommandResponse,
    MotionDecisionRequest,
    MotionStationaryVerifyResponse,
    MotionStatusResponse,
    MotionStopResponse,
)

router = APIRouter(prefix='/motion', tags=['motion'])


class ROS2PlanRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    joints_deg: list[float] = Field(min_length=6, max_length=6)
    velocity_scaling: float = Field(gt=0, le=1)

    @field_validator('joints_deg')
    @classmethod
    def finite_joints(cls, values):
        if not all(math.isfinite(v) for v in values):
            raise ValueError('Joint angles must be finite.')
        return values


class ROS2ExecuteRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    plan_id: str = Field(min_length=1, max_length=128)


def _authorize_ros2(container, ctx):
    if not ctx.is_localhost or container.config['driver'] != 'ros2':
        raise HTTPException(status_code=403, detail='ROS 2 fake motion is restricted to localhost.')


@router.post('/ros2/plans')
async def ros2_plan(body: ROS2PlanRequest, container: AppContainer = Depends(get_container),
                    ctx: RequestContext = Depends(get_request_context)):
    _authorize_ros2(container, ctx)
    plan = await asyncio.to_thread(container.ros2_motion.plan, body.joints_deg, body.velocity_scaling)
    return {'request_id': ctx.request_id, 'plan': plan}


@router.post('/ros2/execute')
async def ros2_execute(body: ROS2ExecuteRequest, container: AppContainer = Depends(get_container),
                       ctx: RequestContext = Depends(get_request_context)):
    _authorize_ros2(container, ctx)
    execution = await asyncio.to_thread(container.ros2_motion.execute, body.plan_id)
    return {'request_id': ctx.request_id, 'execution': execution}


@router.get('/ros2/execution')
async def ros2_execution(container: AppContainer = Depends(get_container),
                         ctx: RequestContext = Depends(get_request_context)):
    _authorize_ros2(container, ctx)
    execution = await asyncio.to_thread(container.ros2_motion.status)
    return {'request_id': ctx.request_id, 'execution': execution}


@router.post('/ros2/cancel')
async def ros2_cancel(container: AppContainer = Depends(get_container),
                      ctx: RequestContext = Depends(get_request_context)):
    _authorize_ros2(container, ctx)
    execution = await asyncio.to_thread(container.ros2_motion.cancel)
    return {'request_id': ctx.request_id, 'execution': execution}



@router.get('/capabilities', response_model=MotionCapabilitiesResponse)
async def get_motion_capabilities(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    caps = await asyncio.to_thread(container.telemetry_service.run_serialized, container.service.get_motion_capabilities)
    return MotionCapabilitiesResponse(request_id=ctx.request_id, capabilities=caps)


@router.get('/status', response_model=MotionStatusResponse)
async def get_motion_status(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    data = await asyncio.to_thread(container.telemetry_service.run_serialized, container.service.get_motion_status)
    return MotionStatusResponse(request_id=ctx.request_id, **data)


@router.get('/commands', response_model=MotionCommandListResponse)
async def list_motion_commands(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    cmds = await asyncio.to_thread(container.telemetry_service.run_serialized, container.service.list_motion_commands)
    return MotionCommandListResponse(request_id=ctx.request_id, count=len(cmds), commands=cmds)


@router.get('/commands/{command_id}', response_model=MotionCommandResponse)
async def get_motion_command(
    command_id: str,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    cmd = await asyncio.to_thread(
        container.telemetry_service.run_serialized, container.service.get_motion_command, command_id
    )
    return MotionCommandResponse(request_id=ctx.request_id, command=cmd)


def _any_physical_motion_unlocked(cfg) -> bool:
    return (
        is_physical_movej_unlocked(cfg)
        or is_physical_jog_unlocked(cfg)
        or is_physical_movel_unlocked(cfg)
        or is_physical_service_controls_unlocked(cfg)
    )


@router.post('/verify-stationary', response_model=MotionStationaryVerifyResponse)
async def verify_stationary_hardware(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    container.authorizer.authorize_stationary_probe(ctx)
    report = await asyncio.to_thread(
        container.telemetry_service.run_serialized,
        container.service.verify_stationary,
        container.fr5_model,
    )
    return MotionStationaryVerifyResponse(request_id=ctx.request_id, report=report)


@router.post('/requests', response_model=MotionCommandResponse, status_code=status.HTTP_201_CREATED)
async def create_motion_request(
    body: MotionRequestCreate,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    if body.command_type == 'jog':
        unlocked = is_physical_jog_unlocked(container.config)
    elif body.command_type == 'move_j':
        unlocked = is_physical_movej_unlocked(container.config)
    elif body.command_type == 'move_l':
        unlocked = is_physical_movel_unlocked(container.config)
    elif body.command_type in ('enable', 'disable', 'reset_error', 'activate_gripper', 'reset_gripper', 'set_gripper', 'open_gripper', 'close_gripper'):
        unlocked = is_physical_service_controls_unlocked(container.config)
    else:
        unlocked = _any_physical_motion_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    cmd = await asyncio.to_thread(container.telemetry_service.run_serialized, container.service.request_motion, body)
    return MotionCommandResponse(request_id=ctx.request_id, command=cmd)


@router.post('/requests/{command_id}/approve', response_model=MotionCommandResponse)
async def approve_motion_request(
    command_id: str,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    unlocked = _any_physical_motion_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    cmd = await asyncio.to_thread(
        container.telemetry_service.run_serialized, container.service.approve_motion, command_id
    )
    return MotionCommandResponse(request_id=ctx.request_id, command=cmd)


@router.post('/requests/{command_id}/reject', response_model=MotionCommandResponse)
async def reject_motion_request(
    command_id: str,
    body: MotionDecisionRequest | None = None,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    unlocked = _any_physical_motion_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    reason = body.reason if body and body.reason else 'Operator rejected request.'
    cmd = await asyncio.to_thread(
        container.telemetry_service.run_serialized, container.service.reject_motion, command_id, reason
    )
    return MotionCommandResponse(request_id=ctx.request_id, command=cmd)


@router.post('/requests/{command_id}/cancel', response_model=MotionCommandResponse)
async def cancel_motion_request(
    command_id: str,
    body: MotionDecisionRequest | None = None,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    unlocked = _any_physical_motion_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    reason = body.reason if body and body.reason else 'Operator cancelled request.'
    cmd = await asyncio.to_thread(
        container.telemetry_service.run_serialized, container.service.cancel_motion, command_id, reason
    )
    return MotionCommandResponse(request_id=ctx.request_id, command=cmd)


@router.post('/reconcile')
async def reconcile_execution(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    unlocked = _any_physical_motion_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    if container.action_runner.get_status()['running']:
        from backend.motion_manager import MotionConflictError
        raise MotionConflictError('Stop the active sequence before reconciliation.')
    ownership = await asyncio.to_thread(container.service.reconcile_execution)
    return {'request_id': ctx.request_id, 'ownership': ownership}


@router.post('/stop', response_model=MotionStopResponse)
async def stop_motion(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    unlocked = _any_physical_motion_unlocked(container.config)
    container.authorizer.authorize_motion_control(ctx, container.config['driver'], physical_unlocked=unlocked)
    # Run out-of-band directly without waiting behind HeadlessTelemetryService serialized worker.
    result = await asyncio.to_thread(container.stop_control)
    outcome = result['stop_outcome']
    return MotionStopResponse(
        request_id=ctx.request_id,
        stopped=outcome == 'confirmed',
        outcome=outcome,
        message={
            'confirmed': 'Telemetry confirmed that the robot axes stopped.',
            'cancelled_pending': 'Pending motion cancelled before dispatch.',
            'unknown': 'Software stop outcome is unknown. Check the robot and controller.',
            'requested': 'Software stop requested. Hardware stop is not yet confirmed.',
        }[outcome],
        command=result['stop_command'],
    )

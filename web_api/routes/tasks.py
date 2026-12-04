"""Local operator task API; execution is restricted to fake ROS 2 gateways."""
import asyncio
import math
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from web_api.dependencies import get_container, get_request_context

router = APIRouter(prefix='/tasks', tags=['tasks'])


class TaskPlanRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    object_id: str = Field(min_length=1, max_length=128)
    pick_position_m: list[float] = Field(min_length=3, max_length=3)
    place_position_m: list[float] = Field(min_length=3, max_length=3)

    @field_validator('pick_position_m', 'place_position_m')
    @classmethod
    def finite(cls, values):
        if not all(math.isfinite(x) for x in values):
            raise ValueError('Coordinates must be finite.')
        return values


class TaskExecuteRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    task_plan_id: str = Field(min_length=1, max_length=128)


def authorize(container, ctx):
    if not ctx.is_localhost or container.config['driver'] != 'ros2':
        raise HTTPException(status_code=403, detail='Task control requires local ROS 2 fake mode.')


@router.post('/plans')
async def plan(body: TaskPlanRequest, container=Depends(get_container), ctx=Depends(get_request_context)):
    authorize(container, ctx)
    snapshot = container.vision_service.snapshot()
    virtual_ids = {'virtual_red_01', 'virtual_blue_01'}
    if body.object_id not in virtual_ids and (not snapshot.get('simulation') or not any(o.get('object_id') == body.object_id for o in snapshot.get('objects', []))):
        raise HTTPException(status_code=400, detail='Select a simulated vision object.')
    return {'plan': await asyncio.to_thread(container.task_service.plan, body.object_id, body.pick_position_m, body.place_position_m)}


@router.post('/execute')
async def execute(body: TaskExecuteRequest, container=Depends(get_container), ctx=Depends(get_request_context)):
    authorize(container, ctx)
    return {'execution': await asyncio.to_thread(container.task_service.execute, body.task_plan_id)}


@router.get('/execution')
async def status(container=Depends(get_container), ctx=Depends(get_request_context)):
    authorize(container, ctx)
    return {'execution': await asyncio.to_thread(container.task_service.status)}


@router.post('/cancel')
async def cancel(container=Depends(get_container), ctx=Depends(get_request_context)):
    authorize(container, ctx)
    return {'execution': await asyncio.to_thread(container.task_service.cancel)}

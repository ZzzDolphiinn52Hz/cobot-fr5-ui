"""Local operator task API; execution is restricted to fake ROS 2 gateways."""
import asyncio
import math
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from web_api.dependencies import get_container, get_request_context

router = APIRouter(prefix='/tasks', tags=['tasks'])
VIRTUAL_IDS = {'virtual_red_01', 'virtual_blue_01'}


class TaskPlanRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    object_id: str = Field(min_length=1, max_length=128)
    pick_position_m: list[float] | None = Field(default=None, min_length=3, max_length=3)
    place_position_m: list[float] = Field(min_length=3, max_length=3)

    @field_validator('pick_position_m', 'place_position_m')
    @classmethod
    def finite(cls, values):
        if values is not None and not all(math.isfinite(x) for x in values):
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
    if body.object_id in VIRTUAL_IDS:
        if body.pick_position_m is None:
            raise HTTPException(status_code=422, detail='Manual objects require a pick position.')
    else:
        # Simulated registry objects: the Gateway resolves the pick pose by ID; a client pick XYZ is rejected.
        if body.pick_position_m is not None:
            raise HTTPException(status_code=422, detail='Simulated object pick pose is resolved by the Gateway.')
        service = getattr(container, 'simulated_vision_service', None)
        snapshot = service.snapshot() if service is not None else {}
        selected = next((o for o in snapshot.get('objects', []) if o.get('object_id') == body.object_id), None)
        if selected is None or snapshot.get('stale'):
            raise HTTPException(status_code=400, detail='Select a fresh simulated vision object.')
        if selected.get('state') != 'available':
            raise HTTPException(status_code=409, detail='Simulated object is not available.')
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

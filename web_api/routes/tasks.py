"""Local operator task API; execution is restricted to fake ROS 2 gateways."""
import asyncio
import math
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from web_api.dependencies import get_container, get_request_context

router = APIRouter(prefix='/tasks', tags=['tasks'])
VIRTUAL_IDS = {'virtual_red_01', 'virtual_blue_01'}
# Live camera object ids are NOT stable (they embed a frame counter), so a live pick is re-matched to the fresh
# snapshot by colour + base position: exactly one valid detection of that colour must lie within this distance
# (3D, metres) of the locked pick. Checked at plan time and again at execute time.
LIVE_PICK_TOLERANCE_M = 0.01
MAX_LIVE_PLANS = 64


class TaskPlanRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    object_id: str = Field(min_length=1, max_length=128)
    source: Literal['live'] | None = None
    color: str | None = Field(default=None, min_length=1, max_length=64)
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


def _vector(value):
    ok = isinstance(value, list) and len(value) == 3 and all(
        isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in value)
    return value if ok else None


def match_live_pick(container, color, pick):
    """Re-match a locked live pick (colour + base position) to the fresh real snapshot (schema 0.3), ignoring ids.

    Returns (object, base_position_m, distance_m). Rejects stale/uncalibrated snapshots, no candidate, or an
    ambiguous match (more than one valid detection of that colour within tolerance).
    """
    snapshot = container.vision_service.snapshot()
    if not isinstance(snapshot, dict) or snapshot.get('simulation') or snapshot.get('stale', True):
        raise HTTPException(status_code=409, detail='Live camera vision is stale or unavailable.')
    calibration_id = snapshot.get('calibration_id')
    if snapshot.get('calibration_valid') is not True or not isinstance(calibration_id, str) or not calibration_id:
        raise HTTPException(status_code=409, detail='Camera calibration is not valid; live pick is disabled.')
    candidates = []
    for obj in snapshot.get('objects', []):
        base = _vector(obj.get('base_position_m'))
        if obj.get('class_name') != color or obj.get('depth_valid') is not True or base is None:
            continue
        distance = math.dist(base, pick)
        if distance <= LIVE_PICK_TOLERANCE_M:
            candidates.append((distance, obj, base))
    if not candidates:
        raise HTTPException(status_code=409, detail='No live detection of that colour near the locked pick position.')
    if len(candidates) > 1:
        raise HTTPException(status_code=409, detail='Ambiguous live match: more than one detection within 10 mm.')
    distance, obj, base = candidates[0]
    return obj, list(base), distance


def authorize(container, ctx):
    if not ctx.is_localhost or container.config['driver'] != 'ros2':
        raise HTTPException(status_code=403, detail='Task control requires local ROS 2 fake mode.')


@router.post('/plans')
async def plan(body: TaskPlanRequest, container=Depends(get_container), ctx=Depends(get_request_context)):
    authorize(container, ctx)
    if body.source == 'live':
        if body.object_id in VIRTUAL_IDS or body.pick_position_m is None or body.color is None:
            raise HTTPException(status_code=422, detail='Live camera tasks need the locked object colour and pick position.')
        registry = getattr(container, 'simulated_vision_service', None)
        if registry is not None and any(o.get('object_id') == body.object_id for o in registry.snapshot().get('objects', [])):
            raise HTTPException(status_code=422, detail='Simulated registry objects cannot use the live camera source.')
        matched, pick, distance = match_live_pick(container, body.color, body.pick_position_m)
        live_match = {'object_id': matched['object_id'], 'requested_object_id': body.object_id,
                      'base_position_m': pick, 'distance_m': distance, 'rematched': matched['object_id'] != body.object_id}
    elif body.object_id in VIRTUAL_IDS:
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
    if body.source == 'live':
        # Plan against the freshly matched detection (current id and position), not the possibly stale UI copy.
        plan = await asyncio.to_thread(container.task_service.plan, live_match['object_id'], pick, body.place_position_m)
        container.live_plans[plan['task_plan_id']] = (body.color, pick)
        while len(container.live_plans) > MAX_LIVE_PLANS:
            container.live_plans.pop(next(iter(container.live_plans)))
        return {'plan': plan, 'live_match': live_match}
    plan = await asyncio.to_thread(container.task_service.plan, body.object_id, body.pick_position_m, body.place_position_m)
    return {'plan': plan}


@router.post('/execute')
async def execute(body: TaskExecuteRequest, container=Depends(get_container), ctx=Depends(get_request_context)):
    authorize(container, ctx)
    live = container.live_plans.get(body.task_plan_id)
    if live:
        # The camera can lose calibration or the object can move between approval and execution; re-check, keep the plan.
        match_live_pick(container, *live)
    try:
        return {'execution': await asyncio.to_thread(container.task_service.execute, body.task_plan_id)}
    finally:
        container.live_plans.pop(body.task_plan_id, None)


@router.get('/execution')
async def status(container=Depends(get_container), ctx=Depends(get_request_context)):
    authorize(container, ctx)
    return {'execution': await asyncio.to_thread(container.task_service.status)}


@router.post('/cancel')
async def cancel(container=Depends(get_container), ctx=Depends(get_request_context)):
    authorize(container, ctx)
    return {'execution': await asyncio.to_thread(container.task_service.cancel)}

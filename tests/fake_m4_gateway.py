"""Local development-only v0.4/v0.5 fake Gateway (v0.5 adds the simulated vision registry). Run with uvicorn tests.fake_m4_gateway:app --port 8081."""
import asyncio
import copy
from datetime import datetime, timedelta, timezone
import os
import time
import uuid

from typing import Literal

from fastapi import FastAPI, Header, HTTPException, Request, WebSocket

from backend.task_service import STAGES

app = FastAPI()
session = str(uuid.uuid4())
plans = {}
executions = {}
sequence = {'vision': 0}


def new_registry():
    return {'sim_red_01': {'object_id': 'sim_red_01', 'class_name': 'red', 'color': 'red', 'dimensions_m': [0.04] * 3,
                           'position_m': [0.4, 0.1, 0.2], 'orientation_xyzw': [0., 0., 0., 1.],
                           'state': 'available', 'revision': 1}}


registry = new_registry()


def advance():
    """Derive registry state from fake execution progress (attach after Grasp, place after Release)."""
    for item in executions.values():
        plan = item.get('plan') or {}
        obj = registry.get(plan.get('object_id'))
        if obj is None or item['cancelled'] or item.get('applied') == 'released':
            continue
        index = min(int(time.monotonic() - item['start']), len(STAGES))
        if index >= 3 and item.get('applied') is None:
            obj.update(state='attached')
            obj['revision'] += 1
            item['applied'] = 'attached'
        if index >= 7 and item.get('applied') == 'attached':
            obj.update(state='available', position_m=list(plan['place_position_m']), orientation_xyzw=[0., 0., 0., 1.])
            obj['revision'] += 1
            item['applied'] = 'released'
        elif item.get('applied') == 'attached':
            f = min(max((time.monotonic() - item['start'] - 3) / 4, 0), 1)
            a, b = item['pick'], plan['place_position_m']
            obj['position_m'] = [x + f * (y - x) for x, y in zip(a, b)]


def simulated_snapshot():
    advance()
    sequence['vision'] += 1
    objects = []
    for obj in registry.values():
        item = copy.deepcopy(obj)
        item.update(base_position_m=list(obj['position_m']), position_semantics='simulated_object_center',
                    depth_valid=False, grasp_candidate_valid=False)
        objects.append(item)
    return {'schema_version': '0.5', 'source': 'simulated', 'sequence': sequence['vision'], 'timestamp': time.time(),
            'timestamp_clock': 'ros', 'frame_id': 'base_link', 'stale': False, 'calibration_valid': False,
            'calibration_id': None, 'objects': objects}


def authenticate(header):
    token = os.environ.get('TELEKIN_GATEWAY_TOKEN', '')
    if not token or header != 'Bearer ' + token:
        raise HTTPException(status_code=401)


def frame(sequence):
    return {'schema_version': '0.1', 'robot_id': 'fr5_primary', 'session_id': session, 'sequence': sequence,
            'timestamp': datetime.now(timezone.utc).isoformat(), 'hardware_mode': 'fake', 'connected': True,
            'joint_names': [f'j{i}' for i in range(1, 7)], 'joint_positions_rad': [0.0] * 6,
            'robot_state': 'stopped', 'stale': False}


@app.get('/api/v1/health')
def health(authorization: str = Header(default='')):
    authenticate(authorization)
    return {'status': 'ok', 'version': '0.5-fake'}


@app.get('/api/v1/capabilities')
def capabilities(authorization: str = Header(default='')):
    authenticate(authorization)
    return {'telemetry': True, 'planning': True, 'execution': True, 'hardware_mode': 'fake'}


@app.get('/api/v1/robot/state')
def state(authorization: str = Header(default='')):
    authenticate(authorization)
    return frame(0)


@app.websocket('/ws/v1/telemetry')
async def telemetry(ws: WebSocket):
    try:
        authenticate(ws.headers.get('authorization'))
    except HTTPException:
        await ws.close(code=1008)
        return
    await ws.accept()
    sequence = 0
    try:
        while True:
            sequence += 1
            await ws.send_json(frame(sequence))
            await asyncio.sleep(.2)
    except Exception:
        pass


@app.post('/api/v1/tasks/plans')
async def plan(request: Request, authorization: str = Header(default='')):
    authenticate(authorization)
    body = await request.json()
    advance()
    obj = registry.get(body.get('object_id'))
    if obj is not None:
        # Contract v0.5: registry IDs are resolved server-side; client pick XYZ is rejected.
        if 'pick_position_m' in body:
            raise HTTPException(status_code=422)
        if obj['state'] != 'available':
            raise HTTPException(status_code=409)
        body = {**body, 'pick_position_m': list(obj['position_m']), 'object_revision': obj['revision']}
    elif 'pick_position_m' not in body:
        raise HTTPException(status_code=404)
    plan_id = str(uuid.uuid4())
    stages = []
    for i, name in enumerate(STAGES):
        start = [i * .035] * 6
        end = [(i + 1) * .035] * 6
        trajectory = [] if name in ('Grasp', 'Release') else [{'time_from_start_sec': 0, 'positions_rad': start}, {'time_from_start_sec': 1, 'positions_rad': end}]
        stages.append({'name': name, 'trajectory': trajectory})
    result = {'task_plan_id': plan_id, 'session_id': session, 'status': 'planned', 'expires_at': (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat(), 'stages': stages}
    plans[plan_id] = body
    return result


@app.post('/api/v1/tasks/executions')
async def execute(request: Request, authorization: str = Header(default='')):
    authenticate(authorization)
    body = await request.json()
    if body.get('task_plan_id') not in plans:
        raise HTTPException(status_code=404)
    plan_body = plans.pop(body['task_plan_id'])
    obj = registry.get(plan_body['object_id'])
    if obj is not None and (obj['state'] != 'available' or obj['revision'] != plan_body['object_revision']):
        raise HTTPException(status_code=409)
    execution_id = str(uuid.uuid4())
    executions[execution_id] = {'start': time.monotonic(), 'cancelled': False, 'plan': plan_body,
                                'pick': plan_body['pick_position_m']}
    return {'execution_id': execution_id, 'status': 'accepted'}


@app.get('/api/v1/tasks/executions/{execution_id}')
def execution(execution_id: str, authorization: str = Header(default='')):
    authenticate(authorization)
    item = executions.get(execution_id)
    if item is None:
        raise HTTPException(status_code=404)
    advance()
    index = min(int(time.monotonic() - item['start']), len(STAGES))
    status = 'cancelled' if item['cancelled'] else 'succeeded' if index == len(STAGES) else 'executing'
    return {'execution_id': execution_id, 'status': status, 'current_stage': STAGES[index] if index < len(STAGES) and status == 'executing' else None, 'completed_stages': STAGES[:index], 'error': None}


@app.post('/api/v1/tasks/executions/{execution_id}/cancel')
def cancel(execution_id: str, authorization: str = Header(default='')):
    authenticate(authorization)
    if execution_id not in executions:
        raise HTTPException(status_code=404)
    executions[execution_id]['cancelled'] = True
    return {'execution_id': execution_id, 'status': 'cancelled'}


@app.get('/api/v1/vision/objects')
def vision_objects(source: Literal['real', 'simulated'] = 'real', authorization: str = Header(default='')):
    authenticate(authorization)
    if source != 'simulated':
        raise HTTPException(status_code=404)
    return simulated_snapshot()


@app.websocket('/ws/v1/vision')
async def vision_stream(ws: WebSocket, source: Literal['real', 'simulated'] = 'real'):
    try:
        authenticate(ws.headers.get('authorization'))
    except HTTPException:
        await ws.close(code=1008)
        return
    if source != 'simulated':
        await ws.close(code=1013)
        return
    await ws.accept()
    try:
        while True:
            await ws.send_json(simulated_snapshot())
            await asyncio.sleep(.2)
    except Exception:
        pass

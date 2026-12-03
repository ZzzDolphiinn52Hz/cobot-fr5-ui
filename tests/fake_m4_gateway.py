"""Local development-only v0.4 fake Gateway. Run with uvicorn tests.fake_m4_gateway:app --port 8081."""
import asyncio
from datetime import datetime, timedelta, timezone
import os
import time
import uuid

from fastapi import FastAPI, Header, HTTPException, Request, WebSocket

from backend.task_service import STAGES

app = FastAPI()
session = str(uuid.uuid4())
plans = {}
executions = {}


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
    return {'status': 'ok', 'version': '0.4-fake'}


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
    plans.pop(body['task_plan_id'])
    execution_id = str(uuid.uuid4())
    executions[execution_id] = {'start': time.monotonic(), 'cancelled': False}
    return {'execution_id': execution_id, 'status': 'accepted'}


@app.get('/api/v1/tasks/executions/{execution_id}')
def execution(execution_id: str, authorization: str = Header(default='')):
    authenticate(authorization)
    item = executions.get(execution_id)
    if item is None:
        raise HTTPException(status_code=404)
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

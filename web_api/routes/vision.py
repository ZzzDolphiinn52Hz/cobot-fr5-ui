"""Vision REST and WebSocket endpoints (M3, offline-safe)."""
from __future__ import annotations
import asyncio
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from web_api.dependencies import AppContainer, get_container

router = APIRouter(prefix='/vision', tags=['vision'])
ws_router = APIRouter(tags=['vision'])

def select_source(container, source):
    if source == 'real':
        return container.vision_service
    service = getattr(container, 'simulated_vision_service', None)
    if service is None:
        raise HTTPException(status_code=409, detail='Simulated vision requires the ROS 2 Gateway driver.')
    return service


@router.get('/objects')
def get_objects(source: Literal['real', 'simulated'] = 'real', container: AppContainer = Depends(get_container)):
    return select_source(container, source).snapshot()

@ws_router.websocket('/ws/v1/vision')
async def vision_ws(websocket: WebSocket, source: Literal['real', 'simulated'] = 'real'):
    await websocket.accept()
    container = getattr(websocket.app.state, 'container', None)
    if container is None:
        await websocket.close(code=1011)
        return
    service = container.vision_service if source == 'real' else getattr(container, 'simulated_vision_service', None)
    if service is None:
        await websocket.close(code=1013)
        return
    try:
        while True:
            await websocket.send_json(service.snapshot())
            await asyncio.sleep(0.2)
    except (WebSocketDisconnect, RuntimeError):
        return

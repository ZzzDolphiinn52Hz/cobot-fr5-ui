"""Vision REST and WebSocket endpoints (M3, offline-safe)."""
from __future__ import annotations
import asyncio
from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from web_api.dependencies import AppContainer, get_container

router = APIRouter(prefix='/vision', tags=['vision'])
ws_router = APIRouter(tags=['vision'])

@router.get('/objects')
def get_objects(container: AppContainer = Depends(get_container)):
    return container.vision_service.snapshot()

@ws_router.websocket('/ws/v1/vision')
async def vision_ws(websocket: WebSocket):
    await websocket.accept()
    container = getattr(websocket.app.state, 'container', None)
    if container is None:
        await websocket.close(code=1011)
        return
    try:
        while True:
            await websocket.send_json(container.vision_service.snapshot())
            await asyncio.sleep(0.2)
    except (WebSocketDisconnect, RuntimeError):
        return

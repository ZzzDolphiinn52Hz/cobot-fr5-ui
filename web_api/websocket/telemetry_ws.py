"""Read-only WebSocket endpoint for live FR5 telemetry streaming."""
from __future__ import annotations

from datetime import datetime, timezone
import json
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter()


@router.websocket('/ws/v1/telemetry')
async def telemetry_websocket(websocket: WebSocket):
    container = getattr(websocket.app.state, 'container', None)
    if container is None:
        await websocket.close(code=1013)
        return

    ws_manager = container.ws_manager
    initial = container.state_cache.snapshot()
    await ws_manager.connect(websocket, initial)
    try:
        while True:
            raw = await websocket.receive_text()
            text = raw.strip()
            if text.lower() == 'ping':
                await websocket.send_json(ws_manager.build_heartbeat_message(container.state_cache.sequence))
                continue
            try:
                payload = json.loads(text)
            except ValueError:
                payload = None
            if isinstance(payload, dict) and payload.get('type') == 'ping':
                await websocket.send_json(ws_manager.build_heartbeat_message(container.state_cache.sequence))
                continue
            # Reject any inbound commands; WebSocket is strictly read-only in Phase 2.4.
            await websocket.send_json(
                {
                    'schema_version': '1.0',
                    'type': 'error',
                    'timestamp_utc': datetime.now(timezone.utc).isoformat(),
                    'sequence': container.state_cache.sequence,
                    'detail': 'WebSocket is read-only in Phase 2.4; motion or control commands are forbidden.',
                }
            )
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        await ws_manager.disconnect(websocket)

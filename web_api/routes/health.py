"""Health and system metadata routes."""
from __future__ import annotations

import time
from fastapi import APIRouter, Depends

from backend.config import is_physical_jog_unlocked, is_physical_movej_unlocked
from web_api.dependencies import AppContainer, RequestContext, get_container, get_request_context
from web_api.schemas import HealthResponse, SystemInfoResponse

router = APIRouter(tags=['system'])


@router.get('/health', response_model=HealthResponse)
def get_health(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    snap = container.state_cache.snapshot()
    running = container.telemetry_service.running
    return HealthResponse(
        request_id=ctx.request_id,
        status='ok' if running else 'degraded',
        driver=snap.get('driver', container.config['driver']),
        connected=bool(snap.get('connected')),
        stale=bool(snap.get('stale', True)),
        host_freshness=snap.get('host_freshness', 'unavailable'),
        telemetry_running=running,
        ws_clients=container.ws_manager.client_count,
        uptime_sec=round(max(0.0, time.monotonic() - container.started_monotonic), 2),
    )


@router.get('/system/info', response_model=SystemInfoResponse)
def get_system_info(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    snap = container.state_cache.snapshot()
    driver = snap.get('driver', container.config['driver'])
    physical_unlocked = is_physical_movej_unlocked(container.config) or is_physical_jog_unlocked(container.config)
    return SystemInfoResponse(
        request_id=ctx.request_id,
        app_name='FR5 Control Center Web Backend',
        version='3.3.0',
        phase='3.3',
        driver=driver,
        read_only=not physical_unlocked,
        physical_motion_enabled=physical_unlocked,
        sdk_version=snap.get('sdk_version'),
        controller_version=snap.get('controller_version'),
        urdf_model=container.fr5_model.robot_name if container.fr5_model else None,
        multi_user_ready={
            'auth_enabled': False,
            'localhost_only': True,
            'request_context_prepared': True,
            'single_robot_service': True,
        },
        capabilities={
            'websocket_telemetry': True,
            'urdf_assets': container.fr5_model is not None,
            'mcp_bridge': container.local_bridge is not None,
            'mock_position_write': driver == 'mock',
        },
    )

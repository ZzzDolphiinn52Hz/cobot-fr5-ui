"""Latest cached telemetry and host/WebSocket performance routes."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from web_api.dependencies import AppContainer, RequestContext, get_container, get_request_context
from web_api.schemas import PerformanceResponse, RobotStatusResponse

router = APIRouter(prefix='/telemetry', tags=['telemetry'])


@router.get('/latest', response_model=RobotStatusResponse)
def get_latest_telemetry(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    snap = container.state_cache.snapshot()
    return RobotStatusResponse(request_id=ctx.request_id, **snap)


@router.get('/performance', response_model=PerformanceResponse)
def get_telemetry_performance(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    snap = container.state_cache.snapshot()
    ws_stats = container.ws_manager.stats()
    return PerformanceResponse(
        request_id=ctx.request_id,
        driver=snap.get('driver', container.config['driver']),
        connected=bool(snap.get('connected')),
        telemetry_running=container.telemetry_service.running,
        configured_telemetry_hz=container.telemetry_service.telemetry_hz,
        effective_poll_hz=snap.get('effective_poll_hz'),
        rate_degraded=bool(snap.get('rate_degraded', False)),
        sample_rate_hz=snap.get('sample_rate_hz'),
        read_duration_ms=snap.get('read_duration_ms'),
        skipped_polls=int(snap.get('skipped_polls', 0)),
        telemetry_source=snap.get('telemetry_source'),
        host_sample_age_sec=snap.get('data_age_sec'),
        host_freshness=snap.get('host_freshness', 'unavailable'),
        controller_freshness=snap.get('controller_freshness', 'unknown'),
        ws_client_count=ws_stats['client_count'],
        ws_broadcast_rate_hz=ws_stats['broadcast_rate_hz'],
        ws_dropped_messages=ws_stats['dropped_messages'],
    )

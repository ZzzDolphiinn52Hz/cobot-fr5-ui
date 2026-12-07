"""FastAPI application factory for headless FR5 Web Backend (Phase 2.4)."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import logging
import os
from pathlib import Path
import time
import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.action_manager import ActionManager, ActionRunner
from backend.ai_assistant import AIAssistantService
from backend.config import (
    ROOT,
    is_physical_jog_unlocked,
    is_physical_movej_unlocked,
    is_physical_movel_unlocked,
    is_physical_service_controls_unlocked,
    load_config,
    make_driver,
)
from backend.local_bridge import LocalBridge
from backend.motion_manager import MotionError, MotionManager
from backend.position_manager import PositionManager
from backend.robot_service import RobotService
from backend.state_cache import RobotStateCache
from backend.telemetry_service import HeadlessTelemetryService
from frontend.fr5_kinematics import FR5Model
from web_api.dependencies import AppContainer
from web_api.routes.actions import router as actions_router
from web_api.routes.ai import router as ai_router
from web_api.routes.health import router as health_router
from web_api.routes.motion import router as motion_router
from web_api.routes.positions import router as positions_router
from web_api.routes.robot import router as robot_router
from web_api.routes.telemetry import router as telemetry_router
from web_api.routes.vision import router as vision_router, ws_router as vision_ws_router
from web_api.routes.tasks import router as tasks_router
from backend.vision_service import VisionService
from backend.vision_client import VisionClient
from web_api.schemas import ErrorDetail, ErrorResponse
from web_api.websocket.connection_manager import TelemetryConnectionManager
from web_api.websocket.telemetry_ws import router as ws_router

log = logging.getLogger(__name__)


def _load_fr5_model() -> FR5Model | None:
    urdf = ROOT / 'assets/fairino_description/urdf/fairino5_v6.urdf'
    if not urdf.is_file():
        return None
    try:
        return FR5Model(urdf)
    except Exception as exc:
        log.warning('Could not load FR5 URDF metadata: %s', exc)
        return None


def create_app(
    *,
    config: dict | None = None,
    config_path: str | Path | None = None,
    service: RobotService | None = None,
    position_manager: PositionManager | None = None,
    start_bridge: bool = True,
    bridge_descriptor: str | Path | None = None,
) -> FastAPI:
    """Create a configured FastAPI instance with single shared RobotService."""
    cfg_source = config_path or os.environ.get('FR5_WEB_CONFIG')
    cfg = config if config is not None else load_config(cfg_source)
    app_cfg = cfg['app']
    web_cfg = cfg['web']

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI):
        pos_mgr = position_manager or PositionManager(ROOT / 'config/saved_positions.local.yaml')
        motion_cfg = cfg.get('motion') or {}
        unlocked_movej = is_physical_movej_unlocked(cfg)
        unlocked_jog = is_physical_jog_unlocked(cfg)
        unlocked_movel = is_physical_movel_unlocked(cfg)
        unlocked_service = is_physical_service_controls_unlocked(cfg)
        motion_mgr = MotionManager(
            ttl_sec=app_cfg['request_ttl_sec'],
            execution_timeout_sec=motion_cfg.get('command_timeout_sec', 12.0),
            physical_movej_enabled=unlocked_movej,
            physical_jog_enabled=unlocked_jog,
            physical_movel_enabled=unlocked_movel,
            physical_service_controls_enabled=unlocked_service,
            unrestricted_limits=bool(motion_cfg.get('unrestricted_limits', False)),
            require_stationary_check=bool(motion_cfg.get('require_stationary_check', True)),
            max_step_deg=float(motion_cfg.get('max_step_deg', 5.0)),
            max_teach_step_deg=float(motion_cfg.get('max_teach_step_deg', 15.0)),
            max_jog_step_deg=float(motion_cfg.get('max_jog_step_deg', 5.0)),
            max_speed_pct=float(motion_cfg.get('max_speed_pct', 10.0)),
        )
        svc = service or RobotService(
            make_driver(cfg),
            ttl=app_cfg['request_ttl_sec'],
            position_manager=pos_mgr,
            stale_after_sec=app_cfg['stale_after_sec'],
            motion_manager=motion_mgr,
        )
        ctrl_ip = cfg.get('fairino', {}).get('ip') if cfg['driver'] == 'fairino' else None
        cache = RobotStateCache(
            cfg['driver'],
            stale_after_sec=app_cfg['stale_after_sec'],
            controller_ip=ctrl_ip,
        )
        ws_manager = TelemetryConnectionManager(heartbeat_sec=web_cfg['ws_heartbeat_sec'])
        telemetry = HeadlessTelemetryService(
            svc,
            cache,
            telemetry_hz=app_cfg['telemetry_hz'],
            slow_status_hz=app_cfg['slow_status_hz'],
            on_snapshot=ws_manager.publish_from_thread,
        )

        bridge = None
        if start_bridge:
            desc = Path(bridge_descriptor) if bridge_descriptor is not None else (ROOT / '.runtime/bridge.json')
            try:
                bridge = LocalBridge(svc, app_cfg['bridge_port'], desc)
                bridge.start()
            except OSError as exc:
                log.warning('LocalBridge failed to bind port %s: %s', app_cfg['bridge_port'], exc)
                bridge = None

        fr5_model = _load_fr5_model()
        action_mgr = ActionManager(ROOT / 'config/saved_actions.local.yaml')
        action_runner = ActionRunner(svc, telemetry)
        ai_assistant = AIAssistantService(ROOT / 'config/ai_settings.local.yaml')
        vision_service = VisionClient(svc.driver, app_cfg['stale_after_sec']) if cfg['driver'] == 'ros2' else VisionService(fake=True)
        if isinstance(vision_service, VisionClient):
            vision_service.start()
        simulated_vision = None
        if isinstance(vision_service, VisionClient):
            simulated_vision = VisionClient(svc.driver, app_cfg['stale_after_sec'], source='simulated')
            simulated_vision.start()
        container = AppContainer(
            config=cfg,
            service=svc,
            state_cache=cache,
            telemetry_service=telemetry,
            ws_manager=ws_manager,
            fr5_model=fr5_model,
            local_bridge=bridge,
            action_manager=action_mgr,
            action_runner=action_runner,
            ai_assistant=ai_assistant,
            vision_service=vision_service,
            simulated_vision_service=simulated_vision,
        )
        app_instance.state.container = container
        ws_manager.start(asyncio.get_running_loop())
        telemetry.start()
        log.info(
            'FR5 Web Backend started (driver=%s, read_only=%s, physical_movej=%s, physical_jog=%s)',
            cfg['driver'],
            (cfg['driver'] != 'mock') and (not (unlocked_movej or unlocked_jog)),
            unlocked_movej,
            unlocked_jog,
        )
        try:
            yield
        finally:
            container.stop_control()
            telemetry.stop()
            if isinstance(vision_service, VisionClient):
                vision_service.close()
            if simulated_vision is not None:
                simulated_vision.close()
            await ws_manager.close_all()
            if bridge is not None:
                bridge.close()
            log.info('FR5 Web Backend shutdown complete')

    app_instance = FastAPI(
        title='FAIRINO FR5 Web Backend',
        description=(
            'Phase 2.4 Read-Only Headless Web Backend & Digital Twin Telemetry API. '
            'Physical motion commands are intentionally disabled.'
        ),
        version='2.4.0',
        docs_url='/docs',
        redoc_url='/redoc',
        lifespan=lifespan,
    )

    if web_cfg['cors_origins']:
        app_instance.add_middleware(
            CORSMiddleware,
            allow_origins=web_cfg['cors_origins'],
            allow_credentials=False,
            allow_methods=['GET', 'POST', 'DELETE', 'OPTIONS'],
            allow_headers=['Content-Type', 'X-Request-ID'],
        )

    @app_instance.middleware('http')
    async def request_context_middleware(request: Request, call_next):
        req_id = request.headers.get('X-Request-ID') or uuid.uuid4().hex
        request.state.request_id = req_id
        t0 = time.monotonic()
        response = await call_next(request)
        elapsed_ms = round((time.monotonic() - t0) * 1000.0, 2)
        response.headers['X-Request-ID'] = req_id
        log.debug('%s %s -> %s (%.2f ms) req=%s', request.method, request.url.path, response.status_code, elapsed_ms, req_id)
        return response

    @app_instance.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException):
        req_id = getattr(request.state, 'request_id', uuid.uuid4().hex)
        payload = ErrorResponse(
            request_id=req_id,
            error=ErrorDetail(code=f'http_{exc.status_code}', message=str(exc.detail)),
        )
        return JSONResponse(status_code=exc.status_code, content=payload.model_dump(), headers={'X-Request-ID': req_id})

    @app_instance.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError):
        req_id = getattr(request.state, 'request_id', uuid.uuid4().hex)
        payload = ErrorResponse(
            request_id=req_id,
            error=ErrorDetail(
                code='validation_error',
                message='Invalid request parameters.',
                detail=None if request.url.path.startswith('/api/v1/ai/') else exc.errors(),
            ),
        )
        return JSONResponse(status_code=422, content=payload.model_dump(), headers={'X-Request-ID': req_id})

    @app_instance.exception_handler(MotionError)
    async def motion_exception_handler(request: Request, exc: MotionError):
        req_id = getattr(request.state, 'request_id', uuid.uuid4().hex)
        payload = ErrorResponse(
            request_id=req_id,
            error=ErrorDetail(code=exc.code, message=str(exc)),
        )
        return JSONResponse(status_code=exc.status_code, content=payload.model_dump(), headers={'X-Request-ID': req_id})

    @app_instance.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        req_id = getattr(request.state, 'request_id', uuid.uuid4().hex)
        log.exception('Unhandled server error req=%s', req_id, exc_info=exc)
        payload = ErrorResponse(
            request_id=req_id,
            error=ErrorDetail(code='internal_error', message='Internal server error.'),
        )
        return JSONResponse(status_code=500, content=payload.model_dump(), headers={'X-Request-ID': req_id})

    api_prefix = '/api/v1'
    app_instance.include_router(health_router, prefix=api_prefix)
    app_instance.include_router(robot_router, prefix=api_prefix)
    app_instance.include_router(motion_router, prefix=api_prefix)
    app_instance.include_router(telemetry_router, prefix=api_prefix)
    app_instance.include_router(positions_router, prefix=api_prefix)
    app_instance.include_router(actions_router, prefix=api_prefix)
    app_instance.include_router(ai_router, prefix=api_prefix)
    app_instance.include_router(vision_router, prefix=api_prefix)
    app_instance.include_router(tasks_router, prefix=api_prefix)
    app_instance.include_router(vision_ws_router)
    app_instance.include_router(ws_router)

    # Scoped static asset mounts for Three.js URDF/STL loading ONLY (never project root or vendor SDK).
    urdf_dir = ROOT / 'assets/fairino_description/urdf'
    meshes_dir = ROOT / 'assets/fairino_description/meshes'
    if urdf_dir.is_dir():
        app_instance.mount('/assets/fairino_description/urdf', StaticFiles(directory=str(urdf_dir), html=False), name='fr5_urdf')
    if meshes_dir.is_dir():
        app_instance.mount('/assets/fairino_description/meshes', StaticFiles(directory=str(meshes_dir), html=False), name='fr5_meshes')

    # Optional single-origin built SPA serving (Phase 2.5) without shadowing API, WS, docs, or URDF/STL mounts.
    dist_dir = (ROOT / 'web_frontend/dist').resolve()
    ui_assets_dir = dist_dir / 'ui-assets'
    if ui_assets_dir.is_dir():
        app_instance.mount('/ui-assets', StaticFiles(directory=str(ui_assets_dir), html=False), name='web_ui_assets')

    index_file = dist_dir / 'index.html'
    if index_file.is_file():
        spa_routes = {'', 'motion', 'positions', 'teach-action', 'gripper', 'ai-mcp', 'vision', 'tasks', 'settings'}

        @app_instance.get('/{full_path:path}', include_in_schema=False)
        async def serve_web_spa(full_path: str):
            clean = full_path.strip('/')
            if clean in spa_routes:
                return FileResponse(str(index_file))
            if clean:
                candidate = (dist_dir / clean).resolve()
                if candidate.is_relative_to(dist_dir) and candidate.is_file():
                    return FileResponse(str(candidate))
            raise HTTPException(status_code=404, detail='Not found.')

    return app_instance


app = create_app()

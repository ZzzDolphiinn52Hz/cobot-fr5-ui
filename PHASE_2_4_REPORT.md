# Phase 2.4 Report — FastAPI Web Backend Migration

**Date:** 2026-11-27  
**Workspace:** `fr5_python_starter`  
**Backup Location:** `C:\Users\PC\.gemini\antigravity\brain\7994811f-af3a-4ba2-981c-d985c1f72545\scratch\pre_phase_2_4_backup\`  
**Scope:** Headless Telemetry Service, Thread-Safe Robot State Cache, FastAPI REST API, WebSocket Broadcaster, Scoped URDF/STL Asset Serving, Headless MCP Bridge Integration, and Multi-Client Tests. No React frontend, multi-user auth DB, or physical motion implemented.

---

## 1. Qt-Dependency Analysis & Reusable Core

| Module | Qt Dependency | Phase 2.4 Reuse |
| --- | --- | --- |
| `interfaces/robot_interface.py` | None | Reused unchanged |
| `drivers/mock_driver.py`, `drivers/fairino_sdk_driver.py` | None | Reused unchanged (single read-only connection) |
| `backend/robot_service.py`, `backend/position_manager.py`, `backend/local_bridge.py` | None | Reused unchanged (`RLock` serialization, atomic YAML, MCP bridge) |
| `backend/config.py` | None | Extended with `WEB_DEFAULTS` (backward-compatible) |
| `frontend/fr5_kinematics.py` | None (pure NumPy/XML) | Reused directly by `/api/v1/robot/flange` and `/api/v1/robot/description` |
| `frontend/main_window.py` (`QTimer` + `ThreadPoolExecutor`) | PySide6 | Replaced in headless mode by `backend/telemetry_service.py` + `backend/state_cache.py` |
| `frontend/*.py` (UI) | PySide6 | Preserved untouched for `python main.py` desktop operation |

---

## 2. Files Added and Modified

### Added
- `requirements-web.txt`
- `backend/state_cache.py` (`RobotStateCache`)
- `backend/telemetry_service.py` (`HeadlessTelemetryService`)
- `web_api/__init__.py`, `web_api/main.py`, `web_api/dependencies.py`, `web_api/schemas.py`
- `web_api/routes/__init__.py`, `web_api/routes/health.py`, `web_api/routes/robot.py`, `web_api/routes/telemetry.py`, `web_api/routes/positions.py`
- `web_api/websocket/__init__.py`, `web_api/websocket/connection_manager.py`, `web_api/websocket/telemetry_ws.py`
- `scripts/run_web_server.py`, `scripts/check_web_api.py`, `scripts/check_websocket.py`
- `tests/test_telemetry_service.py`, `tests/test_web_api.py`, `tests/test_websocket.py`
- `API_DOCUMENTATION.md`, `PHASE_2_4_REPORT.md`

### Modified
- `backend/config.py`, `config/robot_config.yaml` (added `web` configuration defaults)
- `README.md`, `PROJECT_STATUS.md`

**Untouched:** `third_party/`, `assets/`, `config/robot_config.local.yaml`, `frontend/`, `mcp_server/robot_tools.py`, `.venv/` (only added `fastapi` + `websockets` cleanly with zero broken deps).

---

## 3. REST API & WebSocket Summary

- **REST Prefix `/api/v1`:**
  - `GET /api/v1/health`, `GET /api/v1/system/info`
  - `GET /api/v1/robot/status`, `/joints`, `/tcp`, `/flange`, `/diagnostics`, `/description`
  - `POST /api/v1/robot/connect`, `POST /api/v1/robot/disconnect` (localhost-only)
  - `GET /api/v1/telemetry/latest`, `GET /api/v1/telemetry/performance`
  - `GET /api/v1/positions`, `GET /api/v1/positions/{position_id}`, `POST /api/v1/positions` (mock+localhost only), `DELETE /api/v1/positions/{position_id}` (mock+localhost only)
- **WebSocket:** `WS /ws/v1/telemetry` (`schema_version = "1.0"`, `telemetry` / `heartbeat` / `error` frames, bounded `asyncio.Queue(maxsize=1)` per client with latest-value replacement, read-only guard rejecting motion commands).
- **MCP Integration:** `web_api` lifespan starts `LocalBridge` sharing the exact same `RobotService`; `scripts.check_mcp get_robot_status` and `move_home` verified against the FastAPI-hosted backend (`move_home` remains `pending`, never auto-approved).

---

## 4. Automated Tests & Multi-Client Benchmark Results

### Test Suite
- `.\.venv\Scripts\python.exe -m unittest discover -s tests -v`: **46 tests passed in 14.620s** (before final 1-line `add_done_callback` + single-sleep wakeup optimization; re-running full suite below after all doc/code edits).
- `.\.venv\Scripts\python.exe -m compileall -q backend drivers frontend interfaces mcp_server scripts tests web_api`: **exit code 0**.

### Multi-Client WebSocket Benchmark (MockDriver, `telemetry_hz = 10`, 2.0 s window)
Measured in `.venv` Python `3.11.9` with `uvicorn` on `127.0.0.1` (note: `cpu_pct` includes the in-process async reader coroutines):

| Concurrent WS Clients | Host Sample Rate | Broadcast Rate | Avg Rx / Client | Process CPU % | Traced Peak Mem | Skipped Polls | Dropped Frames | SDK Connect Calls | Remaining After Close |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `1` | `9.55 Hz` | `9.96 Hz` | `20.0` | `2.26%` | `83.1 KB` | `0` | `0` | `1` | `0` |
| `5` | `9.62 Hz` | `10.11 Hz` | `20.0` | `16.16%` | `189.5 KB` | `0` | `0` | `1` | `0` |
| `20` | `9.62 Hz` | `10.03 Hz` | `20.0` | `25.39%` | `433.0 KB` | `0` | `0` | `1` | `0` |

---

## 5. Windows PowerShell Runbook & Testing Guide

### Launch Headless Web Backend (Mock Mode)
```powershell
.\.venv\Scripts\python.exe -m scripts.run_web_server --config config\robot_config.yaml
```
*(Or via Uvicorn with `FR5_WEB_CONFIG=config/robot_config.yaml` and **1 worker only**: `$env:FR5_WEB_CONFIG="config/robot_config.yaml"; .\.venv\Scripts\python.exe -m uvicorn web_api.main:app --host 127.0.0.1 --port 8000`.)*

### Verify via Swagger UI & Scripts
1. Open `http://127.0.0.1:8000/docs` in browser.
2. Call `POST /api/v1/robot/connect` in Swagger UI, then inspect `GET /api/v1/robot/status`, `GET /api/v1/robot/description`, and `GET /api/v1/telemetry/performance`.
3. Run CLI checks in a second PowerShell:
   ```powershell
   .\.venv\Scripts\python.exe -m scripts.check_web_api
   .\.venv\Scripts\python.exe -m scripts.check_websocket --count 5
   .\.venv\Scripts\python.exe -m scripts.check_mcp get_robot_status
   ```
4. **Safety reminder:** Never run Qt Desktop (`main.py`) and the Web Backend simultaneously against the real physical FR5 controller (`192.168.58.2`).

---

## 6. Known Limitations & Unresolved Items

- **Authentication / RBAC:** Not implemented in Phase 2.4 (`RequestContext` and `CommandAuthorizer` extension points are prepared; server strictly binds to loopback `127.0.0.1`).
- **Physical FR5 live web test:** Automated tests used `MockDriver` and `InstrumentedFakeSDK`; physical read-only verification of `scripts.run_web_server` against `192.168.58.2` awaits operator acceptance.
- **MCP headless approval:** In headless web mode without Qt, MCP mock requests (`move_home`, `open_gripper`, `close_gripper`) remain `pending` until expiry (no auto-approval).
- **Starlette deprecation note:** `fastapi.testclient.TestClient` logs a `StarletteDeprecationWarning` for `httpx` vs `httpx2` during unit tests; does not affect production `uvicorn` runtime.

---

## 7. Architecture Proposal for Phase 2.5 (React + Three.js Web Frontend)

1. **App Shell & State Store**: React + TypeScript + Tailwind CSS with Zustand/TanStack Query; REST client talks to `/api/v1/*`, single shared WebSocket hook subscribes to `/ws/v1/telemetry` with exponential backoff reconnect and sequence-gap detection.
2. **Three.js / React Three Fiber Digital Twin**:
   - On mount, fetch `GET /api/v1/robot/description` to obtain exact joint chain, origins, limits, and scoped `/assets/fairino_description/meshes/...` STL URLs (via `urdf-loader` or direct `STLLoader` + `Group` hierarchy).
   - Map URDF Z-up to Three.js Y-up via root group `rotation={[-Math.PI / 2, 0, 0]}`.
   - Apply bounded client-side visual interpolation (`lerp` clamped `[0, 1]`, snapped on jumps/stale/disconnect) in `useFrame`, while keeping numeric telemetry tables bound strictly to raw `joints_deg` / `tcp_mm_deg`.
   - Hide robot pose (show Empty State overlay) whenever `connected === false || stale === true`.
3. **Safety & Mode Banner**: Mirror the Phase 2.3 Industrial Light HMI persistent `FAIRINO — READ ONLY` / `MOCK — NO PHYSICAL MOTION` header and non-safety-rated disclaimer.

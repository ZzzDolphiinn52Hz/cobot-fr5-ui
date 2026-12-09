# FAIRINO FR5 Web Backend — API Documentation (Phase 2.4)

**Base URL (Localhost Only):** `http://127.0.0.1:8000`  
**API Prefix:** `/api/v1`  
**WebSocket:** `ws://127.0.0.1:8000/ws/v1/telemetry`  
**Interactive Docs:** `/docs` (Swagger UI), `/redoc` (ReDoc), `/openapi.json`  
**Mode:** Strictly Read-Only (`physical_motion_enabled = false`)

---

## 1. Common Headers & Error Schema

- Every HTTP response includes `X-Request-ID` (propagated if provided in request header, otherwise generated UUID4 hex) and `request_id` in the JSON body.
- Error responses use `ErrorResponse`:

```json
{
  "request_id": "9f8c2a1b...",
  "error": {
    "code": "http_403",
    "message": "Web position write/delete is allowed in Mock Mode only; real Teach Point data is protected.",
    "detail": null
  }
}
```

---

## 2. REST API Endpoints

### System

| Method | Path | Description | Auth / Gate |
| --- | --- | --- | --- |
| `GET` | `/api/v1/health` | Service liveness, driver, connection/stale flags, WS client count, uptime | Localhost / CORS allowlist |
| `GET` | `/api/v1/system/info` | App version, read-only status, SDK/controller versions, URDF name, multi-user readiness metadata | Localhost / CORS allowlist |

### Robot & Digital Twin

| Method | Path | Description | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/v1/robot/status` | Full `RobotStateCache` snapshot (`joints_deg`, `tcp_mm_deg`, `flange_pose_mm_deg`, states, errors, diagnostics, MCP pending/history, `cache_disclaimer`) | Never triggers direct SDK RPC |
| `GET` | `/api/v1/robot/joints` | Six joint positions (`j1`..`j6`) in `degrees` and `radians` | `null` when disconnected or stale |
| `GET` | `/api/v1/robot/tcp` | `tcp_mm_deg`, `tool_id`, `workobject_id`, `tool_offset_mm_deg`, `wobj_offset_mm_deg`, `euler_convention_verified: false` | `null` in Mock mode or when stale |
| `GET` | `/api/v1/robot/flange` | SDK `flange_cur_pos` (when available) + URDF FK `fk_flange_pose_mm_deg` (`+Z 0.099 m` on `wrist3_link`) | Includes `fk_provenance` |
| `GET` | `/api/v1/robot/diagnostics` | Controller error codes, E-stop/collision/safety stop flags, `host_freshness`, `controller_freshness`, `diagnostics` | Software diagnostics are not safety-rated |
| `GET` | `/api/v1/robot/description` | URDF/STL Digital Twin metadata (`joint_names`, `joint_order`, limits, visual origins, `/assets/...` mesh URLs) | Read by Phase 2.5 Three.js frontend |
| `POST` | `/api/v1/robot/connect` | Centralized single-connection open via `HeadlessTelemetryService` | **Localhost only**; returns `503` if unreachable |
| `POST` | `/api/v1/robot/disconnect` | Centralized disconnect and cache update | **Localhost only** |

### Telemetry

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/telemetry/latest` | Latest cached telemetry snapshot (`RobotStatusResponse`) |
| `GET` | `/api/v1/telemetry/performance` | `configured_telemetry_hz`, `effective_poll_hz`, `rate_degraded`, `sample_rate_hz`, `read_duration_ms`, `skipped_polls`, `telemetry_source`, `ws_client_count`, `ws_broadcast_rate_hz`, `ws_dropped_messages` |

### Teach Point (Positions)

| Method | Path | Description | Safety Guard |
| --- | --- | --- | --- |
| `GET` | `/api/v1/positions` | List saved positions (`?driver=mock\|fairino` optional filter) | Reuses `PositionManager` |
| `GET` | `/api/v1/positions/{position_id}` | Inspect position by `name` (case-insensitive) or 0-based index | Returns `404` if missing |
| `POST` | `/api/v1/positions` | Capture snapshot (`{"name": "...", "overwrite": false}`) | **Mock Mode + Localhost only** (`403` in `fairino` mode or if overwriting a `fairino` point) |
| `DELETE` | `/api/v1/positions/{position_id}` | Delete local mock snapshot | **Mock Mode + Localhost only** (`403` if `driver != 'mock'`) |

### Scoped Static URDF/STL Assets

- `/assets/fairino_description/urdf/*` → `assets/fairino_description/urdf` (`html=False`)
- `/assets/fairino_description/meshes/*` → `assets/fairino_description/meshes` (`html=False`)
- Project root, `config/`, `.runtime/`, and `third_party/` are **not** exposed.

---

## 3. WebSocket Live Telemetry (`/ws/v1/telemetry`)

- **On connect:** Server immediately sends the current `RobotStateCache` snapshot as a `telemetry` message.
- **Broadcast flow:** `SDK -> RobotService -> HeadlessTelemetryService -> RobotStateCache -> TelemetryConnectionManager (maxsize=1 per client) -> Web Clients`.
- **Inbound messages:**
  - `"ping"` or `{"type": "ping"}` → server replies with `heartbeat`.
  - Any motion/control command → server replies with `type: "error"` (`"WebSocket is read-only in Phase 2.4; motion or control commands are forbidden."`).

### Message Schema (`schema_version = "1.0"`)

```json
{
  "schema_version": "1.0",
  "type": "telemetry | heartbeat | error",
  "timestamp_utc": "2026-11-27T03:43:25.123456+00:00",
  "sequence": 42,
  "data": {
    "connected": true,
    "stale": false,
    "driver": "mock",
    "joints_deg": [0.0, -30.0, 60.0, 0.0, 45.0, 0.0],
    "tcp_mm_deg": null,
    "flange_pose_mm_deg": null,
    "host_freshness": "fresh",
    "controller_freshness": "not applicable (mock)",
    "data_age_sec": 0.012
  },
  "detail": null
}
```

---

## 4. Coordinate & Unit Conventions for Phase 2.5 (Three.js / React)

1. **Joints (`j1`..`j6`)**:
   - API `joints_deg` is in **degrees**; URDF/Three.js joint rotations require **radians** (`joints_rad` is also provided on `/api/v1/robot/joints`).
   - Exact chain order from `fairino5_v6.urdf`: `base_link -> shoulder_link (j1) -> upperarm_link (j2) -> forearm_link (j3) -> wrist1_link (j4) -> wrist2_link (j5) -> wrist3_link (j6)`.
2. **Cartesian & STL Scale**:
   - STL meshes in `assets/fairino_description/meshes/fairino5_v6/*.STL` are already in **metres** (`scale = [1, 1, 1]`).
   - SDK `tcp_mm_deg` and `flange_pose_mm_deg` positions `[x, y, z]` are in **millimetres** (`* 0.001` → metres) and orientations `[rx, ry, rz]` are in **degrees**.
   - **Coordinate System**: URDF `base_link` is right-handed **Z-up**; Three.js scenes default to **Y-up**, so Phase 2.5 should rotate the robot root group by `-90°` around X (`rotation.x = -Math.PI / 2`) or configure Three.js camera `up.set(0, 0, 1)`.
   - **Euler Limitation**: `euler_convention_verified` is `false`; Three.js should not render SDK TCP orientation axes as authoritative until verified against a stationary physical robot.

---

## 5. Phase 3.1 / 3.2 / 3.3 Motion Control Endpoints (Mock + Gated Supervised MoveJ, Joint Jog & Teach Replay)

> **Security & Safety Gate:** All mutating `/api/v1/motion/*` endpoints require localhost origin (`127.0.0.1` / `::1`) AND either `driver == 'mock'` OR explicit opt-in (`read_only: false`, plus `motion.physical_movej_enabled: true` for `move_j`/`stop` and `motion.physical_jog_enabled: true` for `jog`). Unless opted in and verified stationary, any physical motion or `Stop` call returns HTTP `403 Forbidden` (`error.code = "physical_motion_blocked"`). Commands are never auto-approved or auto-retried, and `MoveL` / Cartesian Jog / `RobotEnable` / `ResetAllError` / `Gripper` remain locked.

| Method | Endpoint | Purpose | Locked Read-Only Fairino Behavior |
| --- | --- | --- | --- |
| `GET` | `/api/v1/motion/capabilities` | Report driver, caps (`max_step_deg`, `max_teach_step_deg`, `max_jog_step_deg`, `max_speed_pct`), `physical_jog_enabled`, `stationary_verified`, `euler_convention_verified`, `euler_check_note`, controller soft limits, and `blocked_reasons` | `200 OK` (`physical_motion_enabled: false`, `physical_jog_enabled: false`, `read_only: true`) |
| `GET` | `/api/v1/motion/status` | Return active command, last command, history, and capabilities | `200 OK` |
| `GET` | `/api/v1/motion/commands` | List active + bounded history of motion commands | `200 OK` |
| `GET` | `/api/v1/motion/commands/{command_id}` | Inspect single motion command, interlock checks, and state transitions | `200 OK` or `404` |
| `POST` | `/api/v1/motion/verify-stationary` | Read CNDE `frame_cnt` liveliness, `GetJointSoftLimitDeg(1)`, `GetForwardKin`, compute `euler_check` (`extrinsic_xyz` vs `intrinsic_zyx`), and dry-fire out-of-band TCP 8080 `StopMove` while stationary | `200 OK` (non-moving probe; works in read-only too) |
| `POST` | `/api/v1/motion/requests` | Queue `pending` request for `move_j` (capped by `max_step_deg`, or `max_teach_step_deg` when `command_source == "teach_point"` with matching `source_position_driver`) or `jog` (joint frame only, capped by `max_jog_step_deg` <= `5.0°`) | `403` (`physical_motion_blocked`) until opted in |
| `POST` | `/api/v1/motion/requests/{command_id}/approve` | Local approval moving `pending -> approved -> executing` using bounded XML-RPC `MoveJ(blendT=0.0)` or Joint `StartJOG(ref=0)` | `403` until opted in |
| `POST` | `/api/v1/motion/requests/{command_id}/reject` | Explicitly reject a `pending` request | `403` until opted in |
| `POST` | `/api/v1/motion/requests/{command_id}/cancel` | Cancel an unexecuted `pending`/`approved` request | `403` until opted in |
| `POST` | `/api/v1/motion/stop` | Immediate out-of-band TCP port `8080` `StopMove` bypassing `RobotService.RLock` (NOT a physical Emergency Stop) | `403` until opted in |

### 11-State Motion Lifecycle
`pending`, `approved`, `rejected`, `expired`, `executing`, `completed`, `failed`, `cancelled`, `stop_requested`, `stopped`, `execution_unknown`.

- Returning `sdk_return_code == 0` transitions only to `executing` (`actual_completion_state = "in_progress"`). Completion (`completed`) requires fresh observed telemetry confirming `robot_state == "stopped"` and `motion_complete == true` with zero fault codes.
- Disconnect or execution timeout transitions active commands to `execution_unknown` (`actual_completion_state = "unknown"`). Commands never auto-resume upon reconnect.

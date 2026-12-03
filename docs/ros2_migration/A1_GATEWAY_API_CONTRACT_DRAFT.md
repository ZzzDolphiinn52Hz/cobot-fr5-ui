# A1.6 — Gateway API Contract

**DRAFT — PENDING JOINT REVIEW WITH R1**. Toàn bộ contract dùng cho trao đổi A4/R1 và fake fixtures. Endpoint, auth profile và numeric limits chưa được phê duyệt triển khai hoặc expose.

| Method / path | Scope dự kiến | Contract |
| --- | --- | --- |
| GET `/api/v1/health` | health | Service liveness, gateway boot ID, readiness riêng, degraded reasons. |
| GET `/api/v1/capabilities` | read | Model/map fingerprint, supported operations và limits, software stop evidence, frame registry, feedback source. |
| GET `/api/v1/robot/state` | read | Actual state, health, optional pose/F/T/gripper/fault, freshness. |
| GET `/api/v1/robot/joints` | read | Joint names, position and optional velocity/effort, units, source stamp. |
| GET `/api/v1/control/session` | read/control scope | Own session/lease summary, mode, owner status and expiry, reconcile-required bit. Read does not grant lease. |
| POST `/api/v1/motion/plans` | plan | Typed goal, scene/mapping, command ID; 202 accepted for planning, plan ID. No execution side effect. |
| GET `/api/v1/motion/plans/{plan_id}` | plan | Accepted/generated/rejected/expired; generated plan has immutable revision/hash, start state fingerprint, scene revision, expiry. Bounded trajectory projection optional. |
| POST `/api/v1/motion/executions` | execute | Plan ID/revision, command ID, scoped operator authorization binding, session/lease, idempotency key. 202 accepted means receipt only. |
| GET `/api/v1/motion/executions/{execution_id}` | reconcile/read | Lifecycle, result, observed motion, provenance. If receipt was lost, R1 must finalize authenticated lookup by client command ID (query on resource collection or dedicated lookup). |
| POST `/api/v1/motion/executions/{execution_id}/cancel` | cancel | Correlated, repeat-safe request. Returned cancel acceptance is not stop evidence. |
| POST `/api/v1/motion/stop` | stop | Independent high-priority software stop for authorized robot scope, correlated request, local feedback confirms later. |
| GET `/api/v1/vision/objects` | vision/read | Versioned detections frame, age, confidence, calibration reference; disabled capability until Track B/C opt in. |
| GET `/api/v1/vision/calibration` | vision/read | Version/fingerprint, frame transform provenance, timestamp and validity. |
| WS `/ws/v1/telemetry` | read | Actual snapshots, seq, epoch, gaps trigger REST resync. Keep latest and bound queue. |
| WS `/ws/v1/events` | events | Plan/motion/control lifecycle events; bounded reconnect cursor or explicit resync. Observational only. |

Lease issuance, renewal, revocation and approval credential format require joint design. Draft extension may use dedicated session/lease resources or administrative owner activation. No lease created from reconnect or GET. Scope authorization verifies caller identity, intended audience, robot, session/lease, action, plan hash, command, expiry and anti-replay. STOP uses its own explicitly authorized path and is not contingent on ordinary execute lease ownership.

## Envelope, units và freshness

```text
Envelope = {schema_version, request_id, gateway_id, gateway_boot_id,
            robot_id, driver_id, timestamp_utc, data}
StateVersion = {source_sequence, source_stamp, gateway_observed_at_utc,
                data_age_ms, freshness: fresh|stale|unknown, source}
RobotProfile = {robot_model_id, model_fingerprint, joint_map_version,
                joint_names, base_frame_id, flange_frame_id, tcp_frame_id}
JointSample = {state_version, joint_names, position_rad, velocity_rad_s?}
Pose = {frame_id, child_frame_id, position_m: [x,y,z],
        quaternion_xyzw: [x,y,z,w], transform_stamp}
ExecutionRequest = {command_id, plan_id, plan_revision, session_id,
                    lease_id, approval_reference, idempotency_key}
Error = {code, safe_message, request_id, command_id?, retry_class}
```

Illustrative data models, all IDs opaque strings. `request_id` traces a call, `command_id` identifies intent across calls, `plan_id` identifies planned artifact and `execution_id` correlates the job and controller goal. `session_id` scopes authentication/control epoch and `lease_id` grants execution ownership only with matching mode and robot. UTC RFC3339 timestamps for logs. Gateway monotonic clock enforces TTL, leases, freshness and duration within epoch; clock skew and source/receive time must be distinguishable. Expirations carry `expires_at_utc` and relative remaining time without treating a remote timestamp as a local monotonic clock. For missing/invalid data use explicit null + quality; source timestamp format/clock declared. Frame identity, finite arrays, joint count/order and normalized quaternion mandatory where applicable. Plan/change feedback never substitutes actual telemetry.

## Lifecycle, responses và idempotency

- Planning `plan_accepted → plan_generated | plan_rejected | expired`. `execution_authorized` represents verified permission to submit this specific plan. It does not mark a controller goal active.
- Execution `execution_accepted → robot_moving → execution_completed` covers normal observation; movement may be unobserved between samples. Other states include `cancellation_requested`, `cancelled`, `failed`, `execution_outcome_unknown`. `robot_stopped` is separate timestamped physical observation with freshness and source. Cancelled or HTTP 200 does not alone imply stopped. Success requires correlated controller result and evidence defined with R1.
- Atomic idempotency record keyed by caller scope, robot and key, bound to canonical request hash and command ID. Same key/same hash returns original receipt without new dispatch; mismatch 409. Store receipt before dispatch and reconcile ambiguous handoff by correlated controller goal/state. Gateway crash without durable state keeps inhibit; never re-dispatch by repeating old command. Query-only reconciliation across restart, reboot/session generation invalidates approvals and leases.
- Suggested status/error map: 401 `UNAUTHENTICATED`, 403 `FORBIDDEN/LEASE_REQUIRED`, 404 `NOT_FOUND`, 409 `WRONG_ROBOT/STALE_STATE/START_STATE_MISMATCH/SCENE_CHANGED/BUSY/IDEMPOTENCY_CONFLICT/OUTCOME_UNKNOWN`, 410 `PLAN_EXPIRED`, 422 `UNSUPPORTED_CAPABILITY/SCHEMA_MISMATCH/JOINT_MAP_MISMATCH/UNIT_MISMATCH/INVALID_FRAME`, 429 `RATE_LIMITED`, 503 `GATEWAY_NOT_READY`. Exact HTTP mapping subject to review. Write timeout → local unknown, then reconcile using IDs; no automatic execution retry.

## M1 implementation profile - contract v0.1

M1 reads `GET /api/v1/health`, `GET /api/v1/capabilities`, `GET /api/v1/robot/state` and `WS /ws/v1/telemetry`. REST and WebSocket use the same bearer token from `TELEKIN_GATEWAY_TOKEN` on the backend. The token must never be placed in a URL or frontend configuration. The Gateway must return telemetry=true, planning=false and execution=false, hardware_mode=fake and robot_id=fr5_primary. Telemetry uses schema_version 0.1, a session_id, monotonically increasing sequence, UTC timestamp, connected/stale flags, robot_state and six named joints j1..j6 in radians. TeleKin orders joints by name and converts radians to degrees at the adapter boundary. Duplicate or older sequence numbers do not refresh telemetry. Invalid frames or a dropped WebSocket mark the connection unavailable.

Windows configuration: copy the existing local robot config and select `driver: ros2`; set `ros2.gateway_url` to the Gateway HTTP(S) origin and optionally `ros2.robot_id`. Set `$env:TELEKIN_GATEWAY_TOKEN` in the backend process environment before launch. The supplied example is a loopback placeholder; use the actual Jetson address locally. Restart the backend after changes. M1 rejects non-fake hardware modes and exposes no planning or execution.

Verification: automated Fake Gateway exercised authenticated REST and WebSocket, radian conversion through RobotService and state cache, stale/disconnect and read-only API gate. Live Jetson connectivity and visual Digital Twin acceptance remain outstanding.

# Project Evolution & Phase History — TeleKin Robotics

> **Purpose:** This document serves as the authoritative chronological record of TeleKin Robotics across all development phases, safety hardening tracks, and ROS 2 / Vision integration milestones. It preserves the engineering provenance, verification evidence, and known limitations that would otherwise only exist in pre-migration Git commit logs.

---

## Evolution Overview

```mermaid
flowchart LR
    P1["Phase 1–2.3<br/>Core & Kinematics"] --> P2["Phase 2.4–2.5<br/>FastAPI + 3D Web HMI"]
    P2 --> P3["Phase 3.1–3.4<br/>Supervised Motion & Teach Action"]
    P3 --> P4["Phase 4–4.2.2<br/>AI/MCP, Approval & Devmate"]
    P4 --> TA["Track A (A1–A3)<br/>Ownership & STOP Hardening"]
    TA --> M1["M1–M2<br/>ROS 2 Telemetry & Motion"]
    M1 --> M3["M3–M4.2b<br/>Vision & Pick-and-Place Tasks"]
    M3 --> ENT["v0.6.0<br/>Connector UI & Enterprise Repo"]
```

---

## Phase 1 – 2.3: Core Abstraction, Kinematics & Initial Prototype

### Objectives & Architectural Changes
- Defined the driver abstraction layer (`interfaces/robot_interface.py`) separating controller communication from application services.
- Implemented `MockDriver` (zero-hardware simulation) and `FairinoSDKDriver` (read-only telemetry baseline over XML-RPC and CNDE).
- Built core services: `RobotService`, `PositionManager` (Teach Points), and `LocalBridge` for local MCP tool access.
- Implemented URDF/STL forward kinematics (`fr5_kinematics.py`, relocated to `backend/fr5_kinematics.py` in v0.6.0), FK-vs-SDK pose verification, `JointInterpolator`, and `TrailBuffer`.
- Built an initial PySide6/Qt desktop HMI prototype with an OpenGL viewport.

### Verification & Lifecycle Note
- Verified with 37/37 Python tests (including fake SDK & offscreen tests).
- **Retired in v0.6.0:** The PySide6 desktop GUI (`frontend/`, `main.py`) was superseded by the React Web HMI and removed during Enterprise migration while preserving `fr5_kinematics.py` and its unit tests.

---

## Phase 2.4 – 2.5: Headless Web Backend & React 3D Digital Twin HMI

### Objectives & Architectural Changes
- **Phase 2.4 (FastAPI Backend):** Introduced headless FastAPI REST + WebSocket server (`web_api/`), single serialized SDK worker (`backend/telemetry_service.py`), thread-safe `RobotStateCache`, static URDF/STL serving, and multi-client WebSocket telemetry broadcasting.
- **Phase 2.5 (React/Three.js Web HMI):** Built the modern SPA (`web_frontend/`) with persistent Three.js Digital Twin (`RobotScene.tsx`, `RobotModel.tsx`, `RobotKinematics.ts`, `Workbench.tsx`, `TCPTrail.tsx`), self-hosted WOFF2 fonts, Dashboard, Teach Points, Settings, and single-process production SPA serving from FastAPI.
- **Phase 2.6 (Multi-User Auth & RBAC):** Explicitly **deferred** by Project Owner decision; localhost loopback binding remains enforced.

### Verification
- Python 48/48, Vitest 16/16, TypeScript/ESLint/Vite production build, multi-client WebSocket mock benchmark, and headless Chrome smoke check.

---

## Phase 3.1 – 3.4: Supervised Motion Control, Gripper, F/T Sensor & Teach Action

### Objectives & Architectural Changes
- **Phase 3.1 (Motion Foundation):** Implemented `MotionManager` (`backend/motion_manager.py`) with an 11-state command lifecycle, TTL + `command_id` approval, interlocks, and simulated MoveJ on `MockDriver`.
- **Phase 3.2 (Supervised MoveJ & Out-of-Band STOP):** Added opt-in supervised physical MoveJ, stationary verification, CNDE/soft-limit validation, and out-of-band software `StopMove()` on a separate SDK socket.
- **Phase 3.3 (Jog & Teach Replay):** Added supervised Joint Jog, cross-driver safety lock on Teach Point replay (preventing mock points from executing on live hardware), and Euler convention verification.
- **Phase 3.4 (Full Motion Unlock & No-Code Teach Action):** Added MoveL, Cartesian Jog, servo enable/reset controls, ELGPS40-100 gripper (ID 2), 6-axis Force/Torque sensor telemetry (`ForceSensorPanel.tsx`), Hand-Guide (Drag Teach), `ActionRunner` (`backend/action_manager.py`), no-code **Teach Action** (`TeachAction.tsx`) with 3D ghost simulation, and the **Kinetic Spectrum** visual design system (`docs/guides/BRANDING.md`).

### Verification
- Python 67/67, Vitest 18/18, full typecheck/lint/build.
- Project Owner confirmed live operation of MoveJ, StopMove, Phase 3.4 gripper/F/T/Teach Action on physical FR5 hardware.

---

## Phase 4 – 4.2.2: AI / MCP Copilot, Approval Hardening & Enterprise Readiness

### Objectives & Architectural Changes
- **Phase 4 (AI / MCP Copilot):** Added `backend/ai_assistant.py`, `web_api/routes/ai.py`, `AIMCP.tsx`, LLM tool calling, 3D trajectory preview, and REST-backed MCP stdio tools (`mcp_server/robot_tools.py`).
- **Phase 4.1 (Approval & Feedback Hardening):** Introduced `backend/plan_approval.py` enforcing TTL-bound, single-use, session-bound snapshot approvals (**Approve & Run** required for all internal AI and external MCP plans). Hardened software STOP confirmation via joint feedback and reconciled gripper motion completion between SDK pass-through and CNDE.
- **Phase 4.2.1 (Reproducible Windows Environment):** Standardized Windows 10/11 x64 setup via `environment.json`, split pinned lockfiles (`requirements-runtime.lock.txt`, `requirements-dev.lock.txt` including `python-mbedtls`), `deployment/setup_dev.ps1`, and `deployment/check_environment.ps1`.
- **Phase 4.2.2 (Bosch Devmate Enterprise AI):** Built unified HTTPX transport (`backend/ai_transport.py`) adding **Bosch Devmate** alongside Gemini, OpenAI/Ollama, and Offline Demo. Added explicit corporate proxy configuration, Windows OS certificate trust (`truststore`), independent chat and synthetic tool-call round-trip diagnostics, provider/URL-scoped credential storage, and log/error secret redaction.

### Verification & Open Items
- Phase 4.1: Python 81/81, Vitest 23/23. Hardware acceptance for Phase 4.1 STOP/gripper reconciliation remained open as a separate hardware sign-off.
- Phase 4.2.1: Verified clean reproducible install on isolated directories with spaces (`pip check` clean).
- Phase 4.2.2: Python 91/91, Vitest 19/19; verified synthetic completions, proxy 407, TLS rejection, and live HTTP 401 rejection against Devmate via corporate proxy + OS trust. Full authorized-PAT corporate acceptance remains a workstation-level verification step.

---

## Track A (A1 – A3): Application Safety Hardening & ROS 2 Preparation (2026-12-03)

### A1 — Architecture Audit & ROS 2 Migration Preparation
- Conducted full architecture, SDK dependency, security, and motion ownership audits.
- Produced Architecture Decision Records (`ADR-001` through `ADR-006`) establishing:
  1. Retain TeleKin's Python application backend (`ADR-001`).
  2. Integrate ROS 2 via a `ROS2Driver` adapter over a restricted Gateway (`ADR-002`, `ADR-004`).
  3. Enforce single command authority and exclusive physical control (`ADR-003`, `ADR-005`).
  4. Maintain a clean two-repository architecture (`telekin-robotics` on Windows + `cobot-fr5-ros2` on Jetson, `ADR-006`).

### A2 — Single Motion Ownership & Execution Lease
- Extended `MotionManager` so a single execution lease spans entire Teach Actions (including `Wait` steps and multi-loop executions), Hand-Guide, and legacy paths.
- Enforced connection epoch tracking and unknown-outcome dispatch blocking.
- Verification: Windows Mock/Fake Python 97/97, Vitest 24/24 PASS.

### A3 — STOP, Cancellation & Failure Hardening
- Decoupled software STOP coordination from blocking motion I/O (observed ~0.06 ms software coordination latency in blocked fake executor test).
- Added dispatch generation invalidation, late-response STOP triggers, fresh-feedback checks before reporting `stopped`, and unknown-outcome motion inhibit requiring explicit operator reconciliation.
- Verification: Windows Mock/Fake Python 113/113, Vitest 24/24 PASS. Physical controller STOP timing and R1 ROS 2 controller semantics remain separate hardware gates.

---

## Milestones M1 – M4.2b: ROS 2 Gateway, Vision & Pick-and-Place Task Control (2026-12-03 → 2026-12-08)

### M1 — ROS 2 Gateway Connectivity (v0.1)
- Implemented read-only `drivers/ros2_driver.py` supporting Gateway v0.1 REST/WebSocket, joint-name ordering, radian-to-degree conversion, staleness detection, and `TELEKIN_GATEWAY_TOKEN` authentication.
- **Live Verification (2026-12-03):** Verified against Jetson Orin Nano Gateway (`GenericSystem`); authenticated telemetry remained fresh and drove the 3D Digital Twin in real time.

### M2 — ROS 2 Motion Control (v0.2)
- Added `backend/ros2_motion.py` and `web_frontend/src/pages/ROS2MotionControl.tsx` for MoveIt 2 planning, 3D ghost trajectory preview, explicit Approve & Execute, status streaming, and cancellation under `MotionManager` lease ownership.
- **Verification:** Windows Fake Gateway targeted tests 35/35 PASS; Jetson Gateway v0.2 fake mode returned valid planned trajectories.

### M3 — Vision Integration (v0.3) & B5 Calibration
- Added `backend/vision_client.py`, `backend/vision_service.py`, REST `/api/v1/vision/objects`, WS `/ws/v1/vision/ws`, `Vision.tsx`, and Digital Twin base-frame object markers (never projecting uncalibrated camera coordinates into robot base frame).
- **Live Verification (2026-12-07):** RealSense D435i B5 physical calibration (`calibration_id: 590e56d2bda06f59`, held-out 3.88 mm RMS / 6.07 mm max error) verified live on GenericSystem.

### M4.1 — Manual Pick & Place Task Control (v0.4)
- Added `backend/task_gateway_client.py`, `backend/task_service.py`, `web_api/routes/tasks.py`, `TaskControl.tsx`, and offline `tests/fake_m4_gateway.py`.
- Supports multi-stage (8- or 9-stage, including Home) task planning, trajectory preview, operator approval, execution monitoring, and cancellation.

### M4.2a — Simulated Vision Registry Task Control (v0.5)
- Added dual-source `VisionClient` supporting `source=simulated` (schema v0.5 with object dimensions, quaternion orientation, state, and revision).
- Gateway resolves pick pose server-side from `object_id`; Digital Twin renders carried/attached objects during transfer and updated placement after release; cancellation retains attachment and blocks new plans until reconciliation.
- **Live Verification (2026-12-07):** Verified end-to-end on Jetson Gateway v0.5 (`GenericSystem`, fake hardware) for plan, approve, execute, transfer attachment, cancel lockout, and restart recovery.

### M4.2b — Live Camera Pick & Place Task Control
- Added `Live camera` source in `TaskControl.tsx` consuming calibrated real-camera detections (`source=real`, schema v0.3).
- Enforced strict gates: fresh snapshot, `calibration_valid=true` with non-empty `calibration_id`, `depth_valid=true`, and `base_position_m` present.
- Solved unstable frame-counter camera `object_id` changes by locking color + 3D `base_position_m` on selection and re-matching within a 10 mm 3D tolerance on both Plan and Execute (rejecting missing or ambiguous candidates with HTTP 409).
- **Live Verification (2026-12-07):** Live-verified on Jetson `GenericSystem` (9-stage plan with workbench collision scene). Real FR5 robot, real gripper grasp, and Z-axis grasp precision (~7.6 mm observed offset) remain outside M4.2b scope.

### Post-M4.2b Maintenance (2026-12-08)
- Hardened FAIRINO CNDE connect reliability, active tool frame reporting, packet counter verification, and UI reconciliation (`99a3cb4`).
- Aligned Digital Twin workbench mounting plate flush with `+X`/`+Y` edges and mirror-corrected live vision marker Y coordinate.

---

## v0.6.0: Multi-Robot Connector UI & Enterprise Migration (2026-12-09)

### Objectives & Architectural Changes
- **Robot Connector UI (`/connector`):** Created `Connector.tsx`, `robotConnectors.ts`, and `RobotVendorLogo.tsx` laying out the product direction for multi-brand robot connectivity (15 cobot/industrial/ROS 2/simulation families with crisp offline SVG brand logos, auto-driver mapping preview, and `robot_config.yaml` generator).
- **Enterprise Hardening:**
  - Reduced repository size from **~244 MB to ~6 MB** (~97.5% reduction) by pruning 11 unused FAIRINO mesh packs and 108 MB of third-party build artifacts/sample scripts while preserving `fairino/Robot.py` and `fairino5_v6`.
  - Retired legacy PySide6 desktop code (`frontend/`, `main.py`) after cleanly migrating `fr5_kinematics.py` to `backend/fr5_kinematics.py`.
  - Removed tracked `config/*.local.yaml` files and replaced them with safe `*.example.yaml` templates.
  - Consolidated 37 scattered Markdown files into a structured Enterprise documentation set with CI workflow and PR template.

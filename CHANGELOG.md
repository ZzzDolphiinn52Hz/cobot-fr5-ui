# Changelog — TeleKin Robotics (`telekin-robotics`)

All notable milestones and changes in the TeleKin Robotics platform are documented in this file.
Because the GitHub Enterprise repository starts with a clean initial commit, this changelog together with [docs/HISTORY.md](docs/HISTORY.md) preserves the complete, auditable evolution from Phase 1 through the Enterprise migration.

---

## [0.6.0] — 2026-12-09 — Multi-Robot Connector UI & Enterprise Repository Restructuring

### Added
- **Robot Connector UI (`/connector`):** Added a full-width multi-robot Connector page positioned directly before Settings in the sidebar, supporting 15 robotics platforms (FAIRINO, Universal Robots, KUKA, ABB, ROS 2 / MoveIt 2, FANUC, Doosan, Dobot, Techman, Franka, UFACTORY, Yaskawa, Kinova, AUBO, TeleKin Virtual).
- **Offline Vendor Brand Logos (`RobotVendorLogo.tsx`):** Self-contained vector SVG logos for all 15 robot vendors (no external CDN dependency), paired with minimal brand selection tiles, automatic driver resolution preview, and `robot_config.yaml` binding preview.
- **Enterprise Repository Infrastructure:** Added `.github/workflows/ci.yml`, `.github/PULL_REQUEST_TEMPLATE.md`, `.gitattributes`, `CONTRIBUTING.md`, `third_party/THIRD_PARTY_NOTICES.md`, `ADR-007-multi-robot-connector-architecture.md`, and consolidated `docs/HISTORY.md`, `docs/ROADMAP.md`, and `docs/verification/`.
- **Safe Local Config Templates:** Added `config/robot_config.local.example.yaml`, `config/saved_positions.example.yaml`, and `config/saved_actions.example.yaml`.

### Changed
- **Decoupled Kinematics:** Moved `fr5_kinematics.py` from legacy `frontend/` to `backend/fr5_kinematics.py` and updated all backend, driver, and test imports.
- **Unified Product Branding:** Standardized project metadata in `environment.json`, `web_frontend/package.json`, and documentation to `telekin-robotics` / TeleKin Robotics.
- **Documentation Hierarchy:** Consolidated 37 scattered Markdown files into a structured `docs/` tree (`architecture/`, `guides/`, `verification/`, `HISTORY.md`, `ROADMAP.md`), leaving only `README.md`, `CHANGELOG.md`, and `CONTRIBUTING.md` at repository root.

### Removed
- **Legacy Desktop Qt HMI:** Retired `frontend/` (PySide6 desktop UI), `main.py`, `tests/test_ui.py`, Qt smoke tests in `tests/test_phase_2_3.py`, and heavy Qt packages (`PySide6`, `pyqtgraph`, `PyOpenGL`) from `requirements-dev*.txt`.
- **~238 MB of Unused Vendor/Asset Bloat:** Pruned 11 unused FAIRINO URDF/STL/DAE model directories (retaining `fairino5_v6`, ~2.8 MB) and removed compiled `.pyd/.obj/.lib` build artifacts, 175 vendor sample scripts, `.log` files, and `.idea/` from `third_party/windows/` (retaining `fairino/Robot.py`, ~746 KB).
- **Dead Frontend Code:** Removed unreferenced components (`DiagnosticsPanel.tsx`, `StatusCards.tsx`, `JointHistoryChart.tsx`, `Gripper.tsx`).
- **Tracked Local Configs & Personal Links:** Untracked `config/*.local.yaml` files from Git index and removed personal GitHub clone URLs from documentation.

---

## [0.5.0] — 2026-12-03 → 2026-12-08 — Track A Hardening & ROS 2 / Vision Task Control (A1–A3, M1–M4.2b)

### Added
- **Track A1 (Architecture & ROS 2 Migration Prep):** Established ADRs (`ADR-001`–`ADR-006`) for retaining the application backend, adopting a restricted ROS 2 Gateway, single command authority, exclusive physical control, and two-repository boundaries (`telekin-robotics` + `cobot-fr5-ros2`).
- **Track A2 (Execution Ownership):** Enforced single in-process `MotionManager` lease spanning full Teach Actions (including `Wait` steps and loops), Hand-Guide, legacy paths, and connection epoch invalidation.
- **Track A3 (STOP & Failure Hardening):** Coordinated out-of-band software STOP outside blocking motion I/O, dispatch generation invalidation, late-response STOP, unknown-outcome motion inhibit, and explicit reconciliation.
- **M1 (ROS 2 Gateway Telemetry):** Added read-only `ROS2Driver` for Gateway v0.1 REST/WebSocket with joint-name ordering, radian-to-degree conversion, freshness checks, and Bearer token authentication.
- **M2 (ROS 2 Motion Control):** Added fake-hardware planning, ghost trajectory preview, explicit Approve & Execute, status streaming, and cancellation (`ROS2MotionControl.tsx`, `backend/ros2_motion.py`).
- **M3 (Vision Integration):** Added `VisionClient`, `VisionService`, `/api/v1/vision/objects`, `/ws/v1/vision/ws`, `Vision.tsx`, and calibrated `base_position_m` markers in the 3D Digital Twin. Live B5 calibration verified on GenericSystem (2026-12-07).
- **M4.1 / M4.2a / M4.2b (Task Control — Pick & Place):**
  - M4.1: Manual Pick & Place task planning, preview, approval, 8/9-stage execution, and cancel (`TaskControl.tsx`, `backend/task_service.py`, `tests/fake_m4_gateway.py`).
  - M4.2a: Simulated Vision Registry (`source=simulated`, Gateway schema v0.5) with server-resolved pick pose, object attachment rendering in Digital Twin, and revision staleness invalidation.
  - M4.2b: Live Camera Task Control (`source=live`) with calibration/depth/freshness gates and color + 3D position re-matching (10 mm tolerance) across unstable frame-counter object IDs.

### Fixed
- **FAIRINO CNDE Hardening:** Hardened CNDE connection handling, active tool frame synchronization, packet counter tracking, and UI reconciliation.
- **Digital Twin Geometry:** Flush-aligned mounting plate with workbench `+X`/`+Y` edges and mirror-corrected live vision marker Y coordinate.

---

## [0.4.0] — 2026-11 → 2026-12-03 — AI / MCP Copilot, Approval Hardening & Enterprise AI (Phase 4 – 4.2.2)

### Added
- **Phase 4 (AI / MCP Copilot):** Added `backend/ai_assistant.py`, `web_api/routes/ai.py`, `AIMCP.tsx`, LLM function calling, 3D plan preview, and REST-backed MCP stdio tools (`mcp_server/robot_tools.py`).
- **Phase 4.1 (Approval & Feedback Hardening):** Implemented TTL-bound, one-time snapshot approval (`backend/plan_approval.py`) requiring explicit **Approve & Run** for all AI/MCP plans, improved STOP feedback, and reconciled gripper position readbacks between SDK pass-through and CNDE.
- **Phase 4.2.1 (Reproducible Dev Environment):** Created `environment.json`, split `requirements-runtime*.txt` and `requirements-dev*.txt` lockfiles (including `python-mbedtls`), and automated Windows provisioning (`deployment/setup_dev.ps1`, `deployment/check_environment.ps1`).
- **Phase 4.2.2 (Bosch Devmate Enterprise AI):** Added unified HTTPX transport (`backend/ai_transport.py`) with Bosch Devmate provider support, explicit corporate proxy configuration, Windows OS certificate trust (`truststore`), independent chat & tool-call verification, and credential redaction.

---

## [0.3.0] — Supervised Motion Control, Gripper, F/T Sensor & Teach Action (Phase 3.1 – 3.4)

### Added
- **Phase 3.1:** `MotionManager` with 11-state command lifecycle, TTL + `command_id` approval, safety interlocks, and Mock MoveJ simulation.
- **Phase 3.2:** Supervised physical MoveJ, stationary verification, CNDE/soft-limit validation, and out-of-band `StopMove()`.
- **Phase 3.3:** Supervised Joint Jog, driver-provenance Teach Point replay guard, and Euler convention verification.
- **Phase 3.4:** MoveL, Cartesian Jog, servo/reset controls, ELGPS40-100 gripper (ID 2), 6-axis Force/Torque sensor telemetry (`ForceSensorPanel.tsx`), Hand-Guide (Drag Teach), `ActionRunner` (`backend/action_manager.py`), no-code Teach Action (`TeachAction.tsx`) with 3D simulation, and Kinetic Spectrum UI redesign.

---

## [0.2.0] — Headless Web Backend & React 3D Digital Twin HMI (Phase 2.4 – 2.5)

### Added
- **Phase 2.4:** Headless FastAPI server (`web_api/`), shared serialized SDK worker, `RobotStateCache`, read-only WebSocket telemetry broadcasting, URDF/STL asset serving, and LocalBridge MCP reuse.
- **Phase 2.5:** React 18 + TypeScript + Three.js Web HMI (`web_frontend/`), persistent 3D Digital Twin viewport, Teach Points, Settings, self-hosted fonts, and production SPA serving from FastAPI.
- *(Note: Phase 2.6 Multi-User Auth / RBAC remains deferred by Project Owner decision.)*

---

## [0.1.0] — Foundation & Initial Desktop Prototype (Phase 1 – 2.3)

### Added
- Initial `RobotInterface`, `MockDriver`, `FairinoSDKDriver`, `RobotService`, `PositionManager`, `LocalBridge`, and URDF/STL forward kinematics (`fr5_kinematics.py`).
- Initial PySide6/Qt desktop HMI prototype with OpenGL robot viewport *(retired in v0.6.0 in favor of the Web HMI)*.

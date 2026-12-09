# TeleKin Robotics — Master Roadmap

> **Scope:** Coordinated roadmap across `telekin-robotics` (Windows Web HMI, Application Backend, AI/MCP) and `cobot-fr5-ros2` (Jetson ROS 2, MoveIt 2, Vision Gateway), plus the new **Multi-Robot Connector** expansion track.
> Historical completed work is tracked in [HISTORY.md](HISTORY.md). Priorities: **P0** critical path, **P1** integration priority, **P2** expansion, **D** deferred.

---

## Track E — Multi-Robot Connector & Driver Ecosystem (New Product Direction)

| Milestone | Owner / Priority | Scope | Exit Criteria |
| --- | --- | --- | --- |
| E1 Connector UI Catalog | UI / Done (v0.6.0) | `/connector` page, 15 robot families, offline SVG vendor logos, auto-driver preview, YAML generator | UI shipped and tested (`connector.test.tsx`) |
| E2 Backend Driver Manager API | Backend / P1 | `POST /api/v1/connector/driver` hot-swap under safe disconnect + `MotionManager` idle check; dynamic URDF loading | Safe driver switching without restarting FastAPI; rejected while motion lease active |
| E3 Universal Robots (`ur_rtde`) | Drivers / P1 | Implement `RobotInterface` over RTDE (500 Hz) + Dashboard Server (`29999`) + UR5e URDF | Read-only telemetry & 3D Digital Twin verified on URSim / UR5e |
| E4 KUKA (`kuka_fri`) & ABB (`abb_egm`) | Drivers / P2 | FRI/EKI and EGM/RWS adapters implementing `RobotInterface` + capability descriptors | Telemetry & supervised motion verified against vendor simulators |
| E5 Vendor Plugin Registry | Platform / P2 | Capability-driven UI adaptation (6/7-DOF, gripper, F/T, freedrive flags read dynamically from active driver) | UI automatically adapts to active driver's declared capabilities |

---

## Track A — Application Hardening

| Phase | Owner / Priority | Status | Acceptance / Blocker |
| --- | --- | --- | --- |
| A1 Architecture & Migration Prep | UI / P0 | Done (Mock/Fake) | ADRs 001–006 complete; joint review with R1 open |
| A2 Motion Ownership | UI / P0 | Software Accepted | Single `MotionManager` lease across full Teach Actions, Wait, loops, Hand-Guide |
| A3 STOP & Failure Hardening | UI + ROS / P0 | Software Accepted | Out-of-band STOP, generation invalidation, unknown-outcome inhibit; physical STOP timing pending |
| A4 Gateway Contract Formalization | UI + ROS / P0 | Active (v0.1–v0.5 PoC) | Shared versioned contract, identity/units/auth/lease/idempotency fixtures; R1 sign-off open |
| A5 RobotInterface Extension | UI / P0 | In Progress | Typed capabilities and explicit unsupported outcomes across drivers |
| A6 ROS2Driver Read-Only Telemetry | UI + ROS / P0 | M1 Verified (GenericSystem) | Identity/units validated, stale/capabilities display, zero write permissions |
| A7 ROS2Driver Planning & Execution | UI + ROS / P0 | M2 Verified (Fake HW) | Plan, approve, execute, cancel, unknown reconciliation; physical writes gated on A8/A9 & R6 |
| A8 Exclusive Driver Mode | UI + ROS / P0 | Pending | No dual authority, lockout on unknown release, no fallback on restart |
| A9 Auth & Authorization (Phase 2.6) | UI + ROS / P0 before physical | Deferred (local loopback) | Authenticated operator/service, scopes, replay protection, auditable lease |
| A10–A11 Digital Twin & Preview | UI / P1 | Implemented (M2–M4.2b) | Live feedback rendering, ghost trajectory preview, object markers |

---

## Track B — Computer Vision (`cobot-fr5-ros2`)

| Phase | Owner / Priority | Status / Next Step |
| --- | --- | --- |
| B1–B4 Perception Foundation | ROS / P1 | Reproducible RealSense D435i capture, depth, and detector baseline |
| B5 Physical Calibration | ROS / P0 for physical | Held-out 3.88 mm RMS / 6.07 mm max verified on GenericSystem (2026-12-07); Z-offset (~7.6 mm) tuning open for real grasp |
| B7 Persistent Object Tracking | ROS / P1 | Stable IDs across frames (currently mitigated on Windows via M4.2b 10 mm color+position re-matching) |
| B8 YOLO / TensorRT | ROS / P2 | Pinned engine benchmarked within Jetson Orin Nano thermal/power budget |
| B9–B11 Base Localization & Contract | ROS + UI / P0–P1 | Time-aligned transforms and versioned perception contract fixtures |

---

## Track R & Track C — ROS 2 Robot & Task Integration

| Workstream | Owner / Priority | Status / Next Step |
| --- | --- | --- |
| R1–R4 Compatibility, MoveIt 2, Gateway | ROS / P0 | Fake/GenericSystem stack running (v0.5); R1 real FR5 controller semantics & cancel verification open |
| M4.1 / M4.2a / M4.2b Task Control | ROS + UI / P1 | Live-verified on GenericSystem (manual, simulated registry v0.5, live calibrated camera) |
| M4.3 Multi-Object Sorting | ROS + UI / P1 | Next: stable IDs, destination registry, sequential multi-object re-validation, batch lease & cancel |
| R6 & Physical Pick & Place | ROS + UI / P0 | Supervised real FR5 + gripper + D435i cell acceptance (requires R1, A8/A9, Z-accuracy check, site sign-off) |

---

## Track D — Edge Deployment

**DEFERRED:** Self-hosting the full stack on Jetson or multi-user production servers awaits resource budgeting, A9 authentication/RBAC, and signed operational security requirements.

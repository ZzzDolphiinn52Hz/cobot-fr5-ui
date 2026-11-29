# Project Status — FAIRINO FR5 Control Center

**Last Updated:** 2026-11-27  
**Current Phase:** Phase 3.3 (Supervised Joint Jog, Teach Point Replay & Stationary Euler Check) Complete — Ready for Operator Hardware Verification

## Phase Summary

| Phase | Scope | Status |
| --- | --- | --- |
| Phase 1–2.5 | Python Core, URDF/STL 3D Digital Twin, FastAPI Backend + WebSocket, React/Three.js Web Frontend (6 HMI routes) | Complete |
| Phase 2.6 | Authentication, RBAC & Multi-user Access Management | Deferred by Project Owner |
| Phase 3.1 | Motion Control Foundation (`FAIRINO_MOTION_API_REFERENCE.md`, `MOTION_CONTROL_ARCHITECTURE.md`, 11-state `MotionManager`, `MockDriver` motion simulation, `/api/v1/motion/*`) | Complete |
| Phase 3.2 | Supervised `MoveJ` & Preemptible Out-of-Band Stop (`TCP 8080` `StopMove`, `_BoundedXMLRPCTransport` non-blocking `MoveJ(blendT=0)`, CNDE `frame_cnt` liveliness, `verify-stationary` endpoint, `max_step_deg` & `max_speed_pct` dual-gated interlocks) | Complete (Real FR5 `MoveJ` + `StopMove` Verified) |
| Phase 3.3 | Supervised Joint Jog (`StartJOG ref=0` / `StopJOG` / `ImmStopJOG`, `<= 5°`), Teach Point `MoveJ` Replay (same-driver provenance & `<= max_teach_step_deg`), Stationary Euler Convention Check (`extrinsic_xyz` vs `intrinsic_zyx` via `compare_fk_vs_sdk_pose`), Web UI (`MotionControl`, `TeachPoints`) | Complete (Python 63/63 + Frontend Vitest Verified; Pending Hardware Acceptance) |

## Safety Constraints Active

- Default config (`config/robot_config.yaml`) remains `read_only: true`, `motion.physical_movej_enabled: false`, and `motion.physical_jog_enabled: false`.
- `MoveL`, Cartesian Jog (`StartJOG ref!=0`), `RobotEnable`, `ResetAllError`, and `Gripper` remain strictly disabled.
- Supervised physical `MoveJ` / `TeachPoint` replay requires explicit `physical_movej_enabled: true`; physical Joint Jog additionally requires `physical_jog_enabled: true`; both require `read_only: false` and per-session `POST /api/v1/motion/verify-stationary`.

## Next Gate

Operator runs Stage A (**Stationary Euler Check** in `READ ONLY`) followed by Stage B (**Supervised Joint Jog `<= 1°–2°`**) and Stage C (**Teach Point `MoveJ` Replay** on `fairino`-captured point within `max_teach_step_deg`) per `PHASE_3_3_REPORT.md` on `192.168.58.2`.

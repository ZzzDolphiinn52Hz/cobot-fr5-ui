# Track A & ROS 2 / Vision Milestones Report (A2–A3, M1–M4.2b)

Consolidated verification record for Track A motion hardening and ROS 2 / Vision integration milestones against both offline Fake Gateways and Jetson Orin Nano `GenericSystem` (fake hardware).

---

## 1. Track A2 + A3 Software Acceptance (2026-12-03)

**Decision:** Mock/Fake software acceptance met; System Architect joint review and physical FR5 STOP timing remain separate open gates.

| Criterion | Evidence | Result |
| --- | --- | --- |
| Full-sequence ownership across Wait, gripper, motion & loops | A2 lease & concurrent-acquisition tests | PASS (in-process) |
| Shared arbitration (manual, legacy, Hand-Guide, AI/MCP) | `MotionManager` lease + approval retention | PASS (Mock/Fake) |
| Connection epoch & dispatch generation invalidation | Stale lease & reconnect tests | PASS (Mock/Fake) |
| Out-of-band STOP not blocked by motion executor | Blocked fake executor test (~0.060 ms software coord) | PASS (Mock/Fake) |
| Fresh feedback required before reporting `stopped` | Stale-feedback & controller-frame checks | PASS (Fake) |
| Unknown outcome inhibits motion until explicit reconcile | Timeout, failed STOP, disconnect & reconcile tests | PASS (Mock/Fake) |
| Regression suite | Python 113/113, Vitest 24/24, typecheck/lint/build | PASS |

---

## 2. ROS 2 Gateway Milestones (M1 – M4.2b)

### M1 — Read-Only Gateway Telemetry (v0.1, 2026-12-03)
- Verified live against Jetson Gateway (`GenericSystem`): Bearer token auth, fresh joint telemetry, joint-name ordering, rad→deg conversion, and live 3D Digital Twin motion.

### M2 — ROS 2 Motion Planning & Execution (v0.2)
- Verified offline with Fake Gateway (35/35 targeted tests) and trajectory planning against Jetson Gateway v0.2 fake mode (ghost preview, Approve & Execute, cancel under `MotionManager` lease).

### M3 — Vision Integration (v0.3) & B5 Calibration (2026-12-07)
- Offline fake vision (`TELEKIN_VISION_MODE=fake`) and live Jetson vision stream verified.
- RealSense D435i B5 calibration (`calibration_id: 590e56d2bda06f59`) achieved **3.88 mm RMS / 6.07 mm max** held-out error and was verified live on GenericSystem. Uncalibrated camera coordinates are never projected into the robot base frame.

### M4.1 & M4.2a — Simulated Vision Pick & Place (v0.4 / v0.5, 2026-12-07)
- **Live Verification on Jetson Gateway v0.5 (`GenericSystem`):**
  1. Gateway startup & auth enforcement (HTTP 401 without token; `schema 0.5`, `source=simulated`, `sim_red_01` at `[0.4, 0.1, 0.2]`, rev 1).
  2. Task Control selection displays server-resolved pick pose with explicit `"Not a physical calibration"` labeling.
  3. 8-stage plan generated strictly from `object_id` + `place_position_m` (client-supplied pick XYZ rejected with HTTP 422).
  4. Approve → Execute moves robot through all stages; `sim_red_01` attaches to gripper during `transfer` and updates Digital Twin placement upon `release`.
  5. Mid-transfer **Cancel** halts execution, preserves `Attached: sim_red_01`, displays `"scene/gripper reconciliation required"`, and locks Plan/Approve until Gateway reset.
- **Scope Limits:** Logic attachment only (no contact physics/grip force), single fixture (`sim_red_01`), identity quaternion orientation, PoC reconciliation via Gateway restart.

### M4.2b — Live Camera Pick & Place (2026-12-07)
- Verified live on GenericSystem (9-stage plan including Home, calibrated `source=live` camera detections, workbench collision scene).
- Implemented local object locking and 3D color + position re-matching (10 mm tolerance) on both Plan and Execute to handle frame-counter-based unstable camera `object_id`s; rejects missing or ambiguous matches with HTTP 409.
- **Not Verified Yet:** Real FR5 robot, real gripper grasp, Z-axis grasp precision (~7.6 mm Z offset observed), M4.3 multi-object sorting, and R6 physical hardware acceptance.

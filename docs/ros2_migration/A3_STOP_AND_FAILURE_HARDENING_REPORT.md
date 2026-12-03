# A3 - STOP and Failure Hardening

Date: 03 Dec 2026. Scope: Windows Mock/Fake only. No FR5 connection or physical motion.

## Architecture

```mermaid
flowchart LR
  UI[Web / approved AI-MCP / Teach Action] --> RS[RobotService]
  RS --> MM[MotionManager short state lock]
  MM --> EX[Blocking executor outside lock]
  STOP[Software STOP] --> AR[ActionRunner stop event]
  AR --> MM
  MM --> OOB[Out-of-band stop transport]
  FB[Fresh robot feedback] --> MM
  MM --> REC[Explicit reconcile API for unknown outcome]
```

Approval still checks all existing interlocks and local operator approval. Once dispatch begins, the state lock is released for driver I/O. STOP increments the execution generation and inhibits new dispatch before calling the out-of-band stop transport. A second STOP request returns promptly while the first transport call is active. The sequence stop event prevents later steps and loops.

A command already in flight is tracked until its response arrives. A late response cannot mark the old generation complete. If it arrives after STOP, a follow-up software STOP is sent before feedback may confirm `stopped`. Transport exceptions, timeout, disconnect and failed STOP latch `execution_unknown`; ownership remains reserved until explicit reconciliation. No automatic retry, resume or driver fallback is performed.

`stopped` requires fresh status acquired after the stop request: a newer Mock status generation or advancing controller frames for a physical driver, plus stopped state and completed motion. SDK return code 0 alone is insufficient. `POST /api/v1/motion/reconcile` uses existing motion-control authorization and rejects a running sequence. It clears an unknown latch only after fresh connected stationary feedback, no reported faults or safety stops, and two advancing controller frames for non-Mock drivers. `GET /api/v1/motion/status` exposes ownership and inhibit state without the lease token.

## Test evidence

- Windows Python regression: **113/113 PASS**, including 16 new A3 Mock/Fake tests.
- New tests cover blocked executor, concurrent STOP, pending cancellation, stale feedback, late response, transport timeout, STOP failure, reconnect with and without disconnect, Hand-Guide reconciliation, API reconciliation and prevention of later sequence steps, and legacy LocalBridge STOP races/cancellation.
- Mock software STOP coordination while executor was blocked: **0.060 ms observed** in the final regression run, threshold 200 ms. This is one local software sample, including Mock stop and status read; it is not controller or physical stopping time.
- Windows frontend: Vitest **24/24 PASS**, typecheck, lint and production build **PASS**.

## Limitations and changed files

An already in-flight transport call may reach the driver after the initial software STOP. The follow-up STOP and unknown-outcome inhibit cover the late response, but physical timing and controller semantics require separate acceptance. This software STOP is **not** a physical Emergency Stop or a safety-rated function. Reconciliation feedback is operational evidence, not a safety certification. No physical tests were run.

Changed: `backend/motion_manager.py`, `backend/robot_service.py`, `backend/action_manager.py`, `web_api/routes/motion.py`, `web_api/schemas.py`, `tests/test_a3_stop.py`, `docs/ros2_migration/A2_EXECUTION_OWNERSHIP_REPORT.md`, `PROJECT_STATUS.md`, `MASTER_ROADMAP.md`, and this report plus the acceptance report.

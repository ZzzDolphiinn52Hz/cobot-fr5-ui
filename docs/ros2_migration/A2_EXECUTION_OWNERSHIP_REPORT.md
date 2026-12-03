# A2 — Execution Ownership

Ngày 03/12/2026. Scope: Windows Mock/Fake only. No FR5 connection or physical motion.

## Architecture

```mermaid
flowchart LR
  Web[Web Manual] --> RS[RobotService]
  AI[AI/MCP approved plan] --> AR[ActionRunner]
  Teach[Teach Action] --> AR
  Guide[Hand-Guide] --> AR
  Legacy[LocalBridge legacy] --> RS
  AR --> RS
  RS --> MM[MotionManager lease + command FSM]
  MM --> D[RobotInterface / Mock or gated SDK]
  STOP[Software STOP] --> MM
```

`MotionManager` now owns one opaque execution lease. `ActionRunner` acquires it before spawning a sequence thread and keeps it through motion, gripper, wait and every loop. The token and connection epoch accompany each command request and approval. Manual and legacy paths cannot dispatch while another path owns execution. Hand-Guide holds a lease until disabled. Existing local approval and AI/MCP proposal checks remain in place. MotionManager status records owner, epoch and inhibit state without exposing the token. The REST response schema exposes this status in A3.

Lease acquisition/release is atomic under the manager lock. A stale token cannot dispatch or release another owner's lease. Disconnect changes `connection_epoch`; a running sequence fails before its next dispatch. Unknown execution outcome inhibits new motion and keeps ownership. Release requested while a command is still active is deferred until a confirmed terminal transition.

## Evidence

- Windows `.venv\\Scripts\\python.exe -m unittest discover -s tests -p "test_*.py" -q`: **97/97 PASS**.
- New `tests/test_a2_ownership.py`: Wait-step/loop exclusion, concurrent acquisition, stale token, reconnect, Hand-Guide exclusion and unknown-outcome retention: **5/5 PASS**.
- Windows frontend: Vitest **24/24 PASS**, typecheck, lint and production build **PASS**.
- Baseline Vitest failure came from an old welcome-message assertion. The updated assertion checks the current plain-text greeting and absence of raw Markdown. No runtime UI behavior changed.

## Limitations and changed files

This is software arbitration within one application process. It is not a distributed robot ownership mechanism or a safety-rated stop. A3 must address blocked transport, STOP races and reconciliation before further acceptance. No physical testing was performed.

Changed: `backend/motion_manager.py`, `backend/robot_service.py`, `backend/action_manager.py`, `tests/test_a2_ownership.py`, `web_frontend/src/tests/uiAndPages.test.tsx`, `PROJECT_STATUS.md`, `MASTER_ROADMAP.md`.

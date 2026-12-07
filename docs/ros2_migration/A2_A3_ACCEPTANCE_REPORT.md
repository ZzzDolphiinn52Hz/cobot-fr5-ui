# A2 + A3 Software Acceptance

Date: 03 Dec 2026. Decision: **Mock/Fake software acceptance met; System Architect joint review pending.** No physical FR5 acceptance is claimed.

| Criterion | Evidence | Result |
| --- | --- | --- |
| Full-sequence ownership through Wait, gripper, motion and loops | A2 lease and deterministic Wait/concurrent-acquisition tests | PASS, in-process |
| Manual, legacy, Hand-Guide and approved AI/MCP arbitration | Shared MotionManager lease; proposal and operator approval retained | PASS, Mock/Fake |
| Stale lease and reconnect | Connection epoch plus dispatch generation tests | PASS, Mock/Fake |
| STOP not blocked by motion executor | Blocked Fake executor test; observed 0.060 ms software coordination | PASS, Mock/Fake |
| No later sequence step after STOP | In-flight and Wait cancellation tests | PASS |
| Fresh feedback before `stopped` | Stale-feedback test; Mock status generation and controller-frame checks | PASS, Fake |
| Unknown outcome inhibits motion until explicit reconciliation | Timeout, failed STOP, disconnect and reconcile tests | PASS, Mock/Fake |
| Existing regression | Windows Python 113/113; Vitest 24/24; typecheck/lint/build | PASS |

See [A2 ownership](A2_EXECUTION_OWNERSHIP_REPORT.md) and [A3 STOP hardening](A3_STOP_AND_FAILURE_HARDENING_REPORT.md) for architecture, changed files and test details.

## Open blockers

- System Architect joint review and R1 controller/ROS 2 stop semantics remain pending.
- Physical controller STOP timing, fresh feedback reliability and recovery procedures have not been accepted on the company PC.
- Cross-process exclusivity, gateway authorization and remote motion gates belong to A8/A9 and later phases. ROS2Driver and Gateway were not implemented here.
- Software STOP does not replace physical Emergency Stop. Existing physical motion gates remain unchanged.

Stop at A3. Do not start A4 or enable remote physical execution from this report.

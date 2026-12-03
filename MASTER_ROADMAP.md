# TeleKin — Master Roadmap

Ngày 03/12/2026. Đây là roadmap phối hợp; các mốc lịch sử giữ trong [PROJECT_STATUS.md](PROJECT_STATUS.md). A1 bàn giao tài liệu; assertion UI baseline đã được cập nhật theo UI hiện tại tại A2. Joint review với R1 vẫn chờ. A2/A3 đạt software acceptance trên Mock/Fake; các mốc sau A3 chưa được đánh dấu nghiệm thu. P0 là gate critical path, P1 là ưu tiên integration, P2 là mở rộng, D deferred. `UI` = cobot-fr5-ui, `ROS` = cobot-fr5-ros2. Các owner dưới đây là ownership repo đề xuất, chưa giao việc cho cá nhân.

## Track A — Application Hardening

| Phase | Owner / priority | Dependencies và hardware | Acceptance / blocker |
| --- | --- | --- | --- |
| A1 Architecture & Migration Preparation | UI / P0 | Current TeleKin, R1 đối chiếu; Windows, Mock/Fake | Audit/contracts/roadmap có bằng chứng; joint review và regression đỏ baseline còn mở. |
| A2 Motion Ownership | UI / P0 | A1 review; Mock | Một authority ở app, full-sequence reservation, concurrent commands/Hand-Guide đều test. |
| A3 STOP, Cancellation & Failure Handling | UI + ROS / P0 | A2, semantics R1; Fake Hardware | Stop/cancel separate, latency evidence, unknown inhibit, restart/transport reconciliation. |
| A4 Gateway Contract | UI + ROS / P0 | A1 + R1, A2/A3 requirements; fake | Shared versioned contract, identity/units/auth/lease/idempotency fixtures. R1 signing blocker. |
| A5 RobotInterface Extension | UI / P0 | A4; Mock/SDK fake | Typed capabilities and outcomes; unsupported explicit, legacy regression. |
| A6 ROS2Driver Read-only Telemetry | UI + ROS / P0 | A4/A5, R4 read profile; Windows + Jetson fake | Identity/units validated, stale/capabilities display, zero write permissions. |
| A7 ROS2Driver Planning & Execution | UI + ROS / P0 | A2/A3/A4/A6 and R4; Fake Hardware | Plan, approve, execute, cancel and unknown reconciliation. Physical writes gated on A8/A9 and R6. |
| A8 Exclusive Driver Mode | UI + ROS / P0 | A2/A3/R1; two fake owner processes, physical verification in R6 | No dual authority, lockout on unknown release, no fallback on restart. |
| A9 Authentication & Authorization | UI + ROS / P0 | A4/R1 security contract; Windows + Jetson private network | Authenticated operator/service, scopes, approval/replay protection and auditable lease. Required before physical writes. |
| A10 Digital Twin ROS 2 Integration | UI / P1 | A6/R2, frame parity; fake feed | Actual only from feedback, stale/resync UI and legacy visual regression. |
| A11 Trajectory Preview | UI + ROS / P1 | A7/A10/R3; fake trajectories | Versioned preview with duration, scene/start/goal/expiry, no dispatch side effect. |

## Track B — Computer Vision

| Phase | Owner / priority | Dependencies và hardware | Acceptance / blocker |
| --- | --- | --- | --- |
| B1–B4 Existing Perception Foundation | ROS / P1 | Jetson Orin Nano 8 GB, D435i or recordings | Reconcile existing results with companion evidence. Capture, depth, frames and detector baseline reproducible. |
| B5 Physical Calibration | ROS / P0 for C physical | B1–B4, target and rigid D435i mount | Measured intrinsics/extrinsics and repeatability; approved physical setup. |
| B6 Documentation | ROS / P1 | B1–B5; evidence files | Reproducible procedures, units, provenance and acceptance notes. |
| B7 Persistent Object Tracking | ROS / P1 | B1–B4; recorded and live D435i | Stable IDs, occlusion handling, stale/confidence lifecycle. |
| B8 YOLO / TensorRT | ROS / P2 | B1–B4; Jetson power/thermal budget | Pinned engine/config and quality/latency compared to detector baseline. |
| B9 Robot Base Frame Localization | ROS / P0 for C physical | B5, R1 frames; D435i and cell reference | Time-aligned transform and bounded error validated across workspace. |
| B10 Performance Acceptance | ROS / P1 | B7–B9; Jetson/D435i | Owner-approved accuracy/rate/thermal targets met with traceable recordings. |
| B11 Perception Contract Update | ROS + UI / P1 | B7/B9/B10, A4 | Versioned object/frame/calibration/freshness fixtures accepted by consumers. |

## Track R — ROS 2 Robot Integration

| Phase | Owner / priority | Dependencies và hardware | Acceptance / blocker |
| --- | --- | --- | --- |
| R1 Compatibility Audit | ROS + UI review / P0 | Jetson/Humble vendor package and controller/firmware evidence | Confirm FR5 HW interface, joints, TF, controller actions, stop/cancel and ownership. Align A4. |
| R2 MoveIt 2 & Fake Hardware | ROS / P0 | R1, Jetson or equivalent ARM-compatible setup | Stable launch, actual joint feedback and controller action lifecycle in fake stack. |
| R3 Motion Planning & Planning Scene | ROS / P0 | R2, model/tool and scene | Plan/reject results, scene revisions, provenance and start-state checks. |
| R4 ROS 2 Gateway | ROS / P0 | A4, R2/R3; Jetson and fake | Restricted API, observational WS, auth, idempotency, unknown reconciliation and no open graph. |
| R5 TeleKin Integration | ROS + UI / P0 | A6/A7/A8/A9/R4; Windows/Jetson fake | Cross-repo integration and failure fixtures. |
| R6 Supervised Hardware Acceptance | ROS + UI / P0 | R5, exclusivity, approved site procedure; FR5, gripper, Jetson | Authorized operator verifies exact scope, actual feedback and independent safeguards. Separate sign-off. |

## Track C — System Integration

| Work | Owner / priority | Dependencies và hardware | Acceptance / blocker |
| --- | --- | --- | --- |
| Vision Bridge / Object Registry | ROS + UI / P1 | B11, A4, R4; recordings first | Stable objects, provenance/expiry and invalid transforms rejected. |
| Sorting Planner / Grasp Planning | ROS / P1 | Registry, R3, B9; fake fixtures | Candidate grasp and ordered tasks satisfy pose/geometry constraints. |
| Planning Scene Integration / Task Executor | ROS + UI / P0 for physical | R3/R4, A2/A3/A7/A8/A9, B11 | Scene revision, owner-bound execution and idempotent multi-step recovery. |
| Simulated Pick & Place | ROS + UI / P1 | Prior C work, R5; fake hardware | Repeatable pick/place and injected timeout/stale scene gates. |
| Physical Pick & Place | ROS + UI / P0 | Simulated acceptance, R6, B5/B9; FR5/gripper/D435i/Jetson | Supervised cell acceptance and stop/recovery evidence. |
| Visual Verification / Automatic Ordered Arrangement | ROS + UI / P2 | Physical pick/place, B10/11; cell camera/hardware | Detect placement outcome, compare with target order, failure requires review and authorized recovery. |

## Track D — Edge Deployment

**DEFERRED**. Future self-hosting on Jetson, deployment consolidation and multi-user production deployment depend on resource budget, A9 security, sustained performance and signed operations requirements. No host migration in A1. Owner UI + ROS, P deferred.

## Critical path và công việc song song

- Critical path remote: A1/R1 joint review → A4 → A5/R2 → R3/R4 → A6 → A7/R5 → R6. A2/A3 and A8/A9 run as dependencies and converge before physical acceptance, even when A7 fake demo is ready.
- Track B recordings/tracking and documentation can run alongside fake motion work. B5/B9 and approved B11 contracts join Track C before real perception-to-motion. A10 visuals can parallelize after A6. A11 joins plan format from R3.
- Blockers: hardware interfaces and cancel behavior chưa xác minh R1, production identity/exclusivity design pending, cell acceptance chưa có cho remote mode. UI baseline Vitest failure đã được xử lý tại A2.

## Checkpoint A2, 03/12/2026

A2 in-process motion ownership reached Mock/Fake software acceptance. See [A2 execution ownership report](docs/ros2_migration/A2_EXECUTION_OWNERSHIP_REPORT.md). A3 STOP race, unknown reconciliation and latency evidence are addressed in the A3 checkpoint below. R1 and physical acceptance remain separate blockers.

## Checkpoint A3, 03/12/2026

A3 reached Windows Mock/Fake software acceptance after A2: Python 113/113, Vitest 24/24, typecheck/lint/build PASS. See [A3 STOP hardening](docs/ros2_migration/A3_STOP_AND_FAILURE_HARDENING_REPORT.md) and [A2+A3 acceptance](docs/ros2_migration/A2_A3_ACCEPTANCE_REPORT.md). R1 controller semantics, physical STOP timing and System Architect joint review remain blockers. No A4 implementation or physical acceptance is claimed.

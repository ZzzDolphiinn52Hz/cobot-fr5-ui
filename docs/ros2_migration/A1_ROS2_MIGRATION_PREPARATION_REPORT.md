# Track A · Phase A1 — TeleKin ROS 2 Migration Preparation

## Executive Summary

Audit source TeleKin tại `0d6336b45b0859e6011b70d35ef86b20f53deafe` trên nhánh `feature/a1-ros2-migration-preparation`. Đề xuất triển khai ROS2Driver trong các phase sau, qua restricted gateway Jetson, giữ backend hiện tại theo quyết định Project Owner. Baseline chỉ có factory Mock/Fairino. A1 chỉ thêm tài liệu và cập nhật trạng thái dự án. Thiết kế, contract và các kết luận về ROS/controller còn chờ review chung với R1.

Kiểm thử Windows bằng venv hiện có và Mock/Fake: Python 92/92, TypeScript, lint và production build đạt; Vitest 23/24 có lỗi baseline. Không chạy FR5 hoặc gripper thật. Không có thay đổi runtime, network binding hoặc physical control path trong diff.

## AS-IS và TO-BE

AS-IS: React và Qt dùng service/interface hiện tại qua từng entry point; FastAPI tập trung REST/WS, worker polling, plan approval và ActionRunner. FAIRINO SDK giữ vendor RPC/CNDE và software STOP riêng; MotionManager có per-command state. Xem [Mermaid AS-IS và threading](A1_CURRENT_ARCHITECTURE_AUDIT.md).

```mermaid
flowchart TD
  U["React Web HMI"] --> W["REST / WebSocket · FastAPI"]
  W --> S["RobotService + MotionManager"]
  S --> I["RobotInterface"]
  I --> M["MockDriver"]
  I --> F["FairinoSDKDriver / mutually exclusive legacy"]
  I --> R["ROS2Driver · Windows"]
  R --> G["Restricted Jetson Gateway · final physical authority"]
  G --> P["MoveIt 2"]
  P --> J["Joint Trajectory Controller"]
  J --> C["ros2_control"]
  C --> H["FAIRINO Hardware Interface"]
  H --> B["FR5 Controller Box"]
  B -. actual feedback .-> G
  G -. authenticated telemetry .-> R
```

Giữ React, REST/WS, RobotService, MotionManager lifecycle/approval, Mock/Fairino drivers, Teach data, AI provider integrations, MCP proposal, Digital Twin renderer. Refactor per-command ownership thành sequence lease, tách stop/cancel/unknown outcomes, chuẩn hóa provenance, telemetry/capabilities, interface và authorization. Xây mới adapter/client/mappers, Jetson restricted gateway trên repo ROS, durable execution correlation, mode control và planned trajectory DTO. Không dựa vào simulation/SDK acceptance/HTTP status để kết luận physical success.

## Findings, risks và blockers

| Risk | Evidence / impact | Gate đề xuất |
| --- | --- | --- |
| P0 Dual ownership và command interleave | ActionRunner không giữ reservation qua wait, Hand-Guide gọi driver riêng. Process lock chỉ trong instance | A2 sequence ownership và A8 exclusive mode, R1/R6 chứng minh path release. |
| P0 STOP trễ hoặc outcome unknown | OOB bỏ worker nhưng vẫn cần MotionManager lock; mất network không chứng minh stationary | A3/R1 concurrency, cancel contract, inhibit và fresh feedback. |
| P0 Remote auth thiếu | Localhost policy và WebSocket read-only chưa có operator identity hoặc RBAC theo scope | A9 service/operator identity, approval bound, private gateway; auth prerequisite trước remote physical writes. |
| P0 Credentials từng vào history | Field historical ở `33413d2`, bỏ tracking `086b417`; revoke chưa xác minh | Revoke/rotate và review usage; không rewrite trong A1. |
| P1 Sai model/pose | Legacy mm/deg/Euler, six joints theo thứ tự và provenance chưa đầy đủ | A4/A5/R1 validate identity/frames/joint map, reject invalid/unknown. |
| P1 Mất đồng bộ plan/scene | Ghost visual không dùng MoveIt plan; scene và start pose có thể đổi giữa approve/dispatch | R3/A7/A11 immutable revision, TTL, runtime revalidation. |
| P1 Client resume/replay | Timeout/restart có thể che giấu handoff thành công | Durable deduplication, reconcile by command ID, no retry/fallback. |
| P1 Baseline frontend regression | Vitest thất bại ở assertion `strong` cho “Simulate 3D” | Ghi nhận baseline và xử lý trong scope UI riêng; A1 giữ source. |

## Điều cần đối chiếu với R1

Tham chiếu Git chỉ đọc xác nhận companion `main` tại `3de5b2778bcad5fb19e761ca4cd714c0bda67a30` lúc khảo sát. Chưa xác minh package runtime, status các mốc B/R hoặc hardware compatibility từ kết quả R1. [Companion repository](https://github.com/ZzzDolphiinn52Hz/cobot-fr5-ros2).

1. Jetson OS/JetPack, Humble, MoveIt/ros2_control và firmware FR5 phiên bản nào đã được chạy với fake hardware? Interface/controller cung cấp actions và feedback nào?
2. Robot identity ổn định, URDF/SRDF fingerprint, joint names/order/sign, base/flange/TCP/tool frames và clock nguồn là gì? Ai sở hữu tool/workobject/calibration registry?
3. Cancel/stop: accepted và terminal semantics, watchdog khi mất Windows, xác nhận stopped theo feedback nào, budget latency và failure cases?
4. Khi gateway restart hoặc mất receipt, ROS goal map có survive không? Chốt lookup/dedup scope, durability và reconcile policy.
5. Ai cấp operator/session/lease, authenticator/cert trust profile nào khối IT hỗ trợ, audit retention và link network? Controller/cell nào thực sự chặn hai physical masters?
6. Gripper/force/safety data có evidence từ nguồn nào? MoveL, Jog, servo/reset và vision frame nào có thể quảng bá capability có điều kiện?
7. Actual telemetry rate/age target, schema owner, fixture publication và bootstrapping API/version rollout ra sao?

## Thứ tự thực hiện và test evidence

Review chung A1/R1 trước. Đặt A2/A3 song song với A4 và R2 fake preparation sau phê duyệt. Làm A5/A6, R3/R4 và Fake Gateway tests. Sau đó A7 fake, A8/A9 trước physical writes; A10/A11 visual; R5 validation và R6 supervised acceptance riêng. Không tự chuyển phase. [Master Roadmap](../../MASTER_ROADMAP.md).

Test kết quả: `.venv\Scripts\python.exe -m unittest discover -s tests -v` 92/92 OK. `npm.cmd run typecheck`, `lint`, `build` đạt; `test` 23/24, một lỗi baseline. Xem [lệnh và scenarios](A1_TEST_AND_MIGRATION_STRATEGY.md).

## Changed file inventory

| File / nhóm | Nội dung |
| --- | --- |
| [A1_CURRENT_ARCHITECTURE_AUDIT.md](A1_CURRENT_ARCHITECTURE_AUDIT.md) | Source, data/command/stop, workers/locks |
| [A1_SDK_DEPENDENCY_INVENTORY.md](A1_SDK_DEPENDENCY_INVENTORY.md) | Ma trận SDK và dependency gián tiếp |
| [A1_ROBOT_INTERFACE_REVIEW.md](A1_ROBOT_INTERFACE_REVIEW.md) | Interface, units, frames và capabilities |
| [A1_ROS2_DRIVER_DESIGN.md](A1_ROS2_DRIVER_DESIGN.md) | Remote adapter và sequence diagrams |
| [A1_GATEWAY_TRANSPORT_DECISION.md](A1_GATEWAY_TRANSPORT_DECISION.md) | So sánh bốn transport |
| [A1_GATEWAY_API_CONTRACT_DRAFT.md](A1_GATEWAY_API_CONTRACT_DRAFT.md) | Endpoints và contract draft |
| [A1_MOTION_OWNERSHIP_DESIGN.md](A1_MOTION_OWNERSHIP_DESIGN.md) | Authority, lease và reconciliation |
| [A1_EXCLUSIVE_DRIVER_MODE_DESIGN.md](A1_EXCLUSIVE_DRIVER_MODE_DESIGN.md) | Mode transition và inhibit |
| [A1_DIGITAL_TWIN_INTEGRATION_DESIGN.md](A1_DIGITAL_TWIN_INTEGRATION_DESIGN.md) | Actual/target/planned/simulated state |
| [A1_TASK_AND_MCP_MIGRATION.md](A1_TASK_AND_MCP_MIGRATION.md) | Teach provenance, mapping, AI/MCP |
| [A1_SECURITY_AUDIT.md](A1_SECURITY_AUDIT.md) | Boundaries, history và prerequisites |
| [A1_TEST_AND_MIGRATION_STRATEGY.md](A1_TEST_AND_MIGRATION_STRATEGY.md) | Windows regressions và strategy |
| A1_ROS2_MIGRATION_PREPARATION_REPORT.md | Báo cáo này |
| [MASTER_ROADMAP.md](../../MASTER_ROADMAP.md), [PROJECT_STATUS.md](../../PROJECT_STATUS.md) | Hai repository và cập nhật A1 |
| [ADR-001](../adr/ADR-001-retain-application-backend.md), [ADR-002](../adr/ADR-002-ros2-driver-adapter.md), [ADR-003](../adr/ADR-003-single-command-authority.md), [ADR-004](../adr/ADR-004-restricted-ros2-gateway.md), [ADR-005](../adr/ADR-005-exclusive-physical-control.md), [ADR-006](../adr/ADR-006-two-repository-architecture.md) | Owner-approved decisions và proposals pending R1 |

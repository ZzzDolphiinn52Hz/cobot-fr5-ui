# Project Status — FAIRINO FR5 Control Center

Cập nhật **03/12/2026**. Phase 3.4 và Phase 4 đã được Project Owner xác nhận hoạt động. Phase 4.1 xử lý approval AI/MCP, phản hồi STOP, điều kiện hoàn thành gripper và nội dung preview 3D.

## Tiến độ theo phase

| Phase | Kết quả chính | Kiểm chứng ghi nhận tại thời điểm bàn giao |
| --- | --- | --- |
| 1–2.2 | Python/PySide6 HMI, lớp `RobotInterface`, Mock/Fairino drivers, telemetry, Teach Points và LocalBridge MCP cho yêu cầu mock. | Hình thành nền tảng desktop và chế độ đọc telemetry. |
| 2.3 | Digital Twin Qt từ URDF/STL, forward kinematics, pose/TCP trail, nội suy hiển thị, polling tách khỏi render. Hoàn thiện bố cục Industrial HMI và hiệu năng viewport. | Python 35/35 ở bản đầu và 37/37 sau UI polish, gồm Qt offscreen và fake SDK. Kiểm tra hiển thị trên GPU desktop thật còn mở tại thời điểm bàn giao. |
| 2.4 | FastAPI headless, SDK worker dùng chung, `RobotStateCache`, REST, WebSocket chỉ đọc, phục vụ URDF/STL và tái sử dụng LocalBridge. | Python 46/46 trước tối ưu wakeup cuối phase, kèm benchmark WebSocket nhiều client trên mock. |
| 2.5 | React/TypeScript/Three.js Web HMI, WebSocket dùng chung, Live Digital Twin, Teach Points và production SPA serving. | Python 48/48, Vitest 16/16, typecheck/lint/build và smoke test Chrome headless với mock. [Hướng dẫn Web HMI](WEB_FRONTEND_GUIDE.md) |
| 2.6 | Authentication, RBAC và quản lý nhiều người dùng. | Deferred theo quyết định của Project Owner. |
| 3.1 | `MotionManager` với lifecycle 11 trạng thái, motion API, TTL và approval theo `command_id`, interlocks và MoveJ mô phỏng trên `MockDriver`. | Python 56/56, Vitest 17/17. [Kiến trúc motion](MOTION_CONTROL_ARCHITECTURE.md) |
| 3.2 | Supervised MoveJ, stationary verification, kiểm tra CNDE/soft limits và software StopMove out-of-band. | Python 60/60, Vitest 17/17. Trạng thái dự án trước đây ghi nhận MoveJ và StopMove đã được kiểm tra trên FR5. |
| 3.3 | Supervised Joint Jog, Teach Point replay theo driver, kiểm tra quy ước Euler và cập nhật Motion Control/Teach Points. | Python 63/63, Vitest 18/18 và build. Báo cáo phase lúc bàn giao ghi hardware acceptance riêng còn chờ. |
| 3.4 | Mở thêm MoveL, Cartesian Jog, servo/reset, ELGPS40-100 gripper ID 2 và F/T telemetry. Bổ sung Hand-Guide, `ActionRunner`, Teach Action và preview 3D. | Python 67/67, Vitest 18/18, typecheck/lint/build theo báo cáo phase. Project Owner xác nhận hoạt động. |
| 4 | AI Assistant, LLM tool calling, plan preview và Approve & Run trong Web HMI, bổ sung REST-backed tools cho MCP stdio. | Project Owner xác nhận hoạt động. Audit sau phase ghi nhận Python 68/68, Vitest 18/18, typecheck/lint/build trên môi trường cô lập. [Báo cáo audit](POST_PHASE_4_ARCHITECTURE_SAFETY_AUDIT.md) |
| 4.1 | External MCP tạo proposal. Backend duyệt snapshot có TTL và chỉ dùng một lần. HMI yêu cầu thao tác Approve & Run cho sequence vật lý. Cập nhật software STOP, gripper feedback và mô tả preview. Feedback gripper xử lý bất đồng giữa SDK pass-through và CNDE, đồng thời đọc trực tiếp vị trí có timeout ngắn để xác nhận thay đổi và đích đến khi CNDE cập nhật chậm. | Python 81/81, Vitest 23/23, typecheck/lint/build. Hardware acceptance cho Phase 4.1 còn mở. [Hướng dẫn vận hành](WEB_FRONTEND_GUIDE.md#phase-41--phê-duyệt-teach-action-và-kế-hoạch-aimcp) |
| 4.2.1 | Chuẩn hóa môi trường phát triển Windows tái lập được: tách `requirements-runtime*.txt` & `requirements-dev*.txt` (khóa đủ 47 gói gồm `python-mbedtls`), tạo `environment.json`, `deployment/setup_dev.ps1`, `deployment/check_environment.ps1` và [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md). | `pip check` sạch, Python 81/81, Vitest 18/18, typecheck/lint/build, kiểm chứng cài đặt sạch & lặp lại trên thư mục cô lập có dấu cách. Di chuyển sang máy công ty (Phase 4.2.2) và đóng gói phát hành (Phase 4.2.3) còn mở. [Báo cáo Phase 4.2.1](PHASE_4_2_1_REPORT.md) |

## Trạng thái vận hành và việc còn mở

- M4.1 retry (04/12/2026): Jetson health `ok`, fake mode, telemetry frame fresh; TeleKin ROS2 session was reconnected. Gateway task planning first returned HTTP 503 `Motion backend unavailable or request timed out`, then returned a valid eight-stage task plan. TeleKin adapter now accepts Gateway snake_case stage names and presents canonical UI names. TeleKin task API returned `planned` with eight stages on Jetson. Operator preview/approval, execution progress and cancel remain to be tested interactively; no execution command was sent in this retry.

- M4.1 live integration (04/12/2026): Windows Ethernet 3 `192.168.10.1/24` reached Jetson `192.168.10.2:8081` with environment bearer token. Gateway health reports version `0.2`, fake hardware; M2 plan succeeded (38 points), and Windows TeleKin served fresh ROS2 joint telemetry plus live Vision v0.3 (3 camera-frame objects, calibration unavailable, no base coordinates). Task plan v0.4 with `virtual_red_01` initially returned `Joint feedback is stale`; a subsequent attempt reached planning but failed at `lift: Incomplete Cartesian path: 0.0; start contacts: [('telekin_task_virtual_red_01', 'telekin_task_virtual_red_01')]`. Gateway planning/collision setup remains a blocker; execution, stage progress and cancel on Jetson remain unverified. Windows ROS2 launch may use `TELEKIN_DRIVER=ros2` and `TELEKIN_GATEWAY_URL`; Vision now streams Gateway snapshots via backend. No physical FR5 command was sent.

- M4.1 Task Control: fake-only task plan/preview/approval/execution/cancel với MotionManager ownership; Fake Gateway phục vụ offline tại `tests.fake_m4_gateway`. Trajectory và gripper là mô phỏng; kiểm chứng Gateway Jetson v0.4 còn mở. Fake Gateway offline hiện phát telemetry khớp tĩnh, không mô phỏng chuyển động robot live.

- M3 Vision Integration: đã thêm VisionService mock/offline, REST `/api/v1/vision/objects`, WebSocket `/ws/v1/vision/ws`, trang Vision và marker Digital Twin an toàn theo `base_position_m`. Live Gateway v0.3/Jetson acceptance còn mở; không có Task Planner hoặc Pick & Place.

- Cấu hình mặc định dùng `driver: mock` và `read_only: true`. Physical MoveJ, MoveL, Jog và service controls đều tắt mặc định. Web launcher bind loopback. [Cấu hình mặc định](config/robot_config.yaml)
- Kế hoạch Internal AI và External MCP đều cần thao tác **Approve & Run**. Backend thực thi snapshot theo plan ID và từ chối kế hoạch hết hạn, đã dùng hoặc thuộc phiên robot trước. Khóa phê duyệt riêng đã được gỡ theo yêu cầu vận hành. Authentication và RBAC diện rộng vẫn thuộc Phase 2.6.
- Phase 4.1 xác nhận software STOP theo feedback trục và chờ feedback gripper trước khi tiến bước. Phối hợp quyền điều khiển và xử lý transport đã được bổ sung trong A2/A3 ở phần dưới; hardware acceptance riêng vẫn mở. Simulation là preview nội suy góc khớp. [Remediation roadmap](POST_PHASE_4_ARCHITECTURE_SAFETY_AUDIT.md#8-remediation-roadmap)
- Kết quả kiểm thử phần mềm, xác nhận vận hành do Project Owner cung cấp và chứng nhận functional safety là các mức bằng chứng riêng. Audit sử dụng MockDriver/fake SDK, chưa lặp lại hardware acceptance. [Final assessment](POST_PHASE_4_ARCHITECTURE_SAFETY_AUDIT.md#9-final-assessment)

Các số liệu lịch sử được trích từ báo cáo từng phase. Bản gốc của tám báo cáo từ Phase 2.3 đến 3.4 có trong Git tại commit `2a034a12782808a817fa6789b81d9e14d1088761`. Xem [README](README.md), [API documentation](API_DOCUMENTATION.md) và [FAIRINO motion API reference](FAIRINO_MOTION_API_REFERENCE.md) để tra cứu hướng dẫn và hợp đồng kỹ thuật.

## Track A — Phase A1, 03/12/2026

A1 đã được System Architect review tại commit 51cbf8f; joint review với R1 vẫn mở. Hướng đã thống nhất là giữ backend hiện tại, phát triển ROS2Driver qua restricted gateway trên Jetson. Phase 4.2.2 đã có implementation Devmate trong repo. ROS2Driver ở baseline vẫn là placeholder; các kết quả nghiệm thu cũ được giữ như ghi nhận phía trên.

Windows Mock/Fake regression: Python 92/92; typecheck, lint và build đạt; Vitest 23/24 do một test UI trên baseline tìm nhãn “Simulate 3D” trong thẻ `strong`. Kết quả chi tiết và các gate remote motion nằm trong [báo cáo A1](docs/ros2_migration/A1_ROS2_MIGRATION_PREPARATION_REPORT.md) và [Master Roadmap](MASTER_ROADMAP.md).

## Track A — Checkpoint A2, 03/12/2026

A2 software ownership accepted on Windows Mock/Fake: execution lease spans full Teach Action including Wait and loops; Hand-Guide and legacy paths share arbitration; stale epoch and unknown outcome block dispatch. Python 97/97, Vitest 24/24, typecheck/lint/build PASS. [A2 report](docs/ros2_migration/A2_EXECUTION_OWNERSHIP_REPORT.md). A3 STOP hardening remains pending.

## Track A - Checkpoint A3, 03/12/2026

- Completed: STOP is coordinated outside blocking motion I/O; generation invalidation, late-response STOP, unknown-outcome inhibit and explicit reconciliation are implemented. A2 execution lease remains in place.
- Tests: Windows Mock/Fake Python 113/113, targeted 29/29, Vitest 24/24, typecheck/lint/build PASS. See [A3 report](docs/ros2_migration/A3_STOP_AND_FAILURE_HARDENING_REPORT.md) and [acceptance](docs/ros2_migration/A2_A3_ACCEPTANCE_REPORT.md).
- Blockers: R1 controller semantics, company-PC physical STOP/feedback acceptance and System Architect joint review. Software STOP is not a physical Emergency Stop.
- Next: System Architect reviews the A2 and A3 checkpoints. A4 and physical robot testing remain on hold.

## M1 - ROS 2 Gateway connectivity

Read-only ROS2Driver supports Gateway v0.1 REST and WebSocket, fake hardware telemetry, joint-name ordering, radian-to-degree conversion, freshness and disconnection. Configure `driver: ros2` and `ros2.gateway_url` locally; provide `TELEKIN_GATEWAY_TOKEN` through the backend environment. Windows Mock/Fake targeted tests 23/23 and frontend production build PASS. The automated Fake Gateway demo verified data through the REST API and state cache. Live integration with the Jetson Gateway was verified on 03/12/2026: authenticated read-only telemetry remained fresh, J1 changed during a GenericSystem demo, and the operator confirmed the 3D Digital Twin moved. The Gateway reported robot_state=unknown. The observed Gateway radians and TeleKin degrees were sampled at different times. Planning and execution are disabled. See [Gateway contract](docs/ros2_migration/A1_GATEWAY_API_CONTRACT_DRAFT.md).

Frontend targeted telemetry/kinematics Vitest 10/10 PASS. Full Vitest in the isolated worktree: 14/24 passed; 10 UI assertions failed with missing jest-dom matchers in an environment using a shared Windows node_modules junction; cause not verified. Re-run with a clean dependency installation before treating that suite as passed.

## M2 - ROS 2 motion control

ROS 2 fake Gateway v0.2 supports planning, trajectory ghost preview, explicit Approve & Execute, execution status and cancellation through the Motion page. MotionManager execution lease prevents conflicting execution; unknown responses inhibit further execution without retry. v0.1 telemetry remains read-only. Windows Fake Gateway targeted tests 35/35 PASS; frontend production build PASS. Jetson Gateway v0.2 fake mode returned a valid seven-point plan. Execute/Cancel were tested with Fake Gateway; live Jetson execution and visual trajectory acceptance remain to be verified by the operator. Physical FR5 motion is outside this phase.

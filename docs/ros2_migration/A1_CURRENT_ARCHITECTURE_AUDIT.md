# A1.1 — Current Architecture Audit

Baseline TeleKin `0d6336b`, khảo sát ngày 03/12/2026. Đây là mô tả từ source. README và các báo cáo cũ giải thích lịch sử, trong đó các báo cáo Phase 3.1–3.4 nằm ở `2a034a1`. Baseline đã có Devmate, còn dự án chỉ chọn `mock` hoặc `fairino` trong factory.

```mermaid
flowchart TD
  H["React HMI"] --> API["FastAPI REST"]
  WS["WebSocket chỉ đọc"] --> H
  AI["AIAssistantService"] --> LLM["Gemini / OpenAI-compatible / Devmate"]
  API --> AI
  MCP["MCP stdio"] -->|"REST proposal và read tools"| API
  MCP -->|"Legacy mock request và status"| LB["Loopback LocalBridge"]
  API --> P["PlanApprovalQueue"]
  P --> AR["ActionRunner"]
  API --> AR
  API --> T["HeadlessTelemetryService / single worker"]
  AR --> T
  LB -->|"RobotService lock"| RS["RobotService"]
  T --> RS
  RS --> MM["MotionManager"]
  RS --> D["RobotInterface / factory"]
  D --> M["MockDriver"]
  D --> F["FairinoSDKDriver / CNDE, RPC"]
  F --> FR5["FR5 controller"]
  F -->|"independent software STOP transport"| FR5
  API -->|"STOP"| AR
  AR -->|"out-of-band path"| RS
  T --> C["RobotStateCache"]
  C --> WS
  C --> API
  QT["Legacy Qt HMI / separate worker"] --> RS
  D -.-> R["ROS2Driver placeholder / không được factory chọn"]
```

Qt và FastAPI trong sơ đồ là hai entry point riêng. Khi khởi chạy đồng thời, chúng có service/locks riêng.

| Thành phần | Trách nhiệm và dependency runtime |
| --- | --- |
| React, TanStack Query, Zustand, Three.js | REST gửi intent và đọc state. WebSocket nhận snapshot. AppShell giữ scene, RobotModel cập nhật URDF/STL theo joint feedback. |
| FastAPI lifespan | Tạo driver, RobotService, MotionManager, cache, telemetry, LocalBridge tùy entry point, ActionRunner, AI và queue. REST trả metadata/error; assets và SPA dist phục vụ cùng origin khi có build. |
| RobotService | Kết nối, decorate cache/freshness, truyền snapshot vào MotionManager, điều phối dispatch theo driver, command legacy và Teach Point. Sở hữu service lock và connection epoch. |
| MotionManager | Validate interlocks, TTL, một command active, approval và lifecycle; lấy completion từ feedback. Pydantic motion models là hợp đồng REST, chưa có ROS execution ID. |
| ActionManager / ActionRunner | Atomic YAML theo driver, sequence wait/move_j/gripper, chạy thread riêng, tự duyệt *step* trong sequence đã khởi chạy, theo dõi command qua telemetry worker. |
| PlanApprovalQueue | Snapshot đã validate, TTL monotonic, consume theo plan ID và context driver/robot/epoch/STOP generation, invalidate khi đổi context; worker bắt đầu runner sau kiểm tra. |
| AI / External MCP | AI dùng HTTPX hoặc Offline Demo; công cụ đọc/proposal và software STOP. MCP stdio qua REST hoặc descriptor LocalBridge cho legacy. |
| Drivers | Mock không có hardware. FAIRINO lazy import SDK, CNDE reader, bounded XML-RPC ở các đường được bao, STOP TCP riêng. Placeholder ROS2Driver chưa có transport. |

## Data, feedback, stop và threading

- Poll loop và một `ThreadPoolExecutor(max_workers=1)` xử lý luồng headless. `run_serialized` chờ future dưới `_op_lock`. Poll bỏ tick khi bận, có backoff. RobotService đọc driver, bổ sung trạng thái và có thể trả cached stale khi lỗi. `RobotStateCache` giữ snapshot/sequence và FastAPI chuyển feedback tới REST/WebSocket; socket chỉ nhận ping.
- REST motion requests/approve gọi `asyncio.to_thread` rồi worker. `RobotService.approve_motion` giữ service lock, `MotionManager.approve_command` giữ manager RLock qua dispatch. Worker serialize I/O, không đồng nghĩa sequence được giữ quyền xuyên qua khoảng wait hoặc giữa các step.
- STOP từ REST, Teach Action và AI gom về `AppContainer.stop_control`, tăng generation, invalidate queue và gọi runner STOP. Runner có stop lock + event. `RobotService.stop_motion_oob` tránh chờ telemetry queue và service lock trước send, nhưng `MotionManager.request_stop` vẫn cần manager lock. Sau send có thể đọc status nếu lấy được service lock. Controller acknowledgment, stopped feedback và unknown outcome là các trạng thái riêng.
- LocalBridge là `ThreadingHTTPServer` bind loopback ngoài asyncio; legacy calls chịu service lock, không qua headless executor. Qt dùng executor riêng. Vendor SDK có background CNDE reader và reconnect logic nội bộ. Lock của từng process không ngăn Qt, gateway tương lai hoặc client khác tranh quyền vật lý.
- AI provider I/O chạy background thread; không chiếm SDK worker trọn thời gian chờ model. Route approval, proposal TTL, Stop và policy giới hạn localhost cần được đánh giá riêng. Disconnect browser chỉ kết thúc socket, không tự hủy runner.

## Source và tài liệu đối chiếu

- Wiring và entry points: [FastAPI](../../web_api/main.py), [dependencies](../../web_api/dependencies.py), [Qt](../../frontend/main_window.py), [launcher](../../scripts/run_web_dev.py).
- Motion và feedback: [service](../../backend/robot_service.py), [manager](../../backend/motion_manager.py), [models](../../backend/motion_models.py), [runner](../../backend/action_manager.py), [cache](../../backend/state_cache.py), [polling](../../backend/telemetry_service.py).
- Contract và lịch sử: [README](../../README.md), [Project status](../../PROJECT_STATUS.md), [API](../../API_DOCUMENTATION.md), [Motion](../../MOTION_CONTROL_ARCHITECTURE.md), [FAIRINO reference](../../FAIRINO_MOTION_API_REFERENCE.md), [Phase 4 audit](../../POST_PHASE_4_ARCHITECTURE_SAFETY_AUDIT.md), [4.2.1](../../PHASE_4_2_1_REPORT.md), [4.2.2](../../PHASE_4_2_2_DEVMATE_INTEGRATION_REPORT.md).

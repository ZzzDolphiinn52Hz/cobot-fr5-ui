# POST-PHASE 4 ARCHITECTURE, SAFETY & AI/MCP AUDIT

Ngày đánh giá **30/11/2026** · FAIRINO FR5 Control Center

## 1. Executive Summary

**Backend chưa bắt buộc người vận hành phê duyệt đúng kế hoạch trước khi AI/MCP chạy.** Internal AI chỉ tạo proposal cho MoveJ và gripper trong quá trình gọi tool. Người vận hành có nút **Approve & Run**, nhưng backend nhận trực tiếp `name`, `steps` và `loop_count` mà không kiểm tra bản ghi phê duyệt. External MCP có đường chạy Teach Action trực tiếp đến cùng `ActionRunner`, không có bước xác nhận của người vận hành. Cả hai đường chỉ có thể điều khiển phần cứng khi các gate cấu hình và interlock tương ứng cho phép. Tool STOP của Internal AI có side effect riêng và có thể được gọi trong chat.

Các điểm nên giữ là `RobotInterface`, một `RobotService` và một SDK worker trong mỗi FastAPI process, telemetry cache dùng chung cho WebSocket/Digital Twin, và lifecycle riêng cho từng motion command. Các bước MoveJ và gripper trong `ActionRunner` tái sử dụng `RobotService` và `MotionManager`. Legacy LocalBridge giới hạn yêu cầu chuyển động ở Mock Mode.

Ưu tiên xử lý trước khi dùng AI/MCP để điều khiển phần cứng là backend approval cho từng plan, quyền dispatch xuyên suốt sequence, STOP có kết quả phản ánh feedback và điều kiện hoàn thành gripper. Trạng thái **Simulation hoàn tất** hiện chỉ phản ánh việc phát hết bản xem trước.

## 2. Repository Snapshot

| Thuộc tính | Giá trị |
|---|---|
| Branch | `main`, tracking `origin/main` theo thông tin Git cục bộ |
| HEAD | `2a034a12782808a817fa6789b81d9e14d1088761` · `update: optimize MCP` |
| Worktree trước audit | Clean theo `git status --porcelain=v1` và `git status --short --branch` |
| Cơ sở bằng chứng | Source hiện có trong workspace. Regression chạy trên bản `git archive HEAD` trong thư mục tạm. Không nạp file cấu hình hoặc dữ liệu runtime local. |
| Phạm vi | Entry points Web/Qt, `backend/`, `interfaces/`, `drivers/`, `mcp_server/`, routes/schemas/WebSocket của `web_api/`, HMI AI/Teach/Motion/Gripper, API client, stores, types, Digital Twin, config mặc định, tài liệu và regression tests. Vendor SDK, firmware, URDF/STL được xem ở mức tích hợp. |
| Giới hạn | Đường dẫn GitHub của commit không mở được qua trình duyệt tra cứu. Báo cáo dựa trên snapshot cục bộ. Không dùng SDK thật, provider thật hoặc robot vật lý để xác nhận hành vi. |

`Confirmed` nghĩa là hành vi hoặc thiếu sót xác định được từ mã nguồn hoặc test hiện có. `Potential` nghĩa là hậu quả phụ thuộc timing, controller hoặc điều kiện triển khai chưa quan sát được. Mức nghiêm trọng xét điều kiện hệ thống có thể được cấu hình để điều khiển robot thật.

## 3. Current Architecture

```mermaid
flowchart LR
    U[Operator HMI] --> CHAT[AI Chat and internal tool dispatcher]
    CHAT --> PLAN[Proposed Plan in browser]
    PLAN --> PREVIEW[Optional 3D preview]
    PLAN --> APPROVE[Approve and Run button]
    APPROVE --> AI[AI execute-plan API]
    MCP[External MCP stdio] --> REST[REST action lookup and run]
    MCP --> BR[Legacy LocalBridge]
    BR --> Q[Mock-only pending request]
    Q --> QT[Qt operator decision]
    AI --> AR[ActionRunner]
    REST --> AR
    U --> TA[Teach Action Run and Hand-Guide]
    TA --> AR
    U --> MAN[Manual motion request and approve]
    MAN --> RS[RobotService]
    AR --> RS
    RS --> MM[MotionManager]
    MM --> DRIVER[MockDriver or FairinoSDKDriver]
    AR -->|Hand-Guide via SDK worker| DRIVER
    DRIVER --> FR5[Physical FR5 in Fairino mode]
    DRIVER --> TELE[Telemetry worker and state cache]
    TELE --> WS[REST and WebSocket]
    WS --> U
    CHAT -->|Software STOP| AR
    MCP -->|Software STOP| AR
    U -->|Manual STOP| RS
```

- **Internal AI.** Chat và cập nhật provider qua localhost. Gemini/OpenAI-compatible hoặc `local_demo` đi qua dispatcher cố định. Proposal được trả về browser. Preview và nút chạy đọc plan trên card. API thực thi nhận lại steps từ browser rồi gọi runner. Runner tự chuyển từng motion command sang approved sau khi kiểm tra interlock. [ai.py](web_api/routes/ai.py#L34), [ai_assistant.py](backend/ai_assistant.py#L243), [AIMCP.tsx](web_frontend/src/pages/AIMCP.tsx#L630), [action_manager.py](backend/action_manager.py#L309).
- **External MCP.** Process stdio có hai đường tích hợp. LocalBridge dùng bearer token cục bộ và chỉ tạo pending request cho Mock Mode. REST-backed tools dùng backend URL cấu hình riêng. Tool chạy action tra saved action theo tên và chuyển steps cho runner; process MCP không sở hữu SDK. [robot_tools.py](mcp_server/robot_tools.py#L18), [local_bridge.py](backend/local_bridge.py#L24), [robot_service.py](backend/robot_service.py#L141).
- **Manual.** MoveJ/MoveL theo lifecycle request → pending → approve theo `command_id` → interlock lần hai → driver. Jog và một số service/gripper controls có thao tác HMI tạo rồi approve liền. Teach Action gửi snapshot editor cho runner khi bấm Run. Record & Execute của gripper là đường điều khiển riêng với Simulation. Qt dùng legacy approval cho mock. [motion.py](web_api/routes/motion.py#L90), [MotionControl.tsx](web_frontend/src/pages/MotionControl.tsx#L349), [TeachAction.tsx](web_frontend/src/pages/TeachAction.tsx#L310), [main_window.py](frontend/main_window.py#L314).
- **Telemetry và Digital Twin.** `HeadlessTelemetryService` poll qua worker và cập nhật `RobotStateCache`. WebSocket chỉ phát telemetry/heartbeat và từ chối inbound control. Frontend cập nhật Zustand robot store từ socket, dùng kiểu dữ liệu trong `types/robot.ts` và dùng `robotApi.ts` cho REST mutations. [telemetry_service.py](backend/telemetry_service.py#L111), [telemetry_ws.py](web_api/websocket/telemetry_ws.py#L35), [robotStore.ts](web_frontend/src/stores/robotStore.ts#L1), [robot.ts](web_frontend/src/types/robot.ts#L58), [robotApi.ts](web_frontend/src/services/robotApi.ts#L65).
- **STOP.** AI/MCP/AIMCP/TeachAction đi qua `ActionRunner.stop()` bằng tool hoặc action stop route. Manual motion STOP đi qua `RobotService.stop_motion_oob()` và không đặt cờ dừng sequence. `MotionManager` có thể cancel pending, phát software stop hoặc chuyển sang `stop_requested`. OOB tách SDK worker và `RobotService.lock`; physical Emergency Stop thuộc controller/hardware. [actions.py](web_api/routes/actions.py#L118), [motion.py](web_api/routes/motion.py#L157), [robot_service.py](backend/robot_service.py#L369), [motion_manager.py](backend/motion_manager.py#L769), [fairino_sdk_driver.py](drivers/fairino_sdk_driver.py#L390).
- **Provenance và quyền.** Cấu hình chọn driver và read-only. Physical unlock là opt-in theo loại lệnh. REST authorization kiểm tra localhost và unlock cho route điều khiển. Operator approval là sự kiện của một người có quyền, gắn với một snapshot cụ thể. `RequestContext` hiện có `user_id=None` và `local_unauthenticated`. CORS, loopback binding và bearer của bridge không chứng minh operator identity. Phase 2.6 đang deferred. [config.py](backend/config.py#L106), [dependencies.py](web_api/dependencies.py#L17), [run_web_server.py](scripts/run_web_server.py#L30), [PROJECT_STATUS.md](PROJECT_STATUS.md#L11).

## 4. Tool Permission Matrix

Mọi Internal AI tool dưới đây vào qua `POST /ai/chat` với localhost gate. Các REST path viết tắt có prefix `/api/v1`. Không có tool riêng cho Manual operator execution; các thao tác tay vào qua HMI/REST hoặc quyết định trong Qt.

| Surface / Tool | Quyền và side effect | Approval thực tế | Đường xử lý và điều kiện backend |
|---|---|---|---|
| Internal `get_robot_status` | Read-only telemetry | Không cần | `RobotStateCache.snapshot()` |
| Internal `get_force_sensor` | Read-only F/T | Không cần | `RobotStateCache.snapshot()` |
| Internal `list_teach_points` | Read-only | Không cần | `PositionManager.list_positions(driver=active)` |
| Internal `list_teach_actions` | Read-only | Không cần | `ActionManager.list_actions(driver=active)` |
| Internal `propose_run_teach_action` | Plan proposal từ action đã lưu, ghi vào response chat | HMI có nút Approve & Run, backend chưa xác minh approval cấp plan | Tên không phân biệt hoa thường, lọc active driver; proposal không dispatch |
| Internal `propose_action_sequence` | Plan proposal MoveJ/gripper/wait | Như trên | Resolve Teach Point theo active driver, áp dụng clamp, trả proposal |
| Internal `propose_gripper_action` | Plan proposal gripper | Như trên | Clamp position, force và index; trả proposal |
| Internal `stop_robot_immediately` | Stop request, hủy sequence và thử software stop | Gọi ngay từ chat | `ActionRunner.stop()` → `RobotService.stop_motion_oob()`; gate STOP tại manager/driver |
| External `get_robot_status` | Read-only; gọi service để đọc status | Không cần operator | LocalBridge `/status`, Host + bearer, loopback |
| External `move_home` | Tạo pending request mock | Qt decision, pending ID và TTL | LocalBridge `/request` → `RobotService.request()`; mock kết nối, fresh, motion-supported |
| External `open_gripper` | Tạo pending request mock | Như trên | LocalBridge `/request` → `RobotService.request()` |
| External `close_gripper` | Tạo pending request mock | Như trên | LocalBridge `/request` → `RobotService.request()` |
| External `get_force_sensor` | Read-only F/T | Không cần | REST `/robot/status`; cache, không có danh tính caller |
| External `list_teach_points` | Read-only; có thể trả dữ liệu nhiều driver | Không cần | REST `/positions`; tool không truyền driver filter |
| External `list_teach_actions` | Read-only; có thể trả dữ liệu nhiều driver | Không cần | REST `/actions`; tool không truyền driver filter |
| External `run_teach_action` | Khởi chạy sequence mock hoặc physical MoveJ/gripper tùy mode | Không có xác nhận người vận hành cho plan | REST `/actions` → `/actions/runner/run` → `ActionRunner.start()`; localhost, mock hoặc Fairino MoveJ unlock, rồi per-step interlocks và gate service-controls cho gripper |
| External `stop_robot` | Stop request, hủy sequence và thử software stop | Không cần approval plan | REST `/actions/runner/stop`; localhost, mock hoặc Fairino MoveJ/service unlock ở route, sau đó gate manager/driver |

Nguồn đối chiếu [ai_assistant.py:68–150 và 243–395](backend/ai_assistant.py#L68), [robot_tools.py:43–118](mcp_server/robot_tools.py#L43), [actions.py:19–126](web_api/routes/actions.py#L19), [positions.py:32–42](web_api/routes/positions.py#L32), [local_bridge.py:24–44](backend/local_bridge.py#L24).

## 5. Findings

### F-01 — External MCP có thể chạy physical Teach Action mà thiếu phê duyệt cấp plan

- **Critical · Confirmed qua source.** `mcp_server/robot_tools.py:92–108`; `web_api/routes/actions.py:103–115`; `web_api/dependencies.py:64–77`; `backend/action_manager.py:235–258,309–345`.
- **Evidence và hiện trạng.** Saved action được tìm theo tên không phân biệt hoa thường; REST caller chuyển steps cho run route. Gate chỉ xét localhost và quyền cấu hình. Runner tự approve từng command, dùng chung semantics cho HMI, Internal AI và MCP. Danh sách tool phía MCP cho phép khởi chạy ngay; không có bước lấy quyết định cho lần chạy cụ thể.
- **Kỳ vọng và tác động.** Với Fairino đã mở quyền và trạng thái đủ interlock, tool có thể khởi chạy MoveJ/gripper mà operator chưa xem hoặc duyệt sequence. Saved action và physical unlock có vòng đời độc lập với phê duyệt của operator.
- **Giải pháp và rủi ro hồi quy.** Đưa External MCP sang proposal và xem trạng thái approval. Giữ đường chạy tay của HMI với bằng chứng operator riêng. Kiểm tra tương thích client stdio và scripts đang trông đợi kết quả chạy ngay.

### F-02 — Internal AI có proposal-only tools nhưng execute API thiếu bằng chứng phê duyệt

- **High · Confirmed qua source và hợp đồng test hiện có.** `backend/ai_assistant.py:291–395`; `web_frontend/src/pages/AIMCP.tsx:285–286,662–676`; `web_api/routes/ai.py:48–60`; `backend/action_manager.py:69–74`; `tests/test_phase_4_ai_mcp.py:67–81`.
- **Evidence và hiện trạng.** Motion/gripper dispatcher chỉ cập nhật proposal holder. UI chạy plan từ card đang hiển thị, và nút Run không yêu cầu preview đã hoàn tất. Execute route khởi chạy từ body. Backend không có plan ID, snapshot được lưu, dấu vết approval, TTL, ràng buộc robot/session hoặc tiêu thụ một lần. Command-level pending ID và TTL bắt đầu sau khi runner nhận plan.
- **Kỳ vọng và tác động.** Backend cần thực thi đúng snapshot được duyệt. Hiện payload có thể khác proposal, proposal cũ không tự mất hiệu lực, và cùng sequence có thể được nhận lại sau khi runner rảnh. Interlock cấp step vẫn đánh giá trạng thái hiện thời nhưng không thể xác nhận tính toàn vẹn quyết định trước đó.
- **Giải pháp và rủi ro hồi quy.** Dùng snapshot canonical có ID/version, approval record và single-use dispatch. Cập nhật hợp đồng AIMCP/API và kiểm tra retry mạng trả về cùng execution ID.

### F-03 — Provenance của Teach Action và Teach Point bị mất tại dispatch

- **High · Confirmed qua source.** `mcp_server/robot_tools.py:92–108`; `web_api/routes/actions.py:19–29,103–115`; `backend/action_manager.py:122–151,328–340`; `backend/motion_manager.py:315–321,499–533`; `backend/motion_models.py:90–145`; `web_frontend/src/pages/TeachPoints.tsx:190–195`.
- **Evidence và hiện trạng.** Store phân loại `mock/fairino` và bảo vệ overwrite chéo driver. Internal AI lọc active driver. External MCP tìm trên danh sách mặc định gồm mọi driver và chuyển steps mất metadata. Runner gắn `command_source='teach_point'` và chỉ chuyển tên/label, không gắn `source_position_driver`. Check chéo driver chỉ chạy khi trường provenance có giá trị. Step cap cho Teach Point và ngoại lệ stationary check dưới `unrestricted_limits` dựa trên nhãn source, kể cả steps do caller gửi.
- **Kỳ vọng và tác động.** Robot identity, driver và version của nguồn phải được backend xác minh. Dữ liệu mock hoặc pose tự nhập hiện có thể được phân loại là Teach Point/Teach Action hợp lệ cho đường chạy, trong giới hạn còn lại của interlock. Điều này làm yếu ranh giới dùng teach-specific limits.
- **Giải pháp và rủi ro hồi quy.** Resolve action/point bằng ID và version tại backend, kiểm tra driver, robot và cấu hình; phân loại pose editor là nguồn riêng. Dữ liệu cũ thiếu metadata cần đường migration hoặc tái xác nhận, kèm test bảo toàn store.

### F-04 — Thiếu quyền sở hữu sequence và điều phối Hand-Guide

- **High · Confirmed qua source đối với thiếu arbitration; timing trên phần cứng chưa kiểm tra.** `backend/action_manager.py:224–258,280–345`; `backend/telemetry_service.py:80–84`; `backend/motion_manager.py:551–589,591–655`; `web_api/routes/robot.py:230–246`; `backend/robot_service.py:47–65`.
- **Evidence và hiện trạng.** Runner khóa các lần `start()` trùng của chính nó; SDK worker tuần tự hóa từng lần gọi; manager giữ một active command. Runner không giữ quyền control qua wait hoặc giữa steps, nên các đường manual có thể xen vào. Hand-Guide ghi trực tiếp qua driver trên worker, qua gate service-controls ở route nhưng ngoài motion interlocks. Lock của runner không phủ từ kiểm tra trạng thái đến thực hiện Hand-Guide. Khi tự tắt Hand-Guide, rc khác 0 vẫn cho vòng lặp đi tiếp. Disconnect cập nhật motion manager, trong khi sequence đang wait không bị invalidate theo connection epoch.
- **Kỳ vọng và tác động.** Kiểm soát loại thao tác được phép chạy đồng thời, fail closed khi chưa xác nhận thoát Hand-Guide, invalidate run khi mất session. Hiện một command có thể bị từ chối vì đang bận, chuyển động tay có thể xen giữa hai bước, hoặc runner còn giữ phần sau của sequence khi mất kết nối trong wait. Tiếp tục sau reconnect trong khoảng wait là hệ quả theo timing, chưa quan sát trên phần cứng.
- **Giải pháp và rủi ro hồi quy.** Thêm lease theo run/connection cho manual, Teach Action, AI/MCP và Hand-Guide; cho STOP quyền ưu tiên. Giữ các quãng wait có thể ngắt. Cần kiểm tra luồng Hand-Guide → Record → Run và trạng thái mất kết nối.

### F-05 — STOP có cửa sổ race tại dispatch và thiếu phối hợp giữa các entry point

- **High · Potential về race; confirmed về đường gọi và phạm vi lock.** `backend/action_manager.py:239,260–287,297–347`; `backend/motion_manager.py:665–718,786–815`; `web_api/routes/motion.py:157–171`; `web_api/main.py:157–165`; `backend/telemetry_service.py:67–84`.
- **Evidence và hiện trạng.** Runner kiểm tra stop event ở đầu step; tạo request và approve qua hai lần gọi worker độc lập. Cờ STOP có thể thay đổi giữa các điểm này. STOP từ Motion Control gọi service trực tiếp và không đặt cờ sequence; nếu đang wait và không có active command, lệnh STOP hiện không ngăn bước tiếp theo của sequence. OOB bỏ qua SDK queue và service lock ở đường vào, nhưng manager giữ lock xuyên qua `executor()`, cùng lock mà `request_stop()` cần. Shutdown gọi runner stop rồi đóng telemetry mà không join runner trước.
- **Kỳ vọng và tác động.** Một lệnh STOP phải làm mất hiệu lực quyền dispatch của các bước chưa gửi. Cửa sổ hiện hữu có thể cho phép dispatch sau khi có STOP hoặc làm STOP đợi RPC đang giữ manager lock. Runner không có cơ chế resume tự động sau khi đã thoát; giới hạn hiện tại là chưa đảm bảo sequence thực sự thoát ở mọi đường STOP.
- **Giải pháp và rủi ro hồi quy.** Dùng stop generation/lease với hàng rào tại dispatch, điều phối mọi entry point STOP, xác định thứ tự drain/join lúc shutdown. Tách controller I/O khỏi manager lock theo transition an toàn và kiểm tra STOP với worker bận.

### F-06 — STOP có thể trả thành công trước khi xác nhận và gate chưa nhất quán

- **High · Confirmed qua source.** `backend/ai_assistant.py:291–293,597–601`; `backend/action_manager.py:260–270`; `backend/motion_manager.py:786–815,888–898`; `web_api/routes/actions.py:118–126`; `web_api/routes/motion.py:157–171`; `drivers/fairino_sdk_driver.py:375–394,396–405,500–505`; `mcp_server/robot_tools.py:111–114`.
- **Evidence và hiện trạng.** Runner bỏ qua exception/result; Internal AI trả `stopped: true` và demo dùng ngôn ngữ dừng ngay. Motion route cũng trả `stopped: true` khi nhánh trả response kể cả command mới `stop_requested` hoặc `execution_unknown`. Manager bỏ qua rc của `stop_fn()`, trong khi driver có thể trả `-1`. Pending cancel là một kết quả riêng. STOP route/manager và driver dùng tập unlock khác nhau; driver OOB chỉ chấp nhận MoveJ hoặc Jog. Action STOP còn có tập gate ở route khác với Motion STOP. Stationary probe riêng có thể gửi một software STOP trong read-only nếu driver đang kết nối và đạt điều kiện kiểm tra. Không thấy xác nhận actuator gripper đã dừng trong đường STOP trục.
- **Kỳ vọng và tác động.** Cần phân biệt `cancelled_pending`, hủy sequence, software StopMove/OOB đã yêu cầu, thất bại, feedback đã xác nhận dừng và chưa xác định. Physical Emergency Stop là cơ chế hardware độc lập. Thông báo hiện tại có thể khiến operator hiểu nhầm đã dừng.
- **Giải pháp và rủi ro hồi quy.** Trả kết quả có cấu trúc theo từng actuator/capability, thống nhất policy STOP, sửa mô tả tool và UI. Kiểm tra các cấu hình chỉ mở từng capability và giữ khả năng dùng stationary probe theo policy được duyệt.

### F-07 — Gripper acceptance bị đánh đồng với completion; tracking arm còn khoảng trống

- **High · Confirmed qua source.** `drivers/fairino_sdk_driver.py:139–175,671–696,701–744`; `backend/motion_manager.py:742–751,840–933`; `backend/action_manager.py:320–349`.
- **Evidence và hiện trạng.** Gripper driver trả rc qua RPC, manager đánh dấu `confirmed` ngay khi rc=0. Runner đợi cố định 0,7 s rồi tiến bước, không kiểm tra actual position, fault hoặc grip feedback. MoveJ đợi lifecycle, có kiểm tra joint target của Fairino khi vector có đủ. MoveL không đối chiếu actual TCP với đích trong completion FSM. Khi đang chạy, FSM bắt stale/disconnect và main/sub fault; không kiểm tra riêng E-stop/collision/safety stop flags trước terminal completion.
- **Kỳ vọng và tác động.** Điều kiện complete cần feedback thích hợp cho từng actuator, fresh, có quan hệ với command, và chuyển sang stopped/unknown khi feedback thiếu hoặc controller stop. Sequence hiện có thể tiến khi gripper chưa tới đích; nhánh arm có thể báo complete khi telemetry tóm tắt chưa đủ chứng minh target hoặc nguyên nhân dừng.
- **Giải pháp và rủi ro hồi quy.** Tách accepted/verified/unknown, yêu cầu tín hiệu gripper được xác minh theo controller, kiểm tra TCP/pose khi MoveL và theo dõi stop flags lúc thực thi. Việc tăng thời gian chờ do feedback cần được kiểm tra trên fake SDK trước khi hardware acceptance.

### F-08 — Transport có thể retry; unknown outcome chưa giữ inhibit

- **High · Confirmed về code và CPython 3.11; Potential về việc phần cứng thực thi lặp.** `drivers/fairino_sdk_driver.py:28–41,338–342,528–578,625–637,671–779`; `backend/motion_manager.py:172–178,706–730,851–885`, cùng `xmlrpc.client.Transport.request` của Python 3.11.9.
- **Evidence và hiện trạng.** Driver bypass vòng retry của vendor ở các đường RPC trực tiếp. Subclass transport chỉ override `make_connection`. Kiểm tra source runtime cho thấy `Transport.request` có thể gọi lại `single_request` một lần trên một số lỗi ngắt kết nối. Runner không chủ động retry step lỗi. Driver exception thành `failed`; stale/execution timeout sau khi bắt đầu thành `execution_unknown`. Hai nhánh terminal giải phóng active command mà không có inhibit riêng cho outcome chưa biết.
- **Kỳ vọng và tác động.** Mutating command có thể đã tới controller trước khi reply mất. Retry ở transport hoặc nhận run mới trước khi reconcile có thể dẫn tới tác động ngoài dự kiến.
- **Giải pháp và rủi ro hồi quy.** Transport mutating không replay tự động, phân biệt lỗi trước gửi với outcome chưa biết, cấm start mới tới khi reconcile. Giữ retry phù hợp cho telemetry read; kiểm tra hành vi timeout và lỗi kết nối bằng test double.

### F-09 — Simulation chỉ là visual preview và có thể lỗi thời

- **High · Confirmed qua source.** `web_frontend/src/pages/AIMCP.tsx:131–218,662–676`; `web_frontend/src/pages/TeachAction.tsx:109–212,266–278,934–953`; `web_frontend/src/digital_twin/RobotModel.tsx:164–220`; `backend/motion_manager.py:446–533`; `drivers/fairino_sdk_driver.py:701–744`.
- **Evidence và hiện trạng.** Preview callbacks chỉ cập nhật React state và `requestAnimationFrame`. Ghost được vẽ bằng FK và material riêng; actual pose dùng telemetry hợp lệ. Preview là nội suy khớp một lượt từ pose lúc bấm hoặc pose fallback, với timing giới hạn, nhãn gripper và wait rút ngắn. Không có physics, collision/workspace/trajectory validation trong preview. Backend có giới hạn điểm đích/step cho joint motion và driver có IK cho MoveL; những kiểm tra này không chứng minh trajectory hoặc clearance toàn phần. Preview không ràng buộc loop, version, pose đầu kỳ hoặc backend approval. HMI Teach Action có thể tiếp tục chỉnh sequence; thay đổi pose robot làm preview cũ.
- **Kỳ vọng và tác động.** Thông báo hoàn tất nên mô tả đúng mức bằng chứng. Hai thông báo hiện tại tuyên bố “an toàn để Approve & Run” hoặc các bước đã “được kiểm chứng trên 3D”. Người vận hành có thể xem nhầm animation như bằng chứng an toàn.
- **Giải pháp và rủi ro hồi quy.** Dùng lời nhắc “Đã phát xong bản xem trước 3D. Bản xem trước chỉ hiển thị chuyển động dự kiến và chưa đánh giá va chạm, vùng làm việc hoặc điều kiện an toàn khi chạy.” Hiển thị độ mới của pose và số vòng được duyệt. Kiểm tra UI vẫn phát ghost và gọi không có actuator side effect khi bấm Simulation.

### F-10 — Tool arguments, freshness và chính sách loop cần validation rõ ràng hơn

- **Medium · Confirmed qua source.** `backend/ai_assistant.py:25–56,146–148,243–395,493–501,567–576,597–601`; `backend/action_manager.py:25–74,289–293`; `backend/state_cache.py:51–63,169–184`; `backend/motion_manager.py:355–386`; `mcp_server/robot_tools.py:68–76,93–108`.
- **Evidence và hiện trạng.** Dispatcher giới hạn tên tool và từ chối tên action/point không tìm thấy; model không tự đưa góc khớp vào đường proposal dùng Teach Point. Callback dùng cast/clamp và bỏ qua step type không nhận diện, chưa có schema runtime riêng cho từng tool. Gemini bắt lỗi tool; OpenAI-compatible không có lớp bắt tương đương quanh dispatcher. Tên, label, tool outputs và lịch sử chat là dữ liệu untrusted, có thể ảnh hưởng quyết định model. Prompt có thể dẫn đến STOP side effect; demo quyết định STOP bằng từ khóa. Hai tool telemetry AI/MCP bỏ freshness; Internal AI đọc sai các trường `main_code`, `sub_code`, `estop`, `collision` so với cache. Gate controller packet freshness luôn pass, trong khi host freshness là blocker cho motion.
- **Evidence về giới hạn.** `ActionStep` bắt 6 góc hữu hạn, speed lớn hơn 0 đến 100%, force 1–100%, position 0–100%, gripper ID 1–8, wait 0,05–60 s và tối đa 100 steps ở ingress. Manager còn cap speed/delta theo cấu hình; runner dùng speed gripper 50% cố định, có thể bị cap vật lý chặn. Proposal clamp loop đến 50, tool spec có chỗ mô tả 20 và REST nhận đến 1000. Giá trị `0` nghĩa là chạy vô hạn. MCP chuẩn hóa số âm thành `0`, có thể biến giá trị không hợp lệ thành infinite loop. Actuator được mô tả là ID 2, schema cho phép các ID khác.
- **Kỳ vọng và tác động.** Reject input không hợp lệ thay vì đổi ý nghĩa, dùng giới hạn có policy cho từng thiết bị và nguồn, biểu diễn giá trị an toàn chưa biết. Prompt injection có thể tạo proposal sai ý hoặc yêu cầu STOP; dispatcher nội bộ giới hạn tool nên chưa có bằng chứng prompt tự gọi motion executor ở bề mặt chat.
- **Giải pháp và rủi ro hồi quy.** Dùng schema riêng cho tool arguments, hạn chế số steps/loops và reject kiểu sai/NaN; xác minh gripper ID từ config, phân quyền infinite loop và truyền freshness/error flags đúng tên. Giữ error shape ổn định và test provider parity với dữ liệu tổng hợp.

### F-11 — Provider, API key và read surface chưa có trust boundary đầy đủ

- **High · Confirmed về luồng dữ liệu và cấu hình; chưa quan sát lộ secret.** `backend/ai_assistant.py:59–65,161–238,455–470,525–557,656–667`; `web_api/routes/ai.py:15–45`; `web_api/main.py:179–196,208–215`; `web_api/dependencies.py:20–38,121–128`; `backend/local_bridge.py:47–52`.
- **Evidence và hiện trạng.** Config public mask key và có atomic write, nhưng key lưu dạng YAML plaintext, kể cả key ban đầu lấy từ env có thể bị persist khi cập nhật config. Gửi chuỗi rỗng giữ key cũ dù comment gợi ý có thể xóa. OpenAI-compatible nhận `base_url` do caller cục bộ cấu hình và dùng key đang giữ làm bearer. Prompt/tool outputs có thể đi đến provider đã cấu hình. Gemini đưa key vào query và lỗi transport có thể trả nguyên URL. Lỗi provider được chuyển một đoạn vào response; validation handler trả `exc.errors()` có thể chứa input. Access log thông thường ở middleware ghi method/path/request ID. Không có bằng chứng log bình thường ghi key. Read routes và WebSocket dựa vào giới hạn network của triển khai. Bridge descriptor có token ngẫu nhiên, `chmod` best-effort trên Windows.
- **Kỳ vọng và tác động.** Quyền đổi provider, truy cập secrets và disclosure telemetry/Teach data cần ranh giới rõ. Tiến trình cục bộ có quyền gọi REST hiện chia sẻ trust domain với HMI, và message lỗi hoặc lưu trữ có thể lộ dữ liệu nếu có cấu hình/điều kiện lỗi tương ứng.
- **Giải pháp và rủi ro hồi quy.** Giới hạn destination/scheme theo policy, ràng buộc secret theo provider và origin, redaction ở error/validation, hỗ trợ clear key rõ ràng và bảo vệ bằng secret store/ACL. Giữ cấu hình local provider được cho phép. Bổ sung identity cho quyền approval hẹp, giữ Phase 2.6 multi-user RBAC trong phạm vi deferred.

### F-12 — Tài liệu, ownership theo process và hợp đồng lớp driver cần đồng bộ

- **Medium · Confirmed về source/tài liệu; Potential về việc chạy nhiều process trên một robot.** `web_api/main.py:78–149,167–175`; `scripts/run_web_server.py:30–39`; `main.py:15–37`; `interfaces/robot_interface.py:49–101`; `drivers/ros2_driver.py:1–15`; `API_DOCUMENTATION.md:123–142`; `README.md:22–29`.
- **Evidence và hiện trạng.** FastAPI tạo container trong lifespan, dùng dependency injection và một worker trong launcher. Qt có driver/service riêng; tài liệu yêu cầu chỉ một app điều khiển robot tại một thời điểm. Chưa thấy lease liên tiến trình theo controller identity. `RobotInterface` có core contract và một số motion methods, nhưng các đường gripper/Hand-Guide/OOB còn dựa vào method cụ thể hoặc duck typing. Swagger metadata Phase 2.4 và tài liệu Phase 3.1–3.3 vẫn mô tả physical commands/auto-approval khác với Phase 4. Hai trang HMI có logic preview gần trùng.
- **Kỳ vọng và tác động.** Integration cần mô tả chính xác khả năng, đồng thời ngăn việc khởi tạo hai control owners và định nghĩa units, freshness, completion, stop, capability contract đủ cho driver mới. Tài liệu cũ có thể khiến người tích hợp giả định approval hoặc read-only rộng hơn hiện trạng.
- **Giải pháp và rủi ro hồi quy.** Cập nhật tài liệu theo route/driver hiện hành và bổ sung kiểm tra quyền sở hữu controller theo deployment. Tách phần preview dùng chung khi đã có test parity. Mở rộng contract theo capability với adapter tương thích cho Mock/Fairino trước khi đưa ROS 2/Vision vào.

## 6. Test Results

Môi trường Windows, Python **3.11.9**, Node **26.13.1**, dependencies Python từ venv hiện có và bản sao `node_modules`. Source, cấu hình mặc định, persistence và output build nằm trong thư mục tạm. Qt dùng `offscreen`. Python test launcher chỉ cho phép socket kết nối các listener loopback do chính test process bind. Các ca Fairino dùng fake SDK hoặc stub. Provider test dùng key giả và `local_demo`. **Không truy cập robot thật và không gửi lệnh, kể cả STOP, tới robot vật lý.**

Bản sao và log test vẫn nằm ngoài worktree trong `%TEMP%\fr5-audit-388a40fc08fe44c58e1d5cfe6fb25a9d`. Chính sách thực thi đã chặn thao tác dọn thư mục tạm.

| Lệnh thực sự chạy | Kết quả | Ghi chú |
|---|---|---|
| `python.exe <temp>/guarded_unittest.py discover -s tests -v` | **Pass** · 67 pass, 1 skipped | `68` test cases. Test SPA serving skip vì `dist/index.html` chưa tồn tại. |
| `npm.cmd run test` | **Pass** · 18/18 trong 5 files | Có cảnh báo multiple Three.js instances và Node localStorage. |
| `npm.cmd run typecheck` | **Pass** · exit 0 | Script chạy `tsc --noEmit` trên root config dùng project references. Kiểm tra referenced project được bao phủ thêm bởi build. |
| `npm.cmd run lint` | **Pass** · exit 0 | `eslint .`. |
| `npm.cmd run build` | **Pass** · exit 0 | `tsc -b && vite build`. Bundle JS khoảng 1,62 MB, 443 kB gzip, vượt ngưỡng cảnh báo chunk 500 kB. |
| `python.exe <temp>/guarded_unittest.py discover -s tests -v` sau build | **Pass** · 68/68, không skip | Test SPA serving chạy thành công cùng toàn bộ suite. |
| `python.exe -c` dùng `inspect.getsource(xmlrpc.client.Transport.request)` | **Pass** | Đọc implementation runtime của transport để đối chiếu F-08. |

| Invariant | Bằng chứng và giới hạn |
|---|---|
| Proposal không tự kích hoạt actuator | Phase 4 test quan sát kế hoạch gripper trong `local_demo` rồi gọi execute riêng; dispatcher được review. Test hiện tại không spy toàn bộ actuator calls trước khi execute. |
| AI/MCP run cần phê duyệt đúng plan | Không được enforce theo F-01/F-02. Phase 4 test kiểm tra route chấp nhận proposal payload, không tạo approval record. Không tái hiện trên endpoint vật lý hay dựng luồng khai thác. |
| Physical Read-only chặn actuation | Test Phase 3.1 với fake SDK kiểm tra motion không gọi actuator. Phân biệt stationary verification software-probe với motion/gripper, theo F-06. |
| Simulation không dispatch hardware | Xác minh source callback. Vitest hiện kiểm tra render AIMCP và ghost/read-only controls, chưa có test theo dõi network khi bấm Simulation cho cả hai trang. |
| Stale/invalid state | Phase 3.1 cover input non-finite, stale, trùng active command; telemetry suite cover source/cache/worker. Unknown controller flags còn khoảng trống F-07/F-10. |
| STOP không tự resume và không chồng execution | Phase 3.1 cover active Mock Stop và timeout/disconnect; Phase 3.2 cover OOB vượt `RobotService.lock`. Các test này chưa cover runner STOP/dispatch race, manual STOP lúc sequence wait, hay lease qua Hand-Guide/reconnect. |
| External MCP, real provider và hardware | **Skipped** cho MCP protocol end-to-end, provider thật và hardware acceptance. Tool matrix dựa trên source. |

## 7. Proposed Target Architecture

Thay đổi nhỏ nhất nằm ở ingress của sequence và trước dispatch. Giữ `ActionRunner`, `RobotService`, `MotionManager` và driver abstraction, bổ sung cơ chế lưu proposal/approval và điều phối quyền điều khiển. Thay đổi hợp đồng thực thi AI/MCP song song với việc giữ đường thực thi tay có quyền được xác minh.

```mermaid
flowchart TB
    subgraph Current
        C1[AI plan payload or MCP saved action] --> C2[Localhost and config gate]
        C2 --> C3[ActionRunner and per-step approval]
    end
    subgraph Proposed
        P1[AI or MCP proposal] --> P2[Backend validation and immutable snapshot]
        P2 --> P3[Pending approval with plan ID and expiry]
        P3 --> P4[Authorized operator reviews and approves]
        P4 --> P5[Atomic consumption and execution-time revalidation]
        P5 --> P6[ActionRunner with exclusive control lease]
        P6 --> P7[RobotService and MotionManager checks]
        P8[Stop, disconnect or relevant state change] --> P9[Invalidate plan or dispatch lease]
    end
```

1. Server resolve Teach Point/Action provenance, chuẩn hóa bước, điều kiện chạy và loop. Tạo `plan_id`, version/hash, immutable snapshot, TTL và trạng thái `pending_approval`. Trả snapshot để UI hiển thị và preview đúng dữ liệu.
2. Ghi phê duyệt riêng qua operator authority độc lập với quyền proposal của AI/MCP. Gắn quyết định với `plan_id`, version/hash, robot identity, driver, connection epoch, policy/config revision và mức lệch pose cho phép. Khi cần, dùng operator session cục bộ có danh tính hoặc quyền hạn hẹp độc lập với process MCP. Phase 2.6 RBAC rộng giữ deferred.
3. Server tiếp nhận execution theo ID, kiểm tra expiration/state, revalidate current telemetry, provenance và control lease, rồi tiêu thụ single-use authorization nguyên tử cùng chuyển trạng thái. Duplicate request trả execution ID đang có. Disconnect, STOP, điều kiện được duyệt thay đổi hoặc config/source revision không khớp làm approval mất hiệu lực. Wait không được giữ authorization qua reconnect.
4. Runner chỉ nhận snapshot từ server, kiểm tra lease và interlock trước mỗi lần dispatch. STOP vô hiệu lease và ghi outcome theo feedback. Ghi audit trail cho propose, approve, consume, dispatch, complete/stop/fail với actor, timestamps, plan hash, robot identity và correlation ID. Dữ liệu audit cần giới hạn quyền truy cập và lọc secrets.

## 8. Remediation Roadmap

| Priority | Phạm vi module dự kiến | Regression và acceptance criteria |
|---|---|---|
| **P0 · Approval và provenance** · F-01–F-03 | `web_api/routes/{ai,actions}.py`, `web_api/dependencies.py`, `backend/{ai_assistant,action_manager,position_manager,motion_manager}.py`, `mcp_server/robot_tools.py`, `AIMCP.tsx`, `robotApi.ts` | Proposal không có actuator calls. Action/point khác robot hoặc driver bị từ chối. Thiếu approval, snapshot sửa, plan hết hạn, session/config đổi, replay và hai request đồng thời đều không dispatch thêm. Một operator approval hợp lệ chỉ tạo một execution. Manual HMI và legacy MockBridge tiếp tục hoạt động. |
| **P0 · Dispatch, STOP và completion** · F-04–F-09 | `backend/{action_manager,robot_service,motion_manager,telemetry_service}.py`, `web_api/routes/{actions,motion,robot}.py`, `web_api/main.py`, `drivers/fairino_sdk_driver.py`, `AIMCP.tsx`, `TeachAction.tsx` | Với MockDriver/fake SDK và synchronization fixtures, STOP trong wait hoặc ranh giới step không phát thêm motion, nonzero STOP rc không xác nhận stopped, shutdown drain đúng thứ tự, manual/drag conflict được điều phối, reconnect không tiếp tục sequence cũ. Gripper chưa verified chặn bước sau. Mutating transport không gửi lặp trong tình huống mất reply. UI preview không gửi actuator requests và mô tả đúng bản xem trước. |
| **P1 · Reliability và security hardening** · F-06–F-11 | `backend/{ai_assistant,state_cache,config,motion_models}.py`, routes/schema/config/error handling, `mcp_server/robot_tools.py` | Fake-provider tests cho malformed args, prompt/tool output untrusted, loop và force bounds, key switching, redaction và destination policy. Freshness và unknown outcome giữ semantics trong REST, tool outputs và HMI. Hardware acceptance riêng cho mọi mode vật lý theo kế hoạch của owner. |
| **P2 · Maintainability và expansion** · F-12 | `README.md`, `API_DOCUMENTATION.md`, `PROJECT_STATUS.md`, `RobotInterface`, driver adapters, các preview components | Đồng bộ docs với API/tool contracts, regression UI trước khi gom preview, kiểm tra capability/provenance theo cùng contract trên Mock/Fairino. Jetson Vision chỉ xuất observation có timestamp, calibration/frame và provenance; ROS 2 Humble qua adapter có cùng lease, validation và lifecycle. |

## 9. Final Assessment

| Chế độ | Đánh giá |
|---|---|
| **Mock Mode** | Regression hiện có xác nhận các chu trình chính. Dùng được để phát triển và demo. Chuẩn approval cấp plan, STOP race và arbitration còn thiếu ở cả mock. |
| **Physical Read-only Mode** | Gate hiện có chặn lệnh actuation thông thường, được kiểm tra bằng fake SDK. Stationary verification có side effect software STOP theo thiết kế. Chưa kiểm tra trên hardware trong audit. |
| **Manual Physical Motion** | Có request/approval theo command ID và interlocks. Cần xác minh riêng quyền operator, các mode/capability, STOP, boundary của workspace/trajectory, feedback và trạng thái unknown trước khi mở rộng sử dụng. |
| **Teach Action Execution** | Runner dùng motion lifecycle cho từng step. Điều kiện chạy toàn sequence còn thiếu provenance, lease, completion feedback của gripper và STOP nhất quán. |
| **Internal AI Assistant Execution** | Read/proposal có boundary trong dispatcher. STOP là thao tác trực tiếp. Backend execute thiếu bằng chứng operator approval cấp plan. Xử lý P0 trước khi dùng AI điều khiển phần cứng. |
| **External MCP Execution** | Legacy tools có pending Mock và Qt approval. REST-backed execution cần P0 vì có thể khởi chạy Teach Action đã mở quyền mà thiếu approval của người vận hành. |
| **Vision và ROS 2** | Có đường mở rộng qua telemetry contract và `RobotInterface`. `ROS2Driver` đang là placeholder. Giữ Vision ngoài quyền actuation và chuẩn hóa timestamps, calibration, frame transforms, provenance và control ownership. |

Software verification trong báo cáo gồm source review và regression trên MockDriver/fake SDK. Hardware acceptance mà Project Owner đã xác nhận trước audit là thông tin bối cảnh; audit này không lặp lại acceptance đó. Functional safety certification cần quy trình và chứng cứ riêng cho toàn bộ hệ thống đang triển khai. Các kết quả ở đây không xác lập chứng nhận đó.

# A1.5 — Gateway Transport Decision

Ưu tiên thiết kế HTTPS REST + authenticated WebSocket. Chốt protocol cùng R1, sau proof bằng Fake Gateway và Fake Hardware. Jetson trao đổi ROS bằng actions cho planning/execution, service cho bounded request và topic cho actual state. Windows không cần ROS 2 install cho phương án ưu tiên.

| Phương án | Windows / Jetson | Auth và authorization | Telemetry, request, long-running, cancel và lỗi | Độ phức tạp / bảo trì |
| --- | --- | --- | --- | --- |
| HTTPS + WS | Python HTTPX/FastAPI phù hợp stack; ARM64 cần thử TLS/CPU | Service credential/cert, scoped routes, lease; WS handshake có scope đọc | REST resource ID, poll/reconcile, explicit cancel và errors typed; WS sequence, bounded backpressure | Thấp nhất cho prototype; phải viết schema, event replay/resync và idempotency. |
| rosbridge WS | Client WS đơn giản, ROS bridge trên Jetson | Graph-surface rộng nếu không đặt policy; cần lớp allowlist và identity riêng | Topic/ROS semantics phong phú nhưng command ownership/cancel/audit không tự có; không hợp public motion gateway | Phù hợp tooling nội bộ cô lập; tăng burden thu hẹp permissions. |
| gRPC | Generated Python clients và HTTP/2 trên hai bên, phụ thuộc toolchain/proxy | TLS/mTLS, call metadata, policy scoped phía server | Unary/stream typed; cancel RPC không tương đương cancel motion, vẫn cần resource ID và reconciliation | Contract generation tốt nếu nhiều client; thêm protobuf/HTTP2 deployment và debug. |
| Native ROS 2 trên Windows | Cần Humble/RMW và Windows toolchain tương thích thực tế; Jetson dùng DDS nội bộ | DDS/SROS2 enclaves/discovery và policy cần vận hành; operator identity vẫn cần application | QoS/actions native nhưng coupling network/graph và restart correlation vẫn cần xử lý | Cao nhất cho PC doanh nghiệp; proof chỉ khi có nhu cầu đặc biệt. |

REST là control plane, WS là observational plane. Giới hạn API vào private authenticated link, scope read/plan/execute/cancel/stop, request limits và bounded retries chỉ cho đọc. Browser tiếp tục dùng FastAPI. Private ROS graph giữ sau Jetson gateway, tránh mở controller actions/topics cho client Windows.

A4/R1 benchmark fake arm và telemetry có burst/mạng chậm, kiểm tra TLS dưới account Windows, ws reconnect, schema negotiation, failure/redaction. Quyết định lại nếu gateway không đáp ứng latency/read-rate mục tiêu do R1 thống nhất. [ROS 2 Actions](https://github.com/ros2/ros2_documentation/blob/humble/source/Concepts/Basic/About-Actions.rst), [MoveIt Humble controllers](https://moveit.picknik.ai/humble/doc/examples/controller_configuration/controller_configuration_tutorial.html)

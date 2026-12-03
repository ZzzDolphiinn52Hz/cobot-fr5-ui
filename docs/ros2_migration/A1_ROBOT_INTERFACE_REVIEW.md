# A1.3 — RobotInterface Compatibility Review

[RobotInterface](../../interfaces/robot_interface.py) khai báo abstract sync `connect/disconnect/get_status/move_home/open_gripper/close_gripper/stop`. `get_status` trả frozen `RobotStatus`; nhóm MoveJ, MoveL, Jog, speed override, enable có stub `NotImplementedError` và kiểu return `int`. Capability mặc định là driver unknown, không physical motion, danh sách rỗng và stop chưa verified. Nhiều phương thức được gọi theo convention (`stop_out_of_band`, `verify_stationary`, reset, Hand-Guide, gripper detail) và `get_status(fast=...)` chưa nằm trong contract abstract. Interface không quy định timeout, partial failure, cancellation, hay quyền gọi song song OOB.

| Interface / data | MockDriver | FairinoSDKDriver | Future ROS2Driver |
| --- | --- | --- | --- |
| Lifecycle | In-process simulation | RPC/CNDE lifecycle inc. bounded reads theo path | Session handshake, robot/model/epoch match, bounded HTTP, stream health riêng; connect chỉ mở read session. |
| RobotStatus | Synthetic joint/pose/status | Typed nhưng nullable, raw vendor modes, codes, frame, tool IDs | Map từ gateway actual; thiếu nguồn giữ null/unknown. Không suy ra servo/fault/gripper từ joint stream. |
| Commands | Mock sync receipt và simulated feedback | SDK return/exception và status sau đó | Ghi nhận plan/execute/cancel receipt có ID; result/state riêng. Stub ngoài capability từ chối rõ ràng. |
| Safety and completion | Behavior testable | Controller bits, freshness, completion and observed position | Independent readiness, freshness và stop evidence; HTTP/ROS action acceptance không đủ. |

## Boundary và đề xuất interface

- Gateway wire dùng metre/radian, quaternion `[x,y,z,w]`, joint names + model fingerprint + map version, frame IDs cho base/flange/TCP/tool, timestamp/generation, wrench N/Nm kèm frame. Adapter validate finite, dimension, unique names, order/sign/offset đã định danh, source và age, rồi đổi sang các field hiện tại `joints_deg`, `tcp_mm_deg` cho consumers cũ. Quy đổi chiều ngược lại khi gửi intent đã được map. Joint prismatic nếu có khai báo theo metre, không dùng rule deg.
- Orientation nội bộ remote giữ quaternion; chỉ tạo Euler legacy sau khi xác minh axis order, intrinsic/extrinsic, tool/workobject transform và singularity bằng fixtures so với FR5. Unknown convention thì field legacy null, vẫn có pose quaternion version mới. Tách TF lookup time khỏi UTC; state mất freshness không được dùng cho approval.
- A5 đề xuất typed `DriverCapabilities` gồm `supported/unavailable/unknown`, constraints, semantics version, feedback source và controllability; read/planning/execution/stop protocols có deadline rõ, kết quả typed `accepted/rejected/unknown` với correlation IDs. Tách read-only adapter khỏi execution methods, giữ compatibility shims cho abstract methods hiện tại đến khi callers migrate.
- Lỗi chuẩn hóa unsupported, identity/schema/frame/units mismatch, denied, stale, busy, timeout và outcome unknown. Giữ vendor code kèm namespace chẩn đoán tùy chọn, UI không diễn giải nó như code chuẩn. Timeout ghi rõ operation và phase dispatch.
- Sync boundary dùng bounded I/O ngoài ASGI loop. Không giữ state/manager lock qua network; stream worker cập nhật snapshot immutable; STOP cần kênh độc lập với polling/dispatch queue. Jetson kiểm tra thời điểm thực thi. Golden tests cho joint map, quaternion, orientation round trip và unknown/null trước A6.

Tài liệu đơn vị và rotation. [ROS REP 103](https://github.com/ros-infrastructure/rep/blob/master/rep-0103.rst)

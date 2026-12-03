# A1.7 — Motion Ownership & Single Command Authority

| Nguồn | Đường hiện tại | Đánh giá |
| --- | --- | --- |
| Manual Web HMI | REST motion request → approve → service/manager → driver | Một command active trong process. Số lần click và người phê duyệt là hai khái niệm riêng; localhost không chứng minh identity. |
| Teach Point Replay | UI tạo MoveJ từ điểm đã lưu, gửi motion endpoints | Qua manager; kiểm tra provenance driver hiện tại chưa đủ cho robot/tool mapping. |
| Teach Action | Runner start qua route HMI; mỗi move/gripper step gọi request + approve nội bộ | Runner lock chặn hai runner. Manual request có thể chen giữa step hoặc trong wait, chưa có sequence-wide reservation. |
| Internal AI / external MCP | Proposal queue → operator execute route → ActionRunner; STOP gọi control riêng | Công cụ plan không tự phê duyệt; TTL/single-use/context. Legacy MCP home/gripper chỉ mock qua LocalBridge; legacy RobotService.decide gọi driver và đi ngoài manager. |
| Hand-Guide | Route/runner → driver.set_drag_teach trên telemetry worker | State riêng, bypass manager arbitration. Gripper qua manager theo step; không có lease chung cho cả sequence. |
| Qt, script/vendor tooling, future Vision/ROS | Qt instance có lock riêng; vendor tools ngoài app; Vision và remote chưa có runtime | Khóa process-local không loại trừ client khác; future tasks chỉ tạo proposal theo policy chung. |

## Races và lifecycle

- Request đồng thời được serialize ở worker và manager, nhưng bảo vệ phạm vi một command, có nhánh source khác. STOP bỏ qua SDK worker và service lock trước send, vẫn chờ manager lock nếu dispatch đang giữ. STOP giữa final check và handoff cần test deterministic. Vendor bounded send hoặc RPC acceptance có thể kết thúc trước báo cáo actual.
- `PlanApprovalQueue` kiểm TTL và context lúc consume. Single-use không tự ràng buộc toàn bộ sequence sau start. A2 cần xử lý plan hết hạn khi chờ acceptance, và phân biệt TTL phê duyệt với lease thời gian chạy. Runner có stop event và connection epoch; browser disconnect chỉ đóng observation. Unknown outcome/reconnect không phải bằng chứng dừng, và cần giữ inhibit qua process restart.
- Tách cancel pending, cancel active, software stop và hardware E-stop. Đòi terminal result lẫn fresh physical feedback theo policy. Không đánh đồng mock status, HTTP 200 hoặc timeout với stationary.

## Trách nhiệm đề xuất

Windows MotionManager giữ application-level validation, proposal/approval, audit và task monitoring. Jetson là authority cuối cùng cho physical execution trong ROS2_REMOTE, kiểm tra readiness, exclusive ownership, scene/start state, dispatch và feedback. Authority legacy do mode SDK kiểm soát riêng qua exclusive transition, không cùng tồn tại.

Lease ràng buộc principal/robot/session/epoch/task, TTL monotonic phía Jetson, giữ xuyên step, wait và gripper. Admission atomic quản lý owner hiện tại, sequence và command; Manual, Teach, AI/MCP và Vision áp dụng cùng policy. Không cầm lock qua I/O chậm. STOP dùng admission ưu tiên độc lập, có quyền stop riêng, inhibit và generation invalidate. A3 xác nhận behavior khi mất contact và cancel failure trên Fake Hardware trước nghiệm thu R6.

Lưu audit mapping Windows command/proposal ID ↔ Jetson execution/ROS goal và boot ID. Khi network fail, Windows clear approvals, disable writes và query existing command khi reconnect. Jetson tiếp tục local supervision theo policy mất lease đã duyệt. Chỉ mở quyền mới sau reconciliation kết quả hoặc verified stationary/release theo quy trình; không suy luận từ browser đóng hoặc lease hết hạn. A2 test manual-vs-sequence và A3 test mất response sau dispatch/cancel.

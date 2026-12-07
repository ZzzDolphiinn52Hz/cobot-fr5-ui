# A1.8 — Exclusive Driver Mode

| Mode | Active path | Guard |
| --- | --- | --- |
| MOCK | MockDriver, dữ liệu simulated | Không hardware; không dùng chọn MOCK để xóa trạng thái physical chưa reconcile. |
| FAIRINO_SDK | Windows driver trực tiếp, Jetson physical writes disabled | Xác minh Jetson/controller đã release, không còn active execution và lock authority được cấp riêng. |
| ROS2_REMOTE | Windows Gateway client, Jetson execution owner | Không khởi tạo physical SDK driver. Gateway initial read-only; active control cần lease được cấp có thẩm quyền. |

Backend config chọn mode và policy. UI phản ánh mode, không là authority. Trạng thái persist và reconcile khi boot; process lock chỉ cô lập trong process/host. Cần xác minh phương án controller/cell hoặc quyền truy cập mạng hỗ trợ ngăn hai đường ghi, bao gồm Qt/vendor tooling. Tính độc quyền không dựa vào hai checkbox hoặc một tín hiệu heartbeat. Không tự chuyển mode khi lỗi.

```mermaid
stateDiagram-v2
  [*] --> Inhibited
  Inhibited --> Mock: explicit mock isolation
  Mock --> Inhibited: owner requests physical mode
  SDK --> Draining: approved transition
  Remote --> Draining: approved transition
  Draining --> Inhibited: terminal and physical release proven
  Draining --> Unknown: evidence missing
  SDK --> Unknown: ownership lost
  Remote --> Unknown: ownership lost
  Unknown --> Inhibited: reconcile and authorized release
  Inhibited --> SDK: SDK exclusivity verified
  Inhibited --> Remote: Gateway exclusivity verified
```

Dừng nhận mới, invalidate plans/leases, drain/cancel theo policy, xác minh feedback và release, rồi mới activate path khác bằng operator authorization. Khi evidence thiếu phải giữ inhibit, kể cả restart. Test Fake Gateway với hai process và stale owner, simulate partition một chiều/reboot; không có overlap write authorization. R1/R6 cần xác minh controller behavior và gateway/legacy interlock. A1 chỉ ghi thiết kế.

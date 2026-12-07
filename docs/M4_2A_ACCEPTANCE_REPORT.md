# TeleKin — Biên bản nghiệm thu M4.2a (Simulated Vision Pick & Place)

**Ngày:** 07/12/2026 • **Phạm vi:** GenericSystem PoC, ROS 2 Humble • **Trạng thái:** DỰ THẢO, chờ quyết định của Project Owner

## 1. Phạm vi nghiệm thu

M4.2a: Windows HMI chọn vật thể mô phỏng từ registry của Gateway (contract v0.5), lập kế hoạch bằng `object_id` + `place_position_m`, preview, phê duyệt, thực thi tám stage trên Jetson (GenericSystem), hiển thị object trong Digital Twin, và hủy giữa chừng.

**Ngoài phạm vi:** camera thật, calibration, tracking, M4.2b, M4.3, M5, robot FR5 vật lý, độ chính xác gắp thật, sim-to-real.

## 2. Phiên bản được nghiệm thu

| Thành phần | Repo / branch | Commit |
|---|---|---|
| Jetson | cobot-fr5-ros2 / `feature/m4.2a-vision-pick-place` | `e67c19f6619bc89e58347fd79123c82a3b2a3abc` |
| Windows | cobot-fr5-ui / `feature/m4.2a-vision-task-control` (trên `52bd1d5`) | `c2907da` |

Hai branch đã có trên remote; chưa merge vào `main`. Jetson còn một thay đổi local chưa commit ở `docs/DEPTH_CAMERA_STEP_BY_STEP.md`, nằm ngoài M4.2a.

## 3. Bằng chứng, phân theo mức

| Mức | Bên | Kết quả | Nguồn |
|---|---|---|---|
| Implementation | Jetson, Windows | Có commit/push như mục 2 | Remote GitHub, đã đối chiếu SHA ngày 07/12 |
| Automated test | Jetson | 28/28 targeted (chạy lại 07/12: 28 passed, 1 cảnh báo DeprecationWarning của anyio) | Agent Jetson qua SSH |
| Automated test | Windows | Python 22/22 targeted, Vitest 29/29, `tsc -b`, `vite build`, ESLint sạch trên file đã sửa | Báo cáo Agent Windows, chưa chạy lại độc lập |
| Live verification | Jetson + Windows | Xem mục 4 | Ảnh chụp màn hình và output lệnh của Owner, 07/12/2026 |
| Owner acceptance | — | Chờ mục 7 | — |

## 4. Kết quả live (Windows backend `driver=ros2` → Gateway Jetson 192.168.10.2:8081, v0.5)

| # | Tiêu chí | Kết quả | Bằng chứng |
|---|---|---|---|
| 1 | Gateway v0.5 khởi động sạch, registry mô phỏng ban đầu | ĐẠT | `schema 0.5`, `source=simulated`, `frame_id=base_link`, `stale=false`, `calibration_valid=false`; `sim_red_01` available, `[0.4,0.1,0.2]`, rev 1; không token → HTTP 401 |
| 2 | Chọn nguồn Simulated và object trên Task Control | ĐẠT | Ảnh: pick pose từ registry, `depth_valid=false`, `calibration_valid=false`, nhãn "Not a physical calibration" |
| 3 | Plan chỉ bằng `object_id` + `place_position_m` | ĐẠT | Ảnh: 8 stage (152/38/0/38/181/55/0/54 điểm; Grasp/Release 0 điểm) |
| 4 | Approve → execute, object bám gripper khi mang | ĐẠT | Ảnh khi `Stage: transfer`: `attached`, pose registry đổi `[0.404,-0.191,0.339]` → `[0.387,-0.220,0.329]`, cube bám gripper trong Digital Twin |
| 5 | Hoàn tất, pose cuối khớp registry | ĐẠT | Ảnh: `succeeded`, đủ 8 stage, `Attached: none`, `sim_red_01` available, `[0.350,-0.200,0.200]` = Place XYZ |
| 6 | Cancel giữa Transfer, giữ ownership, không tự thả vật, chặn task mới | ĐẠT | Ảnh: `cancelled`, `Attached: sim_red_01` (rev 2), thông báo "scene/gripper reconciliation required", Plan/Approve bị khóa (khớp `manager.py:134`) |
| 7 | Restart Gateway đưa registry về ban đầu | ĐẠT | Output lệnh `curl`: rev 1, `[0.4,0.1,0.2]`, available |
| 8 | Chạy lại đủ vòng sau restart, `succeeded` | ĐẠT theo báo cáo của Owner | Chưa có ảnh/log kèm theo trong biên bản này — nên đính kèm |

Lần chạy 04/12 trước đó cũng ghi nhận: execution `ef7a3020-c62e-4a5a-bb3a-622ef8d69cab` succeeded, đủ tám stage.

## 5. Giới hạn của bằng chứng (không nên bỏ qua)

- **Chỉ mô phỏng logic.** GenericSystem mô phỏng trạng thái khớp. Việc "mang vật" là attach logic trong planning scene + FK từ joint feedback; không có tiếp xúc, lực kẹp hay trượt. Trạng thái gripper hiển thị là suy luận (`closed (inferred)`).
- **Một fixture:** chỉ `sim_red_01` (cube 0,04 m). Chưa chứng minh nhiều vật thể.
- **Orientation chưa được thử:** cube luôn có quaternion đơn vị `[0,0,0,1]`, nên chưa kiểm tra hiển thị/chuyển động khi object có xoay.
- **Planning scene so với registry:** trên Windows chỉ thấy registry và Digital Twin. Việc khớp `GetPlanningScene` được Jetson xác nhận ở demo 04/12, chưa kiểm lại trong lượt chạy 07/12.
- **Số revision** phụ thuộc lịch sử chạy (rev 5 sau một lần hoàn tất khi đã có lượt trước đó); không phải tiêu chí đạt/trượt.
- **Cancel:** mới thử một lần, ở cuối stage Transfer; chưa thử ở mọi stage.
- **Reconcile chỉ bằng restart.** Chưa có thao tác reconcile trong API/UI; tài liệu M4.1 xác định restart phiên fake là quy trình PoC.
- Tôi (người soạn) đã đối chiếu diff stat và hành vi qua ảnh/output, chưa đọc từng dòng code Windows.
- Không có độ chính xác gắp thật, không có calibration, không bằng chứng sim-to-real; đây không phải tỷ lệ thành công thống kê.

## 6. Ghi nhận / nợ kỹ thuật phát sinh (không chặn nghiệm thu)

1. Nhãn "Fake Gateway only" trong `TaskControl.tsx:65` là chuỗi tĩnh, dễ gây hiểu nhầm là đang chạy fake Gateway của test; nên đổi thành "GenericSystem (fake hardware)".
2. Snapshot Gateway có thêm trường `grasp_candidate_valid`, chưa có trong danh sách trường của contract v0.5; cần cập nhật tài liệu contract.
3. `VisionClient` có thể bỏ qua sequence reset sau khi Gateway restart (rủi ro đã biết); cách giảm nhẹ: restart backend Windows sau mỗi lần restart Gateway.
4. Tài liệu trạng thái (`PROJECT_STATUS.md` hai repo) chưa phản ánh M4.2a Windows. Gợi ý nội dung khi được yêu cầu cập nhật: "M4.2a Windows: IMPLEMENTED (c2907da), LIVE VERIFIED trên GenericSystem ngày 07/12/2026 (simulated source, plan/execute/cancel); calibration thật và M4.2b chưa làm."

## 7. Quyết định của Project Owner

- [ ] ACCEPTED — M4.2a (simulated vision, GenericSystem) trong phạm vi mục 1
- [ ] ACCEPTED với điều kiện: ______________________________
- [ ] CHƯA NGHIỆM THU: ______________________________

Đề xuất: nếu chấp nhận, ghi rõ "không bao gồm calibration thật, tiếp xúc/gắp thật, hay robot vật lý".

Người nghiệm thu: ______________________  Ngày: ____ / ____ / 2026

## 8. Bước tiếp theo theo roadmap

1. Cập nhật status docs (Windows, Jetson) sau quyết định ở mục 7.
2. M4.3: thiết kế contract multi-object sorting (stable IDs, destination registry, tuần tự, revalidate từng object, batch ownership, cancel).
3. Chuẩn bị calibration song song (bảng ChArUco, cặp điểm đo độc lập, dung sai).

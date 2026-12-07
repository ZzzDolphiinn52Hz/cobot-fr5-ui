# A1.12 — Testing & Migration Strategy

## Kiểm thử thực tế của baseline

Windows PowerShell được gọi từ WSL, trong workspace Windows. Python dùng `.venv\Scripts\python.exe` hiện có với `QT_QPA_PLATFORM=offscreen` và `FR5_WEB_CONFIG` trỏ cấu hình mock mặc định. Source tests dùng MockDriver, fake SDK, TestClient và loopback. A1 không mở session với FR5 hoặc thiết bị ngoại vi thật.

| Lệnh | Kết quả tại `0d6336b` |
| --- | --- |
| `.venv\Scripts\python.exe -m unittest discover -s tests -v` | 92/92 OK, 29.071s. Output tại `.runtime/a1-python.log` trong workspace, file ignored. |
| `npm.cmd run typecheck` | Pass. |
| `npm.cmd run lint` | Pass. |
| `npm.cmd run test` | 23 pass, 1 fail. Baseline `src/tests/uiAndPages.test.tsx:252`, test “reviews pending MCP steps and previews them without dispatching” tìm `Simulate 3D` trong `strong` và không thấy. Three.js và React Router có warnings. |
| `npm.cmd run build` | Pass khi chạy riêng sau Vitest, `tsc -b && vite build`. Vite cảnh báo bundle JS > 500 kB. |

Không sửa UI hoặc test để làm xanh A1. Frontend regression gate còn mở. Báo cáo pass/fail là bằng chứng thực tế, không thay thế acceptance phần cứng.

## Các lớp test cho A2–A11/R

| Phase/Fixture | Scenarios và assertion |
| --- | --- |
| A2, A3 / deterministic Mock | Hai motion requests đồng thời, manual trong wait, gripper và Hand-Guide cùng authority; expiry khi đợi; browser disconnect, STOP trước/trong dispatch, cancel failure, unknown outcome, no write after inhibit. Dùng barrier để ép race và spy số lần dispatch. |
| A4 / Fake Gateway contract | Gateway unavailable, invalid auth, unsupported capability, wrong identity, schema mismatch, stale state, unit/joint map/frame mismatch; fail-closed và errors structured. Shared versioned fixtures ở hai repo, positive/negative schema parity. |
| A5, A6 / normalized fake feedback | Map tên, sign, offset, quaternion, deg/mm conversions, optional fields null, clock skew và stale joint state. Verify reconnection/resync không auto grant control. |
| A7 / Fake Hardware + gateway | Plan expiration, start-state mismatch, scene change, duplicate execution and conflicting payload, execution timeout/mất response, gateway restart, Windows reconnect, network disconnect during execution, cancel failure. Record correlated outcome hoặc unknown. Verify durable idempotency và no replay. |
| A8 / dual-process fixture | SDK và ROS2 mode conflict, stale owner, failed release, restart/partition. Assert zero overlap write ownership, zero auto fallback. |
| A9 / auth integration | Token/cert invalid, wrong role/audience/robot/lease, permission revoke, plan replay, cross-origin WS, AI/MCP bypass attempt. Verify audit/redaction và no unauthorized side effects. |
| A10/A11 / frontend + fake feed | Actual/target/planned/simulated separation, invalid mapping, clock/jitter, stale visual, expired scene, preview no hardware dispatch. |
| R2–R5 / Jetson Fake Hardware | Launch ROS, capture actual joint feedback, MoveIt plan → controller action → result, pose/frame parity, measured queue/stop and fault cases. Read-only integration trước controlled execution. |
| R6 / supervised acceptance | Hardware tests là phase riêng. Robot và gripper chỉ sau owner approval cho test plan, cell procedure và prerequisites A2/A3/A8/A9. |

Mỗi test ghi inputs, request/command/goal IDs, epochs, expected ownership, actual observed transition và asserts trên fake hardware. Regression Mock/SDK fixture chạy ở mỗi phase, schema compatibility chạy cả hai repo. Gate rollout theo thứ tự contract review → Fake Hardware → read-only → authorized execution in fake environment → supervised acceptance. Tooling A1 dùng dependency sẵn có, không cài ROS 2 trên Windows.

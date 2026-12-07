# A1.10 — Teach Point, Teach Action & AI/MCP Migration

`PositionManager.save_snapshot` lưu driver, controller identity hiện là IP, joints/TCP, units, capture/telemetry timestamps, tool/workobject ID và validation state. Nó chưa lưu model hash, joint mapping, explicit frame or calibration revision; chỉ cho provenance mock/fairino. `ActionManager` partition theo driver, normalized steps giữ raw joints và label, không nhất thiết có tham chiếu Teach Point bất biến. Cần schema version extension và provenance per artifact/step, giữ bản legacy và đánh dấu chưa hợp lệ cross-driver.

| Intent | Candidate remote mapping | Admission |
| --- | --- | --- |
| Saved MoveJ / Home | Joint goal plan hoặc named goal theo model | Match robot serial/model hash, joint map, frame/calibration/tool/workobject; fresh start and plan validity. |
| Native MoveL | Capability Cartesian path với profile xác minh | MoveIt pose goal có thể chọn đường khác; reject nếu requested linear semantics chưa hỗ trợ. |
| Wait | Bounded task phase xử lý trong owner lease | Không nhả sequence authority trong wait. |
| Gripper percent/force | Named calibrated end-effector goal qua gateway | Validate device identity, units/polarity và verified feedback. Không chuyển thẳng ID 2 thành giả định mặc định. |
| Jog, enable/reset, Hand-Guide | Deferred/separate capability/policy | Reject typed unsupported khi chưa có R1/R6 evidence; AI không cấp servo enable/reset. |
| AI/MCP/Vision-generated task | Structured proposal, allowlisted typed intent | Operator approve exact immutable snapshot, auth và final gateway arbiter. |

Legacy Teach Points giữ nguyên, migration dùng bản copy, explicit validation map từ model/tool, re-teach hoặc phê duyệt provenance có kiểm chứng, không auto replay. Teach Actions chứa nhiều bước giữ một execution owner, kiểm từng step theo scene/start freshness; invalidation thì Dừng/Replan và xin duyệt revision mới.

Devmate/chat giữ provider orchestration/server-side PAT và tool calling, tool schema lọc theo capability/role, data minimization và consent công ty. External MCP stdio giữ read/propose, route stop riêng cần scope. Không có prompt hoặc MCP client nào phê duyệt thay operator, cấp lease, gọi Jetson trực tiếp hoặc publish trajectory. System prompt là hướng dẫn; backend policy mới là enforcement. [Plan approval](../../backend/plan_approval.py), [Action routes](../../web_api/routes/actions.py), [AI routes](../../web_api/routes/ai.py), [MCP tools](../../mcp_server/robot_tools.py).

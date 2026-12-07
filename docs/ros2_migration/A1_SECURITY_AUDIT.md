# A1.11 — Security Audit

Đánh giá tĩnh baseline, phạm vi TeleKin và boundary với Jetson. Phase 2.6 deferred trong lịch sử; identity, authorization và ownership là prerequisite cho remote physical write.

| Boundary | Hiện trạng từ source | Priority / biện pháp |
| --- | --- | --- |
| Operator identity và RBAC | `RequestContext` mặc định local_unauthenticated, `CommandAuthorizer` dựa localhost/driver/unlock. Plan IDs và UI approval không chứng minh người thao tác | P0 trước remote write. Authenticated operator session và scoped roles cho observer/planner/operator/stop/maintainer. Bind approval với immutable plan, principal, robot, epoch và expiry, audit deny/allow. |
| Browser HTTP / WS | FastAPI mặc định loopback, CORS allowlist với credentials off; WS read-only, nhận ping và chưa có operator auth/origin gate. Một số GET đọc state/diagnostics | P0 trước mở surface. Bind loopback; unauthenticated LAN access cấm. Origin/session checks, anti-CSRF theo auth profile, WS scope, bounded queue/rate limits. CORS không thay thế auth. |
| Windows → Jetson | Chưa có gateway runtime | P0 TLS hostname/CA verify, separate service identity, short-lived least privilege, private network allowlist, lease/anti-replay, explicit auth for STOP. Không expose DDS/rosbridge chung. |
| MCP / LocalBridge | MCP stdio REST calls không gắn credential riêng; LocalBridge có token ngẫu nhiên, exact Host, loopback, descriptor file; chmod Windows best effort; software STOP có thể được yêu cầu ngoài HMI | P0 tách scope proposal/read và controlled STOP, ACL Windows descriptor, rotate/cleanup, safe errors. Không gọi trực tiếp gateway từ MCP. |
| AI / Devmate | API keys/PAT server-side YAML cho UI-saved credentials, mask cố định, bearer/x-goog headers; shared transport sanitize provider errors và trace; proxy settings configurable | P1 kiểm ACL/credential vault, egress host/cert policy, redaction logs và telemetry tối thiểu. Không reuse PAT cho auth gateway và không forward Windows password. |
| Logging/error/schema | Correlation ID có sẵn; legacy service/bridge/MCP có nhánh đưa raw exception/error text; state có thể lộ controller identity và job data | P1 redaction by construction, structured events, scope reads, retention và access, suppress URLs/query/body chứa secrets. |
| Git/secrets | File AI local đã bị bỏ tracking; ignore patterns có sẵn. Một số file robot/Teach local đã track từ trước, ignore không thay đổi index | P0 xác minh revoke credential cũ; inventory file nội bộ bằng filename-only, review trước khi share/push. Thiết kế release sạch theo policy. |

## Kiểm chứng Git không hiển thị giá trị

Dùng `git log --all --format=%h -- config/ai_settings.local.yaml` để xác định commits liên quan, và `git grep -l` trên biểu thức field `api_key` của historical snapshot để chỉ in filename. Historical commit `33413d2` chứa credential field trong `config/ai_settings.local.yaml`; báo cáo Phase 4.2.2 ghi nhận key Gemini bị lộ. Kiểm tra cấu trúc field xác nhận historical exposure theo báo cáo, không xác minh giá trị hoặc key còn hiệu lực. `086b417` bỏ tracking file, file không có trong index baseline. Revoke/rotate key đã commit, rà usage và xử lý lịch sử theo quyết định riêng. A1 không rewrite Git history hay chép secrets vào docs. [Phase 4.2.2](../../PHASE_4_2_2_DEVMATE_INTEGRATION_REPORT.md).

Trước physical motion cần test credential sai/hết hạn, wrong scope/robot/session, expired approval/replay, gateway restart, ACL descriptor, spoofed client, disabled legacy path và untrusted TLS. Tách network robot, link Windows–Jetson và AI provider egress. A9/final R1 contract review phải có owner identity và provenance của auth proof.

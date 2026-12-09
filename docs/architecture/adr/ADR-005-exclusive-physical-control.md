# ADR-005 — Exclusive physical control

## Status

Proposed — transition/ownership evidence pending R1.

## Context

SDK process và ROS controller cùng có thể truy cập một FR5. Lock Python chỉ có giá trị trong một instance.

## Decision

Ba mode backend MOCK, FAIRINO_SDK, ROS2_REMOTE. Chỉ activate physical mode khi release path cũ đã được xác nhận. Unknown giữ inhibit.

## Alternatives

Mode toggle chỉ ở UI hoặc tự fallback SDK.

## Consequences

Cần chứng minh độc quyền ở boundary controller/network/cell và test nhiều process.

## Trade-offs

Chuyển mode cần quy trình, đổi lại tránh hai đường điều khiển cùng lúc.

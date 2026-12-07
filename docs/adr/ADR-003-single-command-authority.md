# ADR-003 — Một physical execution authority

## Status

Proposed — pending joint review with R1.

## Context

ActionRunner hiện có lock riêng, còn per-command lock không giữ toàn bộ sequence. Network timeout có thể không rõ outcome.

## Decision

Windows quản lý intent/approval; Jetson là arbiter vật lý cuối trong ROS2_REMOTE, với lease và durable execution correlation.

## Alternatives

Cho cả Windows và Jetson tự quyết dispatch, hoặc chỉ dựa worker serialization.

## Consequences

Cần sequence-wide reservation, STOP policy riêng và inhibit khi unknown xuyên reconnect/restart.

## Trade-offs

Tăng độ phức tạp lease/reconcile để tránh double-dispatch và tranh quyền.

# ADR-004 — Restricted ROS 2 Gateway

## Status

Accepted — boundary Project Owner; HTTPS/WS proposal pending R1.

## Context

Windows và Jetson tách môi trường, client cần narrow API thay vì quyền trên ROS graph.

## Decision

Chỉ đưa scoped gateway ra private link. REST HTTPS + authenticated WS là phương án ưu tiên thử, chưa chốt protocol. DDS/actions nội bộ Jetson.

## Alternatives

rosbridge, gRPC hoặc native DDS trên Windows.

## Consequences

Cần schema, operator/service auth và bounded telemetry; không expose public ROS motion API.

## Trade-offs

HTTP phù hợp stack, nhưng idempotency và action reconciliation phải do contract chịu trách nhiệm.

# ADR-006 — Kiến trúc hai repository

## Status

Accepted — phạm vi A1 của Project Owner; ownership/versioning pending R1.

## Context

Application Windows và Robotics/Perception Jetson có runtime và dependency khác nhau.

## Decision

cobot-fr5-ui sở hữu ứng dụng, adapter và docs A1; cobot-fr5-ros2 sở hữu ROS core/gateway/perception theo thỏa thuận. Đồng bộ contract bằng versioned fixtures.

## Alternatives

Monorepo, vendor copy qua lại hoặc self-host toàn bộ trên Jetson ngay.

## Consequences

Cross-repo acceptance và compatible revisions cần được ghi. A1 chỉ ghi tài liệu repo UI.

## Trade-offs

Deploy độc lập, đổi lại nhịp release phải phối hợp contract; Track D deferred.

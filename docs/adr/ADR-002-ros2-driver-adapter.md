# ADR-002 — ROS2Driver là remote adapter

## Status

Accepted — hướng Project Owner; method/DTO pending R1.

## Context

Placeholder tồn tại, factory mới chọn mock/fairino và Windows không cần ROS runtime để render UI.

## Decision

Hoàn thiện ROS2Driver như adapter sau RobotInterface, đọc gateway Jetson và normalize DTO ở boundary; rollout read-only trước.

## Alternatives

Native ROS 2 Windows, chạy app trên Jetson hoặc nhúng SDK vào adapter.

## Consequences

Planning/IK và trajectory còn trên Jetson; adapter có contract/version, TLS và capability discovery.

## Trade-offs

Ít dependency Windows, thêm network failure và mapping cần tests.

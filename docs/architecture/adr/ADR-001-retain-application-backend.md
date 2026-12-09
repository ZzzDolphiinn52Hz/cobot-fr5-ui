# ADR-001 — Giữ application backend

## Status

Accepted — Project Owner.

## Context

TeleKin đã có FastAPI, service, motion validation, Teach Actions, AI/MCP và React. ROS 2 mang lại planning và controller orchestration, trong khi ứng dụng vẫn cần approval, audit và UI.

## Decision

Giữ React, FastAPI, RobotService, MotionManager, RobotInterface, Mock và legacy FAIRINO. Thích nghi interface ở các phase sau.

## Alternatives

Viết lại UI/backend trên ROS 2 hoặc để browser dùng ROS trực tiếp.

## Consequences

Tái sử dụng workflow và test; roadmap phải tách dependency SDK khỏi service.

## Trade-offs

Giảm migration churn, đổi lại cần giữ backward compatibility và hai lớp trách nhiệm rõ ràng.

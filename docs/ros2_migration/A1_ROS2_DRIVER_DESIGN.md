# A1.4 — ROS2Driver Design

Thiết kế adapter remote cho Windows, chờ review R1. Giữ interface và service hiện có, phát triển read-only trước. `drivers/ros2_driver.py` giữ entry point. Đề xuất `drivers/ros2_gateway_client.py` cho HTTPS/WS, credential và deadline, cùng `drivers/ros2_mapping.py` cho validation của identity, units, frames, freshness, DTO và error. Không cần thêm base class khi `RobotInterface` đã làm boundary. Factory chỉ chọn ROS2Driver khi mode đã được xác nhận trong phase sau.

```mermaid
classDiagram
  RobotInterface <|-- ROS2Driver
  RobotInterface <|-- FairinoSDKDriver
  RobotInterface <|-- MockDriver
  RobotService --> RobotInterface
  RobotService --> MotionManager
  ROS2Driver --> GatewayClient
  ROS2Driver --> StateMapper
  GatewayClient --> RestrictedGateway
  RestrictedGateway --> MoveIt2
```

Adapter quản lý connectivity, authentication của service, capability discovery, stream/read state và health, normalize telemetry, gửi plan intent, submit execution sau approval, đọc trạng thái, cancel/controlled stop. Client có timeout mỗi operation, backoff cho đọc và reconnect stream, không tự retry physical execution; command ambiguity được chuyển thành reconciliation. Gateway kiểm soát session epoch, lease, arbitration và controller lifecycle. Adapter không chạy IK/planning, không publish trajectory, không gọi motor/SDK, không tự approve, không fallback. Thread receive riêng thay snapshot immutable. Synchronous adapter methods dùng deadline ngoài event loop, STOP không nằm sau hàng đợi đọc.

## Connect và read telemetry

```mermaid
sequenceDiagram
  participant R as RobotService
  participant D as ROS2Driver
  participant G as Jetson Gateway
  R->>D: connect (read only)
  D->>G: Authenticate, health, capabilities, session state
  G-->>D: Identity, API version, epoch, capabilities
  D->>D: Check robot/model/map and time agreement
  D->>G: Open authenticated telemetry stream / state GET
  G-->>D: Actual snapshot with source and sequence
  D->>D: Validate/map/cache
  R->>D: get_status with bounded wait
  D-->>R: Normalized status with freshness or unavailable
```

## Request plan, approve plan và execute plan

```mermaid
sequenceDiagram
  participant O as Operator
  participant M as MotionManager
  participant D as ROS2Driver
  participant G as Gateway
  participant P as MoveIt 2
  M->>D: Request plan for validated intent
  D->>G: POST plans with command identity
  G->>P: Plan only with scene and start state
  G-->>D: Plan ID then generated/rejected status
  D-->>M: Plan fingerprint, expiry, scene revision
  M-->>O: Inspect plan and validity
  O->>M: Approve this plan revision
  M->>M: Authorize operator and recheck context
  M->>D: Execute approved plan with scoped authorization
  D->>G: POST executions with lease and idempotency
  G->>G: Recheck actual state, scene, ownership and lease atomically
  G->>P: Dispatch accepted execution once
  G-->>D: Execution ID and later feedback/outcome
```

## Cancel execution và connection loss

```mermaid
sequenceDiagram
  participant O as Operator
  participant W as Windows service and adapter
  participant G as Gateway
  participant C as Controller
  O->>W: Cancel active execution
  W->>G: Cancel by execution ID
  G->>C: Request cancel or controlled stop
  G-->>W: Cancellation requested
  alt Verified terminal feedback
    C-->>G: Result and fresh state
    G-->>W: Terminal result and motion observation
  else Connection fails or feedback disappears
    W->>W: Inhibit new writes, record unknown, invalidate approvals
    G->>G: Enforce local supervision policy
    W->>G: Re-authenticate and query prior command identity
    G-->>W: Reconciled outcome or unknown
  end
```

Windows cannot verify stopping from a transport error. R1 must confirm controller cancel semantics, loss-of-client behavior and durable identity correlation before any physical write capability.

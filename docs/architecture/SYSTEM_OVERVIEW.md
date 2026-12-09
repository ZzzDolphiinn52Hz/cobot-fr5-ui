# System Architecture Overview — TeleKin Robotics

TeleKin Robotics uses a layered, safety-gated client-server architecture that isolates operator interfaces and AI agents from direct robot controller I/O.

---

## High-Level Component Diagram

```mermaid
flowchart TB
    subgraph Client["Operator & External AI Layer"]
        HMI["React 18 + Three.js Web HMI<br/>(web_frontend/)"]
        MCPClient["External MCP Client<br/>(stdio)"]
    end

    subgraph App["TeleKin Python Backend (Windows Host — 127.0.0.1:8000)"]
        API["FastAPI REST & WebSocket<br/>(web_api/)"]
        MCP["MCP Server<br/>(mcp_server/robot_tools.py)"]
        AI["AI Assistant & HTTPX Transport<br/>(Devmate / Gemini / OpenAI / Offline)"]
        Services["Core Services<br/>RobotService · TelemetryService · StateCache<br/>MotionManager · PlanApproval · ActionRunner<br/>VisionService · TaskService"]
        Kin["Kinematics<br/>(backend/fr5_kinematics.py)"]
        Iface["Abstract RobotInterface<br/>(interfaces/robot_interface.py)"]
    end

    subgraph Drivers["Driver Adapters (drivers/)"]
        Mock["MockDriver<br/>(In-Process Sim)"]
        FR["FairinoSDKDriver<br/>(XML-RPC + CNDE)"]
        ROS2["ROS2Driver<br/>(HTTP/WS + Bearer Token)"]
        Future["Future Drivers (ADR-007)<br/>UR RTDE · KUKA FRI · ABB EGM"]
    end

    subgraph External["Robot / Edge Hardware"]
        FR5["FAIRINO FR5 Controller<br/>(LAN)"]
        Jetson["Jetson ROS 2 Gateway<br/>(cobot-fr5-ros2 repo)<br/>MoveIt 2 + D435i Vision"]
    end

    HMI <-->|REST + WS| API
    MCPClient <-->|MCP stdio| MCP
    MCP --> API
    API --> AI
    API --> Services
    AI -->|Proposals Only| Services
    Services --> Kin
    Services --> Iface
    Iface --> Mock
    Iface --> FR
    Iface --> ROS2
    Iface -.-> Future
    FR <--> FR5
    ROS2 <--> Jetson
```

---

## Architectural Boundaries

1. **Single Command Authority (`ADR-003`):** Every motion, gripper, Teach Action, AI plan, MCP proposal, and ROS 2 task must pass through `MotionManager` execution lease arbitration.
2. **Read-Only Default & Localhost Gate:** Out of the box, `config/robot_config.yaml` binds to `127.0.0.1:8000`, uses `driver: mock`, and sets `read_only: true`.
3. **Serialized Driver I/O:** `TelemetryService` and `RobotService` serialize SDK access and broadcast cached snapshots over WebSocket so multiple browser tabs never contend on controller sockets.
4. **Two-Repository ROS 2 Boundary (`ADR-004`, `ADR-006`):** TeleKin (`telekin-robotics`) never opens a raw DDS graph on the Windows workstation. It communicates strictly with the authenticated, restricted HTTP/WS Gateway hosted on Jetson (`cobot-fr5-ros2`).
5. **Human-in-the-Loop AI/MCP:** Neither internal LLM tool calls nor external MCP clients can dispatch physical motion directly. Both create TTL-bound, single-use snapshots in `PlanApproval` that require explicit operator **Approve & Run**.

---

## Key Architecture Decision Records

- [ADR-001: Retain Application Backend](adr/ADR-001-retain-application-backend.md)
- [ADR-002: ROS 2 Driver Adapter](adr/ADR-002-ros2-driver-adapter.md)
- [ADR-003: Single Command Authority](adr/ADR-003-single-command-authority.md)
- [ADR-004: Restricted ROS 2 Gateway](adr/ADR-004-restricted-ros2-gateway.md)
- [ADR-005: Exclusive Physical Control](adr/ADR-005-exclusive-physical-control.md)
- [ADR-006: Two-Repository Architecture](adr/ADR-006-two-repository-architecture.md)
- [ADR-007: Multi-Robot Connector Architecture](adr/ADR-007-multi-robot-connector-architecture.md)

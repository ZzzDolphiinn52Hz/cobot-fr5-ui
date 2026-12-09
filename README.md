# TeleKin Robotics (`telekin-robotics`)

**TeleKin Robotics** is an industrial-grade Web HMI, 3D Digital Twin, Supervised Motion Control, ROS 2 / Vision Task Orchestration, and AI/MCP Copilot platform designed to connect to collaborative and industrial robots through a unified driver architecture.

> **Safety Notice:** TeleKin is an operator-supervised software interface and is **not safety-rated**. Software STOP does not replace a hardware Emergency Stop (E-Stop). By default, the repository boots safely in `driver: mock` and `read_only: true` on `127.0.0.1`.

---

## Key Capabilities

- **3D Live Digital Twin (`web_frontend/src/digital_twin/`):** Real-time React + Three.js URDF/STL visualization, forward kinematics verification, flange/TCP triads, TCP path trail, ghost trajectory preview, and simulated/live vision object markers.
- **Multi-Driver Architecture (`interfaces/` + `drivers/`):**
  - `mock` — Built-in zero-hardware simulator (default).
  - `fairino` — Native FAIRINO FR5 XML-RPC + CNDE driver with 6-axis F/T telemetry, ELGPS40-100 gripper, MoveJ/MoveL, Jog, and Drag Teach.
  - `ros2` — Restricted ROS 2 Gateway adapter supporting telemetry, MoveIt 2 planning/execution, Vision snapshots, and Pick & Place Task Control.
  - **Robot Connector UI (`/connector`):** Multi-vendor ecosystem catalog (Universal Robots, KUKA, ABB, FANUC, Doosan, Dobot, Techman, Franka, UFACTORY, Yaskawa, Kinova, AUBO, ROS 2, FAIRINO, Virtual) designed for future backend driver hot-swapping.
- **Safety-First Motion & Ownership (`backend/motion_manager.py`):** Single-command authority, full-sequence execution lease (A2), out-of-band software STOP & unknown-outcome reconciliation (A3), and explicit operator approval gates.
- **No-Code Teach Points & Teach Actions:** Capture driver-scoped joint poses, compose multi-step action sequences with 3D preview, and execute under supervised leases.
- **AI / MCP Copilot (`backend/ai_assistant.py` + `mcp_server/`):** Supports Bosch Devmate (with corporate proxy & Windows OS certificate trust), Gemini, OpenAI/Ollama, and Offline Demo. External MCP stdio clients and internal LLM tool calls always generate TTL-bound proposals requiring explicit **Approve & Run**.
- **Vision & Task Control (`backend/vision_service.py` + `backend/task_service.py`):** Manual, Simulated Registry (Gateway v0.5), and Live Camera (calibrated `base_position_m` with re-matching) Pick & Place task orchestration.

---

## Quick Start (Windows 10/11 x64)

### Prerequisites
- **Python 3.11.x (64-bit)** (`>=3.11.0,<3.12.0`)
- **Node.js >= 20 LTS** (with `npm`)
- **Git for Windows**

### 1. Automated Setup
```powershell
.\deployment\setup_dev.ps1
```
Run with full offline regression tests (Mock/Fake only, zero physical motion):
```powershell
.\deployment\setup_dev.ps1 -RunTests
```

### 2. Run in Development Mode (Backend + Vite HMR)
```powershell
.\.venv\Scripts\python.exe -m scripts.run_web_dev --config config/robot_config.yaml
```
- Web HMI (Dev): `http://127.0.0.1:5173`
- FastAPI Backend: `http://127.0.0.1:8000`

### 3. Run in Production Mode (Single FastAPI Process Serving Built SPA)
```powershell
.\.venv\Scripts\python.exe -m scripts.run_web_server --config config/robot_config.yaml
```
Open `http://127.0.0.1:8000`.

### 4. Local Hardware / ROS 2 Configuration (Git-Ignored)
Never modify `config/robot_config.yaml` with site-specific hardware unlocks. Instead, copy a local template:
```powershell
Copy-Item config\robot_config.local.example.yaml config\robot_config.local.yaml
```
`*.local.yaml` files are strictly git-ignored.

---

## Repository Structure

```text
telekin-robotics/
├── interfaces/           # Abstract RobotInterface & telemetry/motion contracts
├── drivers/              # Robot driver adapters (mock, fairino, ros2)
├── backend/              # Core services, kinematics, MotionManager, AI, Vision, Task Control
├── web_api/              # FastAPI REST endpoints & WebSocket telemetry/vision streams
├── mcp_server/           # Model Context Protocol (MCP) stdio server
├── web_frontend/         # React + TypeScript + Three.js Kinetic Spectrum Web HMI
├── assets/               # Active URDF & STL meshes (fairino5_v6)
├── third_party/          # Minimal offline FAIRINO SDK client (Robot.py) + notices
├── config/               # Safe default config & *.example.yaml templates
├── scripts/              # Web launchers & diagnostic smoke-check CLI tools
├── deployment/           # Reproducible Windows setup & environment verification scripts
├── tests/                # Python unit & regression suite
└── docs/                 # Architecture, ADRs, Phase History, Roadmap, Guides, Verification
```

---

## Documentation Map

| Document | Purpose |
| --- | --- |
| [CHANGELOG.md](CHANGELOG.md) | Release-level summary of changes (`v0.1.0` → `v0.6.0`) |
| [docs/HISTORY.md](docs/HISTORY.md) | Detailed chronological history of all Phases (1–4.2.2), Track A (A1–A3), and Milestones (M1–M4.2b) |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Active multi-track roadmap (Track A/B/R/C/D + Multi-Robot Connector) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Developer workflow, test commands, and safety invariants |
| [docs/architecture/SYSTEM_OVERVIEW.md](docs/architecture/SYSTEM_OVERVIEW.md) | High-level system architecture & two-repository ROS 2 boundary |
| [docs/architecture/MOTION_AND_SAFETY.md](docs/architecture/MOTION_AND_SAFETY.md) | MotionManager lifecycle, ownership leases, STOP hardening & safety gates |
| [docs/architecture/ROS2_GATEWAY_CONTRACT.md](docs/architecture/ROS2_GATEWAY_CONTRACT.md) | Restricted ROS 2 Gateway HTTP/WS contract (v0.1–v0.5) |
| [docs/architecture/adr/](docs/architecture/adr/) | Architecture Decision Records (`ADR-001` through `ADR-007`) |
| [docs/guides/DEPLOYMENT_GUIDE.md](docs/guides/DEPLOYMENT_GUIDE.md) | Reproducible Windows setup & corporate workstation migration |
| [docs/guides/WEB_FRONTEND_GUIDE.md](docs/guides/WEB_FRONTEND_GUIDE.md) | Operator guide for Web HMI pages & approval flows |
| [docs/guides/API_DOCUMENTATION.md](docs/guides/API_DOCUMENTATION.md) | REST & WebSocket API reference |
| [docs/guides/FAIRINO_SDK_REFERENCE.md](docs/guides/FAIRINO_SDK_REFERENCE.md) | Verified FAIRINO RPC/CNDE socket & motion reference |
| [docs/guides/BRANDING.md](docs/guides/BRANDING.md) | Kinetic Spectrum UI design tokens & visual guidelines |
| [docs/verification/VERIFICATION_SUMMARY.md](docs/verification/VERIFICATION_SUMMARY.md) | Consolidated software, Jetson fake-hardware, and physical verification matrix |

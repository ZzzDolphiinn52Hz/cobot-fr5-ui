# ADR-007: Multi-Robot Connector Architecture

- **Status:** Proposed / UI Preview Implemented (v0.6.0)
- **Date:** 2026-12-09
- **Context:** TeleKin Robotics began as a FAIRINO FR5 control center and expanded to support ROS 2 Gateway arms (`ADR-002`). The product vision is to connect TeleKin to as many collaborative and industrial robot platforms as possible (Universal Robots, KUKA, ABB, FANUC, Doosan, Dobot, Techman, Franka, UFACTORY, Yaskawa, Kinova, AUBO, and generic ROS 2 arms) with automatic driver selection when an operator chooses a robot family.

## Decision

1. **Connector-First UX (`/connector`):** Provide a dedicated **Robot Connector** page directly before Settings in the Web HMI, featuring offline vendor brand logos (`RobotVendorLogo.tsx`) and a structured catalog (`robotConnectors.ts`) mapping each robot family and model to its compatible TeleKin driver key, protocol, default endpoint, and URDF asset.
2. **Driver Contract Reuse:** Every new robot vendor adapter (e.g. `ur_rtde`, `kuka_fri`, `abb_egm`) MUST implement the existing `interfaces/robot_interface.py` contract (extended with typed capabilities per Track A5) and respect `MotionManager` ownership leases (`ADR-003`) and exclusive physical control (`ADR-005`).
3. **Safe Driver Switching (Future Backend Phase E2):** Live backend driver switching will be exposed via a gated Driver Manager API (`POST /api/v1/connector/driver`) that:
   - Refuses switching while a motion lease is active or outcome reconciliation is pending.
   - Cleanly disconnects the active driver and invalidates stale connection epochs and Teach Point/Action provenance.
   - Always initializes a newly switched hardware driver in `read_only: true` until explicitly unlocked by local site configuration.
4. **Lean Asset Strategy:** Do not pre-bundle hundreds of megabytes of unused vendor URDF/STL files. Add verified, lightweight URDF + STL link meshes per model only as each driver adapter is implemented.

## Consequences

- **Positive:** Clear product path from single-vendor FR5 HMI to multi-vendor robotics platform; zero coupling of vendor SDKs into React UI; offline-safe SVG branding.
- **Trade-offs:** Currently (v0.6.0), switching to non-integrated vendors (UR, KUKA, ABB, etc.) operates in **UI Preview** mode and generates a `robot_config.yaml` preview snippet; live backend hot-swap requires Track E2 + vendor driver implementations (E3–E5).

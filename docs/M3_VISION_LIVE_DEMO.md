# M3 Vision Offline Demo

M3 is implemented against the Fake Gateway and does not require Jetson or FR5 hardware.

1. Start the Windows backend with `TELEKIN_VISION_MODE=fake` (the default) and open `http://127.0.0.1:8000`.
2. Select **Vision** in the sidebar. The page should show simulated objects, camera frame, depth validity, calibration unavailable, sequence and freshness.
3. Open **Dashboard** or another Digital Twin view. The red object marker appears only for snapshots carrying a valid `base_position_m`; camera-only objects remain listed but are not projected into the robot base frame.
4. Confirm the `Simulation`/mock labeling before presenting the demo. No vision data creates a motion command, planner request or AI/MCP tool.

The live Jetson demonstration is deferred until a v0.3 Gateway is available. Camera coordinates are never treated as base coordinates, and ROS timestamps are not converted into Windows wall-clock timestamps.

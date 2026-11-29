# Phase 2.3 — Enhanced FR5 Kinematic Digital Twin

## Objective and baseline
Improve the existing Python/PySide6 industrial light HMI and live FR5 URDF/STL visualization. The owner has confirmed that the physical robot connects through FAIRINO Python SDK and the rendered model follows physical joint changes. This is qualitative confirmation, not calibrated FK validation. Preserve Phase 1/2.1/2.2 functionality, including MCP, RobotService, RobotInterface, MockDriver and FairinoSDKDriver. No ROS 2 runtime is required.

## 1. Inspect before editing
- Read the current workspace, README, existing tests and any phase reports. Inspect `frontend/robot_view.py`, `frontend/fr5_kinematics.py`, `frontend/dashboard_tab.py`, `frontend/main_window.py`, `backend/robot_service.py`, drivers, config and `assets/fairino_description` (actual paths may differ).
- Inspect the local vendor `Robot.py` to verify feedback semantics, caching, units and available metadata. Do not edit vendor files. Confirm actual model variant and joint order, origins, axes, mesh scales and visual transforms from URDF. Do not assume the model matches the physical revision.
- Record an implementation plan and baseline tests. Create a source-only backup or local Git checkpoint where available; do not commit credentials, local configuration, runtime files or vendor assets without permission. Do not replace `.venv` or upgrade dependencies unnecessarily. Preserve Python 3.11 compatibility.

## 2. Non-negotiable safety and scope
- Keep physical FAIRINO operation strictly read-only. Do not enable, move, jog, stop, reset errors, change speed, change configuration, or actuate grippers through the SDK. Do not introduce new physical write paths or expose them through MCP. Preserve existing mock-only command gates and local approval.
- All automated tests and agent-driven smoke tests must use mocks/fake SDKs, never the real controller. The owner alone performs manual physical read-only verification. Do not run the default configuration for automated tests; explicitly select mock mode and verify the selected driver.
- No remote access, network service exposure, or secret changes. Keep localhost bridge authentication. Do not use visualization as collision detection or a safety system. Keep independent physical E-stop warning visible.
- Never overwrite `robot_config.local.yaml`, saved positions, vendor SDK or assets. Do not use mock Home as a physical target.

## 3. Work packages

### A. Viewport and industrial light HMI (priority P0)
- Retain the existing light theme, left sidebar and telemetry/diagnostics panels. Make the viewport the main visual focus; use responsive splitter/layout and sensible minimum sizes.
- Implement Fit Robot and Reset View, plus Front, Side, Top and Isometric camera presets. Fit using transformed mesh bounds or a verified conservative model envelope. Do not reset camera on each update. Preserve mouse orbit, pan and zoom.
- Improve lighting and materials (silver/white links, blue accents) with readable contrast on a light neutral background. Avoid near-black rendering and excessive glare; preserve mesh geometry. Provide legible grid, toolbar icons/tooltips and labels.
- Handle missing meshes, invalid URDF, missing dependencies and OpenGL failures with clear diagnostics without crashing the rest of the application.

### B. Responsive telemetry and rendering (P0)
- Measure current read and render performance first. Target 10 Hz joint feedback initially; allow configurable up to 20 Hz only if verified safe and stable. Keep slow status/diagnostics at approximately 1 Hz where practical. Prefer verified cached SDK feedback rather than extra RPC traffic. Do not change controller-side rates/configuration.
- Preserve one serialized SDK access path through RobotService (including MCP); never call SDK from the renderer or GUI thread. No overlapping calls, unbounded queues or growing backlog; skip/coalesce polling when busy. Maintain responsive GUI and disconnect/cleanup behavior. Revert to 1 Hz if higher rates cause failures or unsupported load.
- Decouple rendering from data acquisition. Aim for 30–60 FPS visual updates on supported hardware, using bounded interpolation between valid samples, based on monotonic host time. No extrapolation; do not invent motion across discontinuities, reconnects or ambiguous joint wrapping. Reset interpolation on invalid/stale/disconnected data. Label interpolation as visual only; numerical telemetry and teach capture must use actual samples, not interpolated values.
- Preserve existing validity/freshness checks and hide the pose on unavailable or stale host telemetry. Host receipt time is not controller sample time. If controller timestamp/sequence cannot be verified, explicitly report controller freshness and end-to-end latency as unknown. Do not claim real-time control or verified live controller freshness.
- Provide lightweight diagnostic counters: actual host sample rate, render rate, read duration, skipped polls and host sample age. Avoid excessive logging.

### C. Coordinate frames and FK verification (P0)
- Render Base XYZ axes and a toggleable flange frame; convention: X red, Y green, Z blue. Only display a TCP frame derived from verified active tool transform or explicitly labeled SDK TCP data; do not label the flange as TCP. Verify units (mm vs m, degrees vs radians) and Euler convention before drawing SDK orientation. If unknown, omit orientation and report limitation.
- Verify URDF joint order, sign and zero convention; implement explicit configurable mapping only if justified. Do not guess calibration offsets. Test zero pose and independent changes of all six joints using known analytical fixtures; verify visual-origin transforms and rotation composition.
- Add optional offline comparison of FK vs recorded SDK poses only when both refer to the same base/tool/workobject and same joint sample; report translational and rotational residuals, provenance, and timing uncertainty. Do not silently calibrate from a single pose. Supply a manual stationary-pose comparison procedure; flag mismatch rather than claim accuracy.

### D. TCP trail and end effector (P1, after P0 passes)
- Add optional bounded TCP trail (e.g. max 300 samples), clear/toggle controls and units. Use valid SDK TCP positions with verified frame semantics, or label as FK flange trail. Do not connect points across disconnects, stale periods, tool/frame changes or resets. No trajectory planning or collision checking.
- Add configurable static gripper visualization only if a matching asset and mounting transform are available and verified. Otherwise provide a disabled option and document what is missing. Do not invent dimensions or animate gripper fingers without verified feedback. No hardware gripper commands.

## 4. Testing and acceptance
- Run existing regression tests before/after changes using project Python 3.11. Use `python -m unittest discover -s tests -v` (or documented equivalent). Run compile checks.
- Add tests for six-joint FK/mapping, mesh transforms, missing assets, interpolation endpoints and discontinuity handling, stale/disconnect behavior, bounded trail and polling/backpressure. Use fake SDK instrumentation to assert no concurrent calls and no physical write API calls. Preserve MCP tool discovery/status and mock approval tests.
- Run mock-only Qt smoke tests (offscreen when appropriate), checking layout, navigation, camera controls, model updates, responsiveness and cleanup. OpenGL rendering may require a real desktop context; report skipped tests honestly. Do not mistake offscreen tests for verified GPU rendering.
- Provide measured rates and test environment, not just targets. P0 acceptance: model visible and fit correctly in normal window; camera presets operate; telemetry/render loops are bounded and nonblocking; invalid data hides pose; all existing read-only and MCP contracts remain intact; tests pass or limitations are explicitly documented.
- Owner manual check: start mock mode, connect, approve mock Home, observe model update; test view presets and disconnect. Then, only after owner approval, start existing real read-only configuration, verify stationary pose and compare approved manually obtained poses from normal manufacturer controls. No application motion commands. Report discrepancies in joint mapping, model revision or TCP transform before declaring calibrated accuracy.

## 5. Deliverables
1. Updated existing source code (no new project). Keep changes modular and minimize unrelated refactoring.
2. New/updated tests and README with exact Windows Git Bash launch commands and any optional dependency instructions.
3. `PHASE_2_3_REPORT.md`: changed files, design decisions, SDK APIs inspected, model provenance, performance measurements, commands/results, skipped tests, limitations, manual acceptance procedure and rollback instructions.
4. Update `PROJECT_STATUS.md` if present (otherwise create it) with phase status and remaining work. Document any unresolved Phase 2.1 issues separately.

## 6. Execution priority and stop rule
Complete P0 first. P1 is optional if assets, time or quota are insufficient. If blocked, preserve working code and deliver a report instead of inventing functionality. Do not proceed to Phase 3 physical motion control or AI integration. Stop after handover.

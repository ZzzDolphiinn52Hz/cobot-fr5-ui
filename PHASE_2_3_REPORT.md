# Phase 2.3 Report — Enhanced FR5 Kinematic Digital Twin

**Date:** 2026-11-26  
**Workspace:** `fr5_python_starter`  
**Scope:** Phase 2.3 (P0 + P1) — Industrial Light HMI, 3D URDF/STL visualization, decoupled telemetry/rendering, coordinate frames, offline FK comparison, bounded trail, and automated mock/fake-SDK verification. No Phase 3 physical motion or AI autonomy implemented.

---

## 1. Changed & Added Files

| File | Summary of changes |
| --- | --- |
| `interfaces/robot_interface.py` | Added backward-compatible optional fields on `RobotStatus`: `flange_pose_mm_deg`, `tool_offset_mm_deg`, `wobj_offset_mm_deg`, `telemetry_source`, `read_duration_ms`, `end_to_end_latency`. |
| `drivers/mock_driver.py` | Populated `telemetry_source='mock'` and `end_to_end_latency='not applicable (mock)'`. |
| `drivers/fairino_sdk_driver.py` | Added `get_status(fast=False)` (`supports_fast_status = True`) preferring verified in-memory CNDE `GetRobotRealTimeState()` (`RobotStatePkg`) for fast polling without extra XML-RPC traffic, plus extraction of `flange_cur_pos`, `toolCoord`, and `wobjCoord`; preserved `fast=False` XML-RPC read and strict read-only blocking. |
| `backend/config.py` | Added `APP_DEFAULTS` (`telemetry_hz: 10`, `slow_status_hz: 1`, `render_hz: 60`, `interpolation_enabled: True`, `trail_max_samples: 300`, `stale_after_sec: 3.0`) with safe clamping and backward-compatible merging for existing `robot_config.local.yaml`. |
| `config/robot_config.yaml` | Documented default Phase 2.3 `app` configuration keys while keeping `driver: mock`. |
| `backend/robot_service.py` | Added `fast=False` parameter on `get_status()`, rolling `sample_rate_hz`, and `read_duration_ms` tracking inside the serialized `RLock` path. |
| `frontend/fr5_kinematics.py` | Added `JointMapping` (identity default), `FLANGE_OFFSET_Z_M = 0.099`, `flange_transform()`, `transformed_bounds()`, `JointInterpolator` (bounded, no extrapolation, discontinuity/stale reset), `TrailBuffer` (bounded 300 segments, discontinuity/context breaks), and `compare_fk_vs_sdk_pose()`. |
| `frontend/robot_view.py` | Upgraded to industrial light neutral `#e7edf3` viewport, custom studio 3-point/hemisphere GLSL shader (preventing near-black faces and degenerate-normal NaNs, with `'shaded'` fallback), silver/white + blue link palette, two-tier grid, Fit/Reset/Iso/Front/Side/Top camera presets, Base + toggleable FK Flange XYZ axes, position-only SDK TCP marker, decoupled render timer, bounded trail toggle/clear, and disabled gripper control. |
| `frontend/dashboard_tab.py` | Made 3D viewport primary focus (`[740, 420]` splitter, compact metric cards), added performance strip and telemetry counters (`Host sample rate`, `Render rate`, `SDK read duration`, `Skipped polls`, `Telemetry source`, `End-to-end latency`). |
| `frontend/teach_tab.py` | Added **Compare selected snapshot: FK vs SDK (offline)** button using `compare_fk_vs_sdk_pose()`. |
| `frontend/main_window.py` | Decoupled fast (`10 Hz`) vs slow (`1 Hz`) status polling on the single-worker `ThreadPoolExecutor(max_workers=1)` with skip/coalesce (`skipped_polls`), automatic `1 Hz` backoff after 5 consecutive slow/stale reads, and clean timer/executor shutdown. |
| `frontend/styles.qss` | Added styling for `#viewportToolbar`, `#viewportBanner`, `#perfStrip`, and toolbar controls. |
| `main.py` | Passed `app_config=cfg['app']` and `stale_after_sec` to `RobotService` and `MainWindow`. |
| `scripts/check_mcp.py` | Propagated `os.environ.copy()` into `StdioServerParameters` so `FR5_BRIDGE_DESCRIPTOR` is preserved under `mcp>=1.30.0`. |
| `tests/test_phase_2_3.py` | Added 9 new unit and offscreen Qt smoke tests covering 6-joint FK, `JointMapping`, missing assets, offline FK-vs-SDK comparison, `JointInterpolator`, `TrailBuffer`, CNDE fast read/concurrency/write-block instrumentation, and Qt offscreen layout/OpenGL viewport behavior. |
| `README.md`, `PHASE_2_3_REPORT.md`, `PROJECT_STATUS.md` | Updated documentation and created phase handover reports. |

**Untouched files verified:** `config/robot_config.local.yaml`, `third_party/`, `assets/`, `.venv/` were not modified.

---

## 2. Design Decisions

1. **Decoupled Acquisition vs Visual Rendering**:`
   - `MainWindow` polls `RobotService` sequentially via a single-worker `ThreadPoolExecutor(max_workers=1)` (`10 Hz` fast target when connected, `1 Hz` slow full check, `1 Hz` when disconnected, automatic `1 Hz` fallback on repeated slow/stale cycles). If a worker future is in flight when the next tick arrives, `skipped_polls` increments and the poll is coalesced rather than queued.
   - `RobotView` runs an independent `QTimer` (`render_hz=60`) sampling `JointInterpolator`. Interpolation is strictly bounded (`alpha in [0, 1]`) between the previous and latest valid samples over the measured host interval (`[0.02, 0.5] s`), never extrapolates, snaps on jumps `> 45 deg`, and resets on stale/disconnect/invalid samples. Numerical readouts and Teach Point capture strictly use raw un-interpolated samples.
2. **Studio Lighting & Materials**:
   - Inspected `pyqtgraph.opengl.shaders.Shaders`: built-in `'shaded'` uses `0.2` ambient + one light `(1, -1, -1)` and `normalize(u_normal * a_normal)`, leaving unlit faces near-black (`0.2 * rgb`) and risking `NaN` on degenerate STL triangles.
   - Replaced with `fr5_studio` GLSL `ShaderProgram` (view-space hemisphere ambient `0.42..0.56`, wrapped key + fill diffuse, subtle `pow(..., 24) * 0.14` highlight, safe zero-length normal fallback) with automatic fallback to `'shaded'` if shader compilation fails.
3. **Coordinate Frames & Euler Limitation**:
   - Base XYZ and toggleable URDF Flange XYZ (`wrist3_link @ T(0, 0, 0.099 m)`) use X=red, Y=green, Z=blue.
   - `SDK TCP` renders position only (mm→m) when `workobject_id in (None, 0)`. Orientation axes are intentionally omitted until the physical controller's Euler convention (`extrinsic_xyz` vs alternatives) is verified during manual stationary-pose acceptance.
4. **P1 End Effector**:
   - `assets/fairino_description` contains `fairino30_v6/tool_link.STL` only, with no FR5 gripper STL/DAE or mounting transform. Per requirements, no dimensions were invented; the viewport provides a disabled `Gripper (N/A)` control documenting the missing asset.

---

## 3. SDK APIs Inspected (`third_party/windows/fairino/Robot.py`)

- `GetActualJointPosDegree(flag=1)` (lines 6133–6144): executes XML-RPC call `self.robot.GetActualJointPosDegree(flag)` returning `(error, [j1..j6])` in degrees (cached `robot_state_pkg` lines are commented out in vendor SDK).
- `GetActualTCPPose(flag=1)` (lines 6324–6336): executes XML-RPC call `self.robot.GetActualTCPPose(flag)` returning `(error, [x,y,z,rx,ry,rz])` in mm/degrees, or scalar `error` on failure.
- `GetRobotRealTimeState()` (lines 14967–14971): returns `(0, self.robot_state_pkg)` directly from memory, populated asynchronously by `FRCNDEClient` on TCP port `20005` (`DEFAULT_CNDE_PERIOD = 8 ms`), containing `jt_cur_pos`, `tl_cur_pos`, `flange_cur_pos`, `toolCoord`, `wobjCoord`, `tool`, `user`, `robot_mode`, `robot_state`, `program_state`, `rbtEnableState`, `motion_done`, `main_code`, `sub_code`, `EmergencyStop`, `collisionState`, `safety_stop0_state`, `safety_stop1_state`, and `year..millisecond`.
- `GetForwardKin(joint_pos)` (lines 6509–6525), `GetActualToolFlangePose(flag=1)` (lines 6391–6405), `GetCurToolCoord()` (lines 16843–16852), `GetCurWObjCoord()` (lines 16862–16871), `GetSDKVersion()` (lines 3190–3196).
- **Freshness limitation**: `RobotStatePkg` contains controller time fields (`year..millisecond`) when subscribed via `RobotState.RobotTime`, but no verified monotonic controller sequence/freshness guarantee against host clock skew; therefore `controller_freshness` and `end_to_end_latency` remain explicitly `'unknown'`.

---

## 4. Model Provenance

- **URDF:** `assets/fairino_description/urdf/fairino5_v6.urdf` (`name="fairino5_v6_robot"`, SolidWorks-to-URDF export).
- **Meshes:** 7 binary/ASCII STL meshes under `assets/fairino_description/meshes/fairino5_v6/` (`base_link.STL` 2,398 faces, `shoulder_link.STL` 8,710 faces, `upperarm_link.STL` 10,692 faces, `forearm_link.STL` 9,014 faces, `wrist1_link.STL` 9,048 faces, `wrist2_link.STL` 9,178 faces, `wrist3_link.STL` 9,442 faces), scale `[1, 1, 1]` in metres.
- **Flange Offset:** `fairino5_v6.urdf` ends at `wrist3_link`; inspecting `wrist3_link.STL` shows the flat flange mounting face at `+Z = 0.0990 m` (`FLANGE_OFFSET_Z_M = 0.099`). Physical hardware revision tolerances have not yet been compared against the real controller.

---

## 5. Performance Measurements (Mock / Fake CNDE / Offscreen Qt)

**Test Environment:** Windows, Python `3.11.9` (`.venv`), `PySide6==6.12.0`, `pyqtgraph==0.14.0`, `PyOpenGL==3.1.10`, `trimesh==4.12.2`, `numpy==2.4.6`, `QT_QPA_PLATFORM=offscreen`.

| Metric | Measured Value | Notes |
| --- | --- | --- |
| URDF parse (`FR5Model`) | `4.94 ms` | `fairino5_v6.urdf` |
| FK (`flange_transform`) median | `0.1022 ms` | 1,000 iterations |
| `MockDriver` status read median | `0.0505 ms` | 200 iterations via `RobotService` |
| Fake CNDE fast read median | `0.0859 ms` | 200 iterations, 0 XML-RPC calls |
| Fake XML-RPC read median | `0.0805 ms` | 200 iterations (in-memory fake) |
| `MainWindow` + GL `RobotView` init | `1447.19 ms` | 7 STL meshes + GLSL shader + widgets |
| Mock polling rate (`telemetry_hz=10`) | `11.05 Hz` | 1.1 s offscreen event-loop run |
| Decoupled render rate (`render_hz=60`) | `59.0 FPS` | 1.1 s offscreen event-loop run |
| Skipped polls during normal run | `0` | Backpressure coalescing verified separately in unit test |

---

## 6. Verification Commands & Results

1. `.\.venv\Scripts\python.exe -m unittest discover -s tests -v` → **Ran 35 tests in 6.852s — OK** (0 failures, 0 skipped).
2. `.\.venv\Scripts\python.exe -m compileall -q backend drivers frontend interfaces mcp_server scripts tests` → **Exit code 0**.

### Skipped Tests & Limitations
- **Skipped automated tests:** None (`0` skipped). Note that `test_opengl_viewport_presets_and_mesh_loading` ran under `QT_QPA_PLATFORM=offscreen` where Qt/PyOpenGL initialized successfully, **which is not a substitute for visual inspection on a real Windows desktop GPU window**.
- **Physical hardware & live network:** Not tested by agent (prohibited by safety rules). Live CNDE packet timing, real XML-RPC round-trip latency, Euler convention verification, and physical URDF-vs-controller accuracy remain unverified until manual operator acceptance.
- **Gripper 3D:** Disabled (`Gripper (N/A)`) due to missing verified FR5 gripper asset and mounting transform.

---

## 7. Manual Acceptance Procedure (Operator Only)

### Step A — Mock Mode Desktop Check
1. Open Windows Git Bash at `fr5_python_starter`:
   ```bash
   source .venv/Scripts/activate
   python main.py --config config/robot_config.yaml
   ```
2. Verify light HMI layout: 3D viewport is prominent, silver/white + blue FR5 robot renders cleanly without near-black faces, Base XYZ axes visible.
3. Click **Connect** → robot appears at `[0]*6` with Flange XYZ axes. Test **Front**, **Side**, **Top**, **Iso**, **Fit**, **Reset**, mouse orbit/pan/zoom.
4. Go to **Motion** → **Request Mock Home** → **AI / MCP** → **Approve mock request locally** → **Yes**. Confirm 3D robot moves smoothly (interpolated) to `[0, -30, 60, 0, 45, 0]`, trail updates, and camera does **not** reset.
5. Click **Disconnect** → confirm pose hides and `Disconnected` is displayed.

### Step B — Real FR5 Read-Only Check (After Step A Passes)
1. Confirm physical E-stop is accessible, area is clear, and `config/robot_config.local.yaml` has `driver: fairino` (read-only).
2. Launch `python main.py` (uses `robot_config.local.yaml`), click **Connect**. Confirm banner shows `FAIRINO — READ ONLY` and all motion/gripper controls remain disabled.
3. With robot **stationary**, check:
   - Diagnostic strip (`Sample ~10 Hz`, `Render ~30–60 FPS`, `Telemetry source: cnde_cache` or `xmlrpc`, `Controller freshness: unknown`).
   - Compare displayed `J1..J6` and `TCP` against FAIRINO WebApp.
4. Go to **Teach Point** → capture a stationary snapshot (e.g. `stationary_check_1`) → click **Compare selected snapshot: FK vs SDK (offline)** (ensure `tool_id=0, workobject_id=0` if testing flange). Record any translational/rotational residual before claiming calibrated accuracy.

---

## 8. Rollback Instructions

Because `.git` is not initialized in this workspace, revert by restoring your pre-Phase-2.3 backup of the modified files (`interfaces/robot_interface.py`, `drivers/mock_driver.py`, `drivers/fairino_sdk_driver.py`, `backend/config.py`, `backend/robot_service.py`, `config/robot_config.yaml`, `frontend/*`, `main.py`, `scripts/check_mcp.py`, `README.md`) and deleting `tests/test_phase_2_3.py`, `PHASE_2_3_REPORT.md`, and `PROJECT_STATUS.md`. `config/robot_config.local.yaml`, `config/saved_positions.local.yaml`, `third_party/`, `assets/`, and `.venv/` were never modified.

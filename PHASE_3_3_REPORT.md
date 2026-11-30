# Phase 3.3 Report — Supervised Joint Jog, Teach Point Replay & Stationary Euler Check

**Date:** 2026-11-27  
**Status:** Software Implementation & Automated Verification Complete (Python `unittest` 63/63, Vitest `18/18` across 5 files, Vite Build Clean) — Ready for Controlled Hardware Verification on FR5 (`192.168.58.2`).

---

## 1. Scope & Phased Safety Boundaries

Phase 3.3 builds incrementally on the verified Phase 3.2 `MoveJ` & Out-of-Band `StopMove` (`TCP 8080`) architecture:

| Capability | Phase 3.3 Status | Safety Gate |
| --- | --- | --- |
| **Stationary Euler Check** (`extrinsic_xyz` vs `intrinsic_zyx`) | Active during `POST /api/v1/motion/verify-stationary` | Non-moving; uses `compare_fk_vs_sdk_pose` |
| **Supervised Joint Jog (`StartJOG ref=0`)** | Implemented (Mock active; Physical gated) | Requires `read_only: false`, `physical_jog_enabled: true`, stationary verification, joint frame only, `max_jog_step_deg <= 5.0°`, `max_speed_pct <= 10.0%`, single active command, prospective envelope check |
| **Teach Point `MoveJ` Replay** (`command_source: "teach_point"`) | Implemented (Mock active; Physical gated) | Requires `read_only: false`, `physical_movej_enabled: true`, stationary verification, same-driver provenance (`source_position_driver == driver`), `max_teach_step_deg <= 15.0°` (configurable `[1.0, 30.0]`), `max_speed_pct <= 10.0%` |
| **`MoveL`, Cartesian Jog (`ref != 0`), `RobotEnable`, `ResetAllError`, `Gripper`** | **Locked** | Strictly blocked across `MotionManager`, REST API, and Web UI |

---

## 2. Implemented Changes
## 2. Implemented Changes

### Backend & Safety Config
- [backend/config.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/backend/config.py) & [config/robot_config.yaml](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/config/robot_config.yaml): Added `motion.physical_jog_enabled` (`false` default), `motion.max_jog_step_deg` (`5.0` clamped to `[0.2, 5.0]`), `motion.max_teach_step_deg` (`15.0` clamped to `[1.0, 30.0]`), and `is_physical_jog_unlocked(cfg)`.
- [backend/motion_models.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/backend/motion_models.py): Extended `MotionTargetPayload` (`source_position_name`, `source_position_driver`), `StationaryVerificationReport` (`euler_check`), and `MotionCapabilitiesModel` (`physical_jog_enabled`, `euler_convention_verified`, `euler_check_note`, `max_teach_step_deg`, `max_jog_step_deg`).
- [backend/motion_manager.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/backend/motion_manager.py):
  - Enforces separate Fairino opt-in gate for `jog` (`physical_jog_enabled`) vs `move_j`/`stop` (`physical_movej_enabled`).
  - Validates Joint-frame-only `jog` step limits, prospective URDF/controller envelope bounds (`curr_deg + dir * step`), and tracks Jog target deltas through completion telemetry.
  - Enforces **cross-driver provenance lock** (`source_position_driver == driver`) and `max_teach_step_deg` cap on `command_source == "teach_point"` requests so mock-captured points can never replay onto the physical FR5.
- [backend/robot_service.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/backend/robot_service.py): Passes `fr5_model` into driver `verify_stationary(fr5_model=...)` and dispatches `jog` commands in Mock and unlocked Fairino modes.

### Drivers
- [drivers/mock_driver.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/drivers/mock_driver.py): Implemented `start_jog(axis, direction, step, frame='joint', speed_pct=10.0)` and `stop_jog(frame='joint')` backed by time-interpolated mock `move_joints`.
- [drivers/fairino_sdk_driver.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/drivers/fairino_sdk_driver.py):
  - Implemented `verify_stationary(fr5_model=None)` Euler check comparing `extrinsic_xyz` and `intrinsic_zyx` via `compare_fk_vs_sdk_pose` from [frontend/fr5_kinematics.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/frontend/fr5_kinematics.py), surfacing `euler_check` without unlocking `MoveL`.
  - Implemented Joint-frame-only `start_jog` calling bounded `StartJOG(ref=0, nb=axis, dir=sdk_dir, vel=vel, acc=100.0, max_dis=step)` (with parameter support for both real FAIRINO RPC and `_Phase33FakeSDK`) and `stop_jog` (`StopJOG` / `ImmStopJOG`).

### Web API & Web Frontend
- [web_api/routes/motion.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_api/routes/motion.py), [web_api/routes/health.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_api/routes/health.py), [web_api/main.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_api/main.py): Exposed Phase 3.3 capabilities (`physical_jog_enabled`, `max_jog_step_deg`, `max_teach_step_deg`), passed `FR5Model` into `verify-stationary`, and updated API version to `3.3.0`.
- [web_frontend/src/types/robot.ts](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_frontend/src/types/robot.ts), [web_frontend/src/pages/MotionControl.tsx](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_frontend/src/pages/MotionControl.tsx): Added **Supervised Joint Jog (`J1–J6`, steps `0.5° / 1° / 2° / 5°`)** card and **Euler Check (`FK vs SDK`)** diagnostics readout while keeping Cartesian `MoveL`, `Enable Servo`, and `Gripper` disabled.
- [web_frontend/src/pages/TeachPoints.tsx](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_frontend/src/pages/TeachPoints.tsx): Added live **`ΔJ1..ΔJ6` delta preview**, **cross-driver lock banner**, `max_teach_step_deg` validation, `Move to Position` queue action, and inline `Approve / Reject / Cancel / Stop` controls.

---

## 3. Automated Verification Results (Mock & Fake SDK Only)

1. **Python Compile & Full Unittest Suite**
   - Command: `.\.venv\Scripts\python.exe -m compileall -q backend interfaces drivers web_api scripts; if ($?) { .\.venv\Scripts\python.exe -m unittest discover -s tests -v }`
   - Result: **Ran 63 tests in 17.766s — `OK`** (0 failures, 0 errors, 0 skipped), including `Phase33JogAndTeachReplayTests` in [tests/test_phase_3_3_jog_and_teach_replay.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/tests/test_phase_3_3_jog_and_teach_replay.py):
     - `test_config_keeps_physical_jog_locked_by_default_and_clamps_caps`
     - `test_euler_check_in_stationary_probe_and_supervised_joint_jog`
     - `test_teach_point_replay_blocks_cross_driver_and_caps_step`
2. **Frontend Typecheck, Lint, Vitest & Production Build**
   - Command (`web_frontend/`): `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
   - Result:
     - `tsc --noEmit`: **0 errors**
     - `eslint .`: **0 errors**
     - `vitest run`: **5 passed (5)** test files, **18 passed (18)** tests (`uiAndPages.test.tsx` 7 tests including `TeachPoints` provenance & Read-Only lock test)
     - `vite build`: built cleanly into `web_frontend/dist/`

*No commands were sent to the physical FR5 robot during automated testing.*

---

## 4. Operator Hardware Verification Guide (`192.168.58.2`)

Keep hand near the **physical Emergency Stop button** at all times, ensure workspace clearance, and perform stages in order:

### Stage A — Stationary Euler Convention Check (`READ ONLY` Safe)
1. Ensure `config/robot_config.local.yaml` sets `driver: fairino` and keep `read_only: true` first (or proceed with opt-in only after Stage A).
2. Start backend: `.\.venv\Scripts\python.exe -m scripts.run_web_dev --config config\robot_config.local.yaml` and open `http://127.0.0.1:8000` (or Vite `:5173`).
3. Click **Connect**, navigate to **Motion**, and click **Run Stationary Verification**.
4. Confirm in **Stationary & Euler Check**:
   - CNDE Liveliness = `live`
   - `StopMove (TCP 8080)` dry probe = `OK`
   - **Euler Check** shows best convention (`extrinsic_xyz` or `intrinsic_zyx`) and small rotation/translation residual (expected `< 2.0°` / `< 5.0 mm` when base/flange frames align).

### Stage B — Supervised Joint Jog (`<= 1°–2°` Micro-Step)
1. In `config/robot_config.local.yaml` (local untracked override), set:
   ```yaml
   driver: fairino
   read_only: false
   motion:
     physical_movej_enabled: true
     physical_jog_enabled: true
     max_step_deg: 5.0
     max_teach_step_deg: 15.0
     max_jog_step_deg: 5.0
     max_speed_pct: 10.0
   ```
2. Restart backend, **Connect**, confirm robot is enabled/healthy in controller teach pendant, and run **Run Stationary Verification** for this session.
3. In **Supervised Joint Jog**, select **`J6`**, step **`1°`**, speed **`5%`**, click **`Jog J6 +`** to queue, inspect pending target, click **Approve**, and verify `J6` advances by `+1.0°` and completes cleanly (`completed`). Test **`Jog J6 -`** (`1°`) back to origin.

### Stage C — Teach Point `MoveJ` Replay (`fairino` Provenance Only)
1. Navigate to **Teach Points**. Confirm **mock** points show the red **Cross-driver safety lock** and cannot be replayed on `fairino`.
2. Capture a safe stationary point via the desktop/Teach workflow under `driver: fairino` (or select an existing `fairino` point whose max `|ΔJ|` from current pose is `<= 15°`, e.g., `2°–5°`).
3. Inspect the **Joint Delta (`ΔJ1..ΔJ6`)** readout, set speed **`5%`**, click **Move to Position**, confirm pending command summary, and click **Approve**. Keep **Stop** ready and confirm the robot reaches the saved pose (`completed`).

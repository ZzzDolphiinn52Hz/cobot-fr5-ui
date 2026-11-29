# Phase 3.2 Implementation Report — Supervised MoveJ & Out-of-Band Stop Architecture

**Date:** 2026-11-27  
**Workspace:** `fr5_python_starter`  
**Status:** Software Implementation & Automated Verification Complete (60/60 Python, 17/17 Frontend); Ready for Operator Stationary & Micro-Step Hardware Acceptance

---

## 1. Blockers Resolved from Phase 3.1

1. **Out-of-Band Preemptible Stop (`TCP port 8080`)**:
   - Implemented `_send_stop_tcp_8080()` and `stop_out_of_band()` in [fairino_sdk_driver.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/drivers/fairino_sdk_driver.py) with bounded socket timeout (`rpc_timeout_sec=2.5s`) and optional mTLS support.
   - `RobotService.stop_motion_oob()` and `POST /api/v1/motion/stop` bypass both `HeadlessTelemetryService`'s serialized worker AND `RobotService.RLock`, verified in unit tests while another thread deliberately holds `RobotService.lock`.
2. **Eliminated Infinite `socket.error` Retry Hazard & Blocking RPC Hang**:
   - Without touching vendor [Robot.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/third_party/windows/fairino/Robot.py), `FairinoSDKDriver.move_joints()` dispatches `GetForwardKin` + non-blocking `MoveJ(..., blendT=0.0)` over a private `_BoundedXMLRPCTransport` proxy with finite timeout (`2.5s`), eliminating `Robot.py`'s `while flag: except socket.error` infinite retry loop.
3. **CNDE Packet Liveliness Observation**:
   - `FairinoSDKDriver._observe_cnde_freshness()` tracks `packet.frame_cnt` advances (`cnde_frame_cnt_advancing` vs `unknown`) instead of unconditionally claiming packet freshness.
4. **Hard Dual-Opt-In & Supervised Step/Speed/Servo Caps**:
   - Default `config/robot_config.yaml` keeps `read_only: true` and `motion.physical_movej_enabled: false`.
   - Unlocking supervised `MoveJ` requires **both** `read_only: false` AND `motion.physical_movej_enabled: true` in operator-controlled `config/robot_config.local.yaml`, **plus** passing `POST /api/v1/motion/verify-stationary` (`StationaryVerificationReport`).
   - Enforces hard software caps (`max_step_deg` clamped `[0.5, 15.0]`, default `5.0°`; `max_speed_pct` clamped `[1.0, 20.0]`, default `10.0%`), manual servo enable prerequisite (`enabled == True`), tighter URDF ∩ Controller Soft Limits, and zero auto-enable / zero auto-reset / zero auto-retry.
   - `MoveL`, `StartJOG`, `RobotEnable`, `ResetAllError`, and `Gripper` remain **locked/disabled**.

---

## 2. Modified & Added Files

- **Config & Drivers:** [backend/config.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/backend/config.py), [config/robot_config.yaml](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/config/robot_config.yaml), [drivers/fairino_sdk_driver.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/drivers/fairino_sdk_driver.py), [drivers/mock_driver.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/drivers/mock_driver.py)
- **Motion Orchestration & Web API:** [backend/motion_models.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/backend/motion_models.py), [backend/motion_manager.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/backend/motion_manager.py), [backend/robot_service.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/backend/robot_service.py), [web_api/dependencies.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_api/dependencies.py), [web_api/schemas.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_api/schemas.py), [web_api/routes/health.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_api/routes/health.py), [web_api/routes/motion.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_api/routes/motion.py), [web_api/main.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_api/main.py)
- **Web Frontend:** [web_frontend/src/types/robot.ts](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_frontend/src/types/robot.ts), [robotApi.ts](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_frontend/src/services/robotApi.ts), [Header.tsx](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_frontend/src/components/layout/Header.tsx), [Sidebar.tsx](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_frontend/src/components/layout/Sidebar.tsx), [MotionControl.tsx](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_frontend/src/pages/MotionControl.tsx)
- **Tests & Docs:** [tests/test_phase_3_2_supervised_motion.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/tests/test_phase_3_2_supervised_motion.py), [uiAndPages.test.tsx](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/web_frontend/src/tests/uiAndPages.test.tsx), [API_DOCUMENTATION.md](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/API_DOCUMENTATION.md), [PROJECT_STATUS.md](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/PROJECT_STATUS.md)

---

## 3. Automated Verification Results (Mock & Fake SDK Only)

- **Frontend (`web_frontend/`):** `npm run typecheck`, `npm run lint`, `npm test` (**5 files / 17 tests PASS**), `npm run build` (**PASS**).
- **Python Backend & Desktop:** `compileall` (**PASS**), `unittest discover -s tests -v` (**60 / 60 tests PASS** in `16.965s`, including all 4 tests in [test_phase_3_2_supervised_motion.py](file:///f:/Downloads/FR5_Python_Qt_MCP_Starter/fr5_python_starter/tests/test_phase_3_2_supervised_motion.py)).

---

## 4. Operator Guide: Stationary Verification & First Micro-Step MoveJ on FR5 (`192.168.58.2`)

### Stage A — Stationary Verification While Still `READ ONLY` (Zero Motion Risk)
1. Ensure PySide6 desktop app (`main.py`) is closed, workspace around FR5 is clear, and physical **E-Stop** is in hand.
2. Keep `config/robot_config.local.yaml` in its current `read_only: true` state and launch:
   ```powershell
   .\.venv\Scripts\python.exe -m scripts.run_web_dev
   ```
3. Open `http://127.0.0.1:5173/` (or `:8000`), click **Connect**, open **Motion** page, and verify Header shows **`FAIRINO — READ ONLY`**.
4. Click **Run Stationary Verification** (robot stays completely still):
   - Confirm **`Stop Channel (TCP 8080)`** reports `rc=0`.
   - Confirm **`CNDE Liveliness`** reports `cnde_frame_cnt_advancing`.
   - Confirm **`Controller Soft Limits`** and **`ForwardKin Check`** succeed cleanly, and verify **Request Supervised MoveJ** still stays locked (`403`).

### Stage B — Supervised Micro-Step `MoveJ` (Only After Stage A Passes 100%)
1. Stop `run_web_dev` (`Ctrl+C`), enable supervised MoveJ explicitly in `config/robot_config.local.yaml`:
   ```yaml
   read_only: false
   motion:
     physical_movej_enabled: true
     require_stationary_check: true
     max_step_deg: 5.0
     max_speed_pct: 5.0
   ```
2. On the physical FR5 controller/pendant, confirm **manual mode / clear workspace / servo enabled (`enabled = Yes`)**, restart `.\.venv\Scripts\python.exe -m scripts.run_web_dev`, and click **Connect**.
3. Header must show **`FAIRINO — SUPERVISED MOVEJ (CAPPED)`**. Run **Run Stationary Verification** again so the session verifies live TCP 8080 stop before unlocking `MoveJ`.
4. Click **Load Current**, use `+2°` on **J6** (wrist flange — safest axis to test first!), set Speed `5%`, click **Request Supervised MoveJ**, inspect all interlocks, and click **Approve & Execute MoveJ**.
5. Verify both the physical J6 rotation (`+2°`) and live Web 3D Digital Twin reach target cleanly (`completed` / `confirmed`), and test **Stop Move (TCP 8080 • Not E-Stop)** on a second `5°` step at `2–3%` speed to verify prompt mid-motion deceleration.
6. After testing, restore `read_only: true` / `physical_movej_enabled: false` in `config/robot_config.local.yaml` if leaving the cell unattended.

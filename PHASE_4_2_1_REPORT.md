# Phase 4.2.1 Report — Development Environment Standardization

**Date:** 2026-12-01  
**Baseline:** Phase 4.1 (AI/MCP Approval & Safety Hardening)  
**Status:** Complete on Development Laptop (Python `pip check` clean, Python `unittest` **81/81**, Frontend `tsc`/`eslint`/`vitest` **18/18**/`vite build` clean, Isolated Clean-Install + Repeatability verified). Company PC migration (Phase 4.2.2) and release packaging (Phase 4.2.3) remain pending as separate phases.

---

## 1. Executive Summary

Phase 4.2.1 standardizes the Windows development environment for **FAIRINO FR5 Control Center** so that migrating from a personal laptop to a company Windows PC requires only:
1. Installing Python 3.11 (64-bit), Node.js (>= 20), and Git.
2. Cloning the repository.
3. Running `.\deployment\setup_dev.ps1`.
4. Verifying with `.\deployment\check_environment.ps1`.
5. Launching in safe Mock Mode via `.\.venv\Scripts\python.exe -m scripts.run_web_dev --config config/robot_config.yaml`.

All Phase 4.1 robot control, motion safety interlocks, AI/MCP approval gates, software STOP, Gripper/Force Sensor handling, Digital Twin kinematics, and Web HMI UI/UX were preserved completely unchanged.

---

## 2. Original Environment Inventory (Personal Development Laptop)

| Component | Observed Baseline |
| --- | --- |
| **OS** | Microsoft Windows 11 Home Single Language (`10.0.26300`, 64-bit `AMD64`) |
| **Python** | `Python 3.11.9` (`MSC v.1938 64 bit (AMD64)`) |
| **pip** | `pip 26.3` (venv) |
| **Node.js** | `v26.13.1` (`C:\Program Files\nodejs\node.exe`) |
| **npm** | `11.20.0` (`C:\Program Files\nodejs\npm.cmd`) |
| **Git** | `git version 2.47.1.windows.1` |
| **FAIRINO SDK** | Bundled `third_party/windows/fairino/Robot.py` — `SDK:V2.3.2` (target controller `Robot:V4.0.2`), requires `python-mbedtls==2.10.1` |
| **Frontend Lockfile** | `web_frontend/package-lock.json` (`lockfileVersion: 3`, 493 entries; `react 18.3.1`, `three 0.169.0`, `vite 5.4.21`, `typescript 5.9.3`, `vitest 2.1.9`, `tailwindcss 3.4.19`, `eslint 9.39.5`) |
| **Native / Windows Notes** | `pywin32==312` (`sys_platform == "win32"` required by `mcp`), `python-mbedtls==2.10.1` (pre-built cp311 win_amd64 wheel), `cryptography==50.0.2` + `cffi==2.1.1` (pre-built cp311 win_amd64 wheels), `PySide6==6.12.0` (legacy Qt Desktop & Qt tests). No C++ compiler required on target machine when using Python 3.11 64-bit wheels. |

---

## 3. Dependency Audit Results

AST import inspection across `backend/`, `drivers/`, `interfaces/`, `frontend/`, `web_api/`, `mcp_server/`, `scripts/`, `tests/`, and `third_party/windows/`:

| Module Group | Direct Third-Party Imports | Required By |
| --- | --- | --- |
| `backend/` | `pydantic`, `PyYAML` | Web Runtime & Legacy Desktop |
| `web_api/` | `fastapi`, `pydantic` (+ `frontend.fr5_kinematics` → `numpy`, `trimesh`) | Web Runtime |
| `mcp_server/` | `mcp` | Web Runtime & MCP stdio |
| `scripts/` | `uvicorn`, `httpx`, `websockets`, `mcp` | Web Launchers & Verification Scripts |
| `third_party/windows/fairino/Robot.py` | `mbedtls` (`python-mbedtls`) | FAIRINO SDK Runtime & Offline Import |
| `frontend/` | `numpy`, `trimesh`, `PySide6`, `pyqtgraph`, `PyOpenGL` | `numpy`/`trimesh` used by Web FK; `PySide6`/`pyqtgraph`/`PyOpenGL` used only by Legacy Desktop Qt HMI |
| `tests/` | `fastapi`, `httpx`, `pydantic`, `uvicorn`, `websockets`, `numpy`, `PySide6` | Full Regression Test Suite |

No unrelated, personal, machine-specific, or non-portable packages were found in `.venv` (all 47 installed packages map cleanly to direct + required transitive dependencies).

---

## 4. Missing / Undeclared Dependencies Discovered

1. **`python-mbedtls==2.10.1`**: Imported directly by `third_party/windows/fairino/Robot.py` (`from mbedtls.tls import ...`), previously **completely missing** from `requirements.txt`, `requirements-web.txt`, and `requirements-3d.txt`.
2. **`numpy` & `trimesh` in Web Runtime**: Required by `web_api/main.py` via `frontend/fr5_kinematics.py`, previously declared only in `requirements-3d.txt` and missing from `requirements-web.txt`.
3. **`PyYAML` & `mcp` in Web Runtime**: Required by `backend/config.py`, `web_api/main.py`, and `mcp_server/robot_tools.py`, previously declared only in `requirements.txt`.
4. **Exact Transitive Pinning**: Previous requirements files used unpinned ranges only (`>=...`), risking version drift across machines.

---

## 5. Exact Supported Environment Versions

Documented in [environment.json](environment.json):
- **OS:** Windows 10 / Windows 11 64-bit (`AMD64`)
- **Python:** `3.11.x` 64-bit (`>=3.11.0,<3.12.0`; tested `3.11.9`)
- **Node.js:** `>= 20` 64-bit (tested `v26.13.1`, `npm 11.20.0`)
- **Git:** Git for Windows 64-bit (tested `2.47.1`)
- **FAIRINO SDK:** Bundled `V2.3.2` (`third_party/windows/fairino/Robot.py`) + `python-mbedtls==2.10.1`

---

## 6. Files Added and Modified

### Added
- [requirements-runtime.txt](requirements-runtime.txt) — Direct Web Backend, MCP, Kinematics, and FAIRINO SDK dependencies.
- [requirements-dev.txt](requirements-dev.txt) — Extends `requirements-runtime.txt` with Legacy Desktop Qt & test dependencies (`PySide6`, `pyqtgraph`, `PyOpenGL`).
- [requirements-runtime.lock.txt](requirements-runtime.lock.txt) — Exact pinned 39-package runtime lockfile (direct + transitive, Windows x64 Python 3.11).
- [requirements-dev.lock.txt](requirements-dev.lock.txt) — Exact pinned 47-package dev lockfile (`-r requirements-runtime.lock.txt` + Qt/3D stack).
- [environment.json](environment.json) — Machine-readable non-sensitive environment specification and asset manifest.
- [deployment/setup_dev.ps1](deployment/setup_dev.ps1) — Idempotent Windows development setup script.
- [deployment/check_environment.ps1](deployment/check_environment.ps1) — Diagnostic-only environment verification script.
- [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) — Vietnamese deployment, troubleshooting, corporate proxy, and safe migration guide.
- [PHASE_4_2_1_REPORT.md](PHASE_4_2_1_REPORT.md) — This report.

### Modified
- [PROJECT_STATUS.md](PROJECT_STATUS.md) — Recorded Phase 4.2.1 completion and kept Phase 4.2.2 (company PC migration) & Phase 4.2.3 (release packaging) open.

### Removed
- `requirements.txt`, `requirements-web.txt`, `requirements-3d.txt` — superseded by the standardized `requirements-runtime*.txt` and `requirements-dev*.txt` manifests (references in [README.md](README.md) updated accordingly).

*(Existing `web_frontend/package-lock.json` and `.gitignore` were verified and preserved cleanly.)*

---

## 7. Dependency Management Decisions

- Separated **Runtime** (`requirements-runtime*.txt`, 39 locked packages) from **Dev / Legacy Qt** (`requirements-dev*.txt`, 47 locked packages via `-r requirements-runtime.lock.txt`) to eliminate duplication while keeping full regression tests (`test_ui.py`, `test_phase_2_3.py`) working out of the box.
- Preserved `web_frontend/package-lock.json` untouched and standardized on `npm ci` for deterministic frontend installs.
- Marked `pywin32==312; sys_platform == "win32"` with a platform marker.
- Kept `.gitignore` excluding `.venv/`, `web_frontend/node_modules/`, `web_frontend/dist/`, `.runtime/`, and all `config/*.local.yaml` operational/secret files.

---

## 8. Setup Script Behavior (`deployment/setup_dev.ps1`)

- Resolves repository root dynamically from `$PSScriptRoot` (verified on paths containing spaces).
- Validates `Python 3.11 (64-bit)`, `Node.js >= 20`, `npm`, and `Git`; prints clear manual installation instructions if missing (never installs external system software automatically).
- Creates `.venv` if absent; validates existing `.venv` and refuses to silently delete an incompatible `.venv`.
- Installs `requirements-dev.lock.txt` strictly inside `.venv` (never modifies global Python).
- Runs `pip check` and offline `mbedtls` + `fairino.Robot` import check (zero robot network traffic).
- Runs `npm ci` and `npm run build` in `web_frontend/`.
- Executes `.\deployment\check_environment.ps1` and supports optional `-RunTests` regression mode.
- Safe to re-run repeatedly; does not modify `config/*.local.yaml`, start servers, or enable physical motion.

---

## 9. Diagnostic Script Behavior (`deployment/check_environment.ps1`)

- Read-only diagnostic script checking 14 categories (project files, Python version/arch, `.venv`, `pip`, exact locked Python packages, `pip check`, offline FAIRINO SDK import, Node.js, npm, Git, frontend `node_modules`/lockfile marker, URDF + 7 FR5 STL meshes, default safe config `driver=mock`/`read_only=true`/`127.0.0.1`, and `web_frontend/dist`).
- Prints color-coded `[PASS]`, `[WARN]`, `[FAIL]` statuses and exits `0` when ready or `1` when mandatory checks fail.

---

## 10. Actual Regression Test Results (Mock / Isolated Only)

- `.\.venv\Scripts\python.exe -m pip check`: **No broken requirements found.**
- `.\.venv\Scripts\python.exe -m unittest discover -s tests -v`: **81/81 tests `OK`**.
- `web_frontend`:
  - `npm run typecheck` (`tsc --noEmit`): **0 errors**
  - `npm run lint` (`eslint .`): **0 errors**
  - `npm test` (`vitest run`): **5 files passed, 18/18 tests passed**
  - `npm run build` (`tsc -b && vite build`): **Built cleanly into `web_frontend/dist/`**
- `.\deployment\check_environment.ps1`: **14/14 `[PASS]`, exit code `0`**.

---

## 11. Clean-Install Verification Results

Executed in an isolated temporary directory **containing spaces** (`%TEMP%\fr5 clean install verify`) with `.venv`, `node_modules`, `dist`, `.runtime`, and all `*.local.yaml` excluded:
1. **Diagnostic before setup (`check_environment.ps1`):** Exited `1` (`7 failed, 1 warning`) accurately reporting missing `.venv`, Python deps, `node_modules`, and `dist`.
2. **First `setup_dev.ps1` run:** Exited `0` — created fresh Python 3.11.9 `.venv`, installed all 47 locked packages, passed `pip check`, verified offline `mbedtls` + `fairino.Robot` import, ran `npm ci` (445 packages), built `web_frontend/dist` in 11.78s, and passed **14/14 `[PASS]`** in `check_environment.ps1`.
3. **Repeatability (second `setup_dev.ps1` run):** Exited `0` cleanly, reusing `.venv` and passing all checks.
4. **Cleanup:** Temporary directory deleted; original `.venv`, `node_modules`, and `config/*.local.yaml` remained completely untouched.

---

## 12. Known Limitations and Unresolved Issues

- **Company PC not yet tested:** Actual execution on the target company Windows PC (Phase 4.2.2) — including corporate proxy, firewall, or antivirus scanning — has not yet been performed.
- **Physical robot verification not repeated:** No physical FR5 commands were executed in Phase 4.2.1; hardware acceptance remains separate.
- **npm audit warnings:** `npm ci` reports upstream advisory warnings in transitive frontend dev/chart packages (`recharts`, `eslint`, etc.); dependencies were intentionally not upgraded in Phase 4.2.1 per baseline freeze rules.
- **PowerShell ExecutionPolicy:** On locked-down corporate PCs where unsigned local `.ps1` scripts are blocked by default, operators may need IT-approved process-scoped invocation as documented in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md).

---

## 13. Exact Migration Instructions for the Company PC

1. Install **Python 3.11.9 (64-bit)**, **Node.js 20 LTS / 22 LTS (64-bit)**, and **Git for Windows (64-bit)**.
2. Clone the repository:
   ```powershell
   git clone https://github.com/ZzzDolphiinn52Hz/cobot-fr5-ui.git
   cd cobot-fr5-ui
   ```
3. Run automated setup:
   ```powershell
   .\deployment\setup_dev.ps1
   ```
4. Verify the environment:
   ```powershell
   .\deployment\check_environment.ps1
   ```
5. Start the application in safe Mock Mode:
   ```powershell
   .\.venv\Scripts\python.exe -m scripts.run_web_dev --config config/robot_config.yaml
   ```

---

## 14. Confirmation of Preserved Architecture & Safety

No changes were made in Phase 4.2.1 to `RobotService`, `MotionManager`, `ActionRunner`, `RobotInterface`, FAIRINO SDK source code, physical motion logic, AI/MCP approval mechanisms, software STOP, Gripper/Force Sensor logic, REST/WebSocket contracts, Web UI/UX, Digital Twin kinematics, or safety interlocks.

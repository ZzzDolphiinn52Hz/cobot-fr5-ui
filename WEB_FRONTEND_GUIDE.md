# Web Frontend & Live 3D Digital Twin Guide (Phase 2.5)

## 1. Prerequisites
- **Node.js**: LTS `v26.13.1` / **npm**: `11.20.0` (verified on Windows)
- **Python**: `.venv` from Phase 2.4 (`FastAPI`, `Uvicorn`, `websockets`, `PyYAML`, etc.)
- **FR5 URDF / STL Assets**: `assets/fairino_description/` served read-only by FastAPI at `/assets/fairino_description/`

## 2. Install Frontend Dependencies
Using the committed lockfile (`web_frontend/package-lock.json`):
```powershell
cd web_frontend
npm ci
```

## 3. Running in Development Mode (Mock Simulation Default)
From the workspace root (`fr5_python_starter`), start both the FastAPI Web Backend (`127.0.0.1:8000`) and the Vite dev server (`127.0.0.1:5173`) in one command:
```powershell
.\.venv\Scripts\python.exe -m scripts.run_web_dev --config config/robot_config.yaml
```
Then open `http://127.0.0.1:5173/` in Chrome/Edge/Firefox. Vite automatically proxies:
- `/api/*` -> `http://127.0.0.1:8000`
- `/assets/*` -> `http://127.0.0.1:8000`
- `/ws/*` -> `ws://127.0.0.1:8000`

### Single-Origin Production Mode
When `web_frontend/dist/` has been built (`npm run build`), FastAPI also serves the built SPA directly on `http://127.0.0.1:8000/` without conflicting with `/api`, `/ws`, `/docs`, `/redoc`, or `/assets/fairino_description/`:
```powershell
cd web_frontend
npm run build
cd ..
.\.venv\Scripts\python.exe -m scripts.run_web_server --config config/robot_config.yaml --host 127.0.0.1 --port 8000
```

## 4. Safe Testing Against Real FAIRINO FR5 (Read-Only)
1. Close any PySide6 Desktop HMI instance first (`main.py`) so only **one** host process holds an SDK connection to `192.168.58.2`.
2. Ensure `config/robot_config.local.yaml` is set to `driver: fairino` and `read_only: true`.
3. Launch the web stack using default config resolution (omit `--config`):
   ```powershell
   .\.venv\Scripts\python.exe -m scripts.run_web_dev
   ```
4. Verify header banner displays **`FAIRINO — READ ONLY`** and **`READ-ONLY HMI • Software diagnostics and 3D visualization are not safety-rated...`**.
5. Physical motion, servo enable, and gripper commands remain disabled throughout Phase 2.5.

## 5. Browser Verification & Testing Commands
From `web_frontend/`:
```powershell
npm run typecheck
npm run lint
npm test
npm run build
```
From workspace root:
```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

## 6. Architecture Overview
- `src/types/robot.ts`: Typed contracts matching `web_api/schemas.py`.
- `src/services/apiClient.ts` & `src/services/robotApi.ts`: REST client with `X-Request-ID`, timeouts, and zero automatic retries on mutations.
- `src/services/telemetrySocket.ts`: Shared WebSocket telemetry client (`/ws/v1/telemetry`) with schema `1.0` validation, sequence gap tracking, heartbeat monitor, and exponential backoff (`1s..15s`).
- `src/hooks/useTelemetryConnection.ts`: Application-level lifecycle hook owning the single shared WebSocket, bootstrap requests, health/performance polling, and Connect/Disconnect/Refresh controls.
- `src/stores/`: Zustand stores for connection health (`connectionStore`), robot snapshots & bounded 120-sample joint history (`robotStore`), and browser-local visual preferences (`uiStore`).
- `src/digital_twin/`: Pure Three.js URDF FK engine (`RobotKinematics.ts`), crease-angle shading (`meshNormals.ts`), bounded visual-only interpolator (`JointInterpolator.ts`), bounded SDK TCP trail (`TCPTrail.tsx`), coordinate frames (`CoordinateFrames.tsx`), camera presets (`CameraControls.tsx`), URDF/STL loader (`RobotModel.tsx`), and viewport container (`RobotScene.tsx`).
- `src/pages/`: `Dashboard` (includes Live 3D Digital Twin), `MotionControl` (locked), `TeachPoints` (mock-write / live inspect), `Gripper` (disabled), `AIMCP` (read-only governance), `Settings` (system readback + browser display prefs).

## Phase 4.1 — Phê duyệt Teach Action và kế hoạch AI/MCP

- External MCP `run_teach_action` gửi đề xuất từ Teach Action của driver hiện hành. Mở **AI/MCP** trong HMI để xem các đề xuất đang chờ cùng các bước và số vòng. **Approve & Run** gửi ID của kế hoạch đã hiển thị. Backend dùng bản chụp đã lưu, hết hạn theo `app.request_ttl_sec`, dùng được một lần trong cùng phiên kết nối.
- Để duyệt kế hoạch hoặc chạy chuỗi Teach Action với Fairino, đặt `FR5_OPERATOR_APPROVAL_TOKEN` trong môi trường khởi chạy backend. Dùng chuỗi bí mật ngẫu nhiên tối thiểu 24 ký tự, chỉ cấp cho người vận hành. Nhập vào ô **Khóa phê duyệt** trên HMI. Mock Mode không bắt buộc khóa nếu backend chưa cấu hình. Trường này nằm trong bộ nhớ trang và không đi vào chat hoặc cấu hình provider.
- Simulation hiển thị nội suy khớp và trình tự thao tác. Preview chưa đánh giá va chạm, vùng làm việc hay quỹ đạo thực. Software STOP có thể trả đã hủy lệnh chờ, đã yêu cầu, đã xác nhận trục dừng hoặc chưa xác định. Đối với Teach Action, runner cần feedback cho lệnh đặt vị trí gripper trước khi sang bước kế tiếp.

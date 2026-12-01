# Hướng dẫn Cài đặt & Chuyển Môi trường Phát triển — FAIRINO FR5 Control Center (Phase 4.2.1)

Tài liệu này hướng dẫn thiết lập môi trường phát triển chuẩn, tái lập được trên máy tính Windows mới của công ty mà không cần cài thủ công từng thư viện hay mang theo dữ liệu vận hành cũ.

---

## 1. Môi trường Windows được hỗ trợ

| Thành phần | Phiên bản yêu cầu | Phiên bản đã kiểm thử (Baseline) |
| --- | --- | --- |
| **Hệ điều hành** | Windows 10 / Windows 11 (64-bit, `AMD64`) | Windows 11 64-bit (`10.0.26300`) |
| **Python** | **Python 3.11.x (64-bit)** (`>=3.11.0,<3.12.0`) | `Python 3.11.9` (64-bit), `pip 26.3` |
| **Node.js & npm** | **Node.js >= 20 LTS** (64-bit, khuyên dùng 20 LTS / 22 LTS / 26.x) | `Node.js v26.13.1`, `npm 11.20.0` |
| **Git** | Git for Windows (64-bit) | `git 2.47.1.windows.1` |
| **FAIRINO SDK** | Đi kèm trong repo (`third_party/windows/fairino/Robot.py`) | `SDK V2.3.2` (Controller `Robot V4.0.2`), yêu cầu `python-mbedtls` |

Thông tin chuẩn môi trường được lưu không chứa bí mật tại [environment.json](environment.json).

---

## 2. Điều kiện tiên quyết trên máy công ty

Trước khi chạy script cài đặt, đảm bảo máy công ty đã cài sẵn (qua Software Center của IT công ty hoặc bộ cài chính thức):

1. **Python 3.11.x 64-bit** (ưu tiên `3.11.9`, chọn *Add python.exe to PATH* hoặc cài kèm `py` launcher).
2. **Node.js 20 LTS hoặc 22 LTS (64-bit)** (đi kèm `npm`).
3. **Git for Windows (64-bit)**.

> **Lưu ý chính sách IT & bảo mật:** Script cài đặt **không** yêu cầu quyền Administrator, **không** tự tải phần mềm hệ thống bên ngoài, **không** sửa đổi gói Python toàn cục (global site-packages), và **không** yêu cầu tắt ExecutionPolicy hay tường lửa Windows.

---

## 3. Clone repository

Mở PowerShell tại thư mục làm việc mong muốn (hỗ trợ cả đường dẫn có dấu cách):

```powershell
git clone https://github.com/ZzzDolphiinn52Hz/cobot-fr5-ui.git
cd cobot-fr5-ui
```

---

## 4. Cài đặt tự động môi trường phát triển

Chạy duy nhất một lệnh từ thư mục gốc repository:

```powershell
.\deployment\setup_dev.ps1
```

*(Nếu chính sách PowerShell của công ty hạn chế chạy script chưa ký theo mặc định của phiên hiện tại, bạn có thể chạy với scope tiến trình đơn lẻ mà không sửa chính sách hệ thống: `powershell -ExecutionPolicy Bypass -File .\deployment\setup_dev.ps1` — chỉ dùng khi được chính sách IT cho phép.)*

Script sẽ tự động thực hiện lần lượt:
1. Kiểm tra `Python 3.11 (64-bit)`, `Node.js >= 20`, `npm`, `Git`.
2. Tạo môi trường ảo cục bộ `.venv` (hoặc kiểm tra tương thích nếu `.venv` đã tồn tại; không tự ý xóa `.venv` cũ không tương thích).
3. Cài đặt đúng phiên bản đã khóa trong `requirements-dev.lock.txt` vào `.venv`.
4. Chạy `pip check` và kiểm tra import offline `python-mbedtls` + `fairino.Robot` (không kết nối robot).
5. Cài đặt phụ thuộc frontend bằng `npm ci` (giữ nguyên `web_frontend/package-lock.json`).
6. Build giao diện React production (`npm run build`).
7. Chạy chẩn đoán môi trường `.\deployment\check_environment.ps1`.

Muốn chạy luôn toàn bộ bộ kiểm thử tự động (Mock/cô lập, không chạm robot thật) ngay sau khi cài:

```powershell
.\deployment\setup_dev.ps1 -RunTests
```

---

## 5. Kiểm tra chẩn đoán môi trường

Bất cứ lúc nào cần kiểm tra tình trạng môi trường (chỉ đọc, không cài đặt, không sửa cấu hình, không kết nối robot):

```powershell
.\deployment\check_environment.ps1
```

Kết quả đạt chuẩn sẽ hiển thị `[PASS]` cho tất cả mục bắt buộc và kết thúc bằng `ENVIRONMENT READY` (exit code `0`).

---

## 6. Khởi chạy ứng dụng

### Chế độ Phát triển (Development Mode — FastAPI + Vite HMR)

Khởi chạy an toàn ở **Mock Mode** (mặc định `driver: mock`, `read_only: true`, chỉ lắng nghe `127.0.0.1`):

```powershell
.\.venv\Scripts\python.exe -m scripts.run_web_dev --config config/robot_config.yaml
```

- Web UI (Vite): `http://127.0.0.1:5173`
- Backend API / Docs: `http://127.0.0.1:8000/docs`

### Chế độ Production tĩnh (Single-origin FastAPI phục vụ `web_frontend/dist`)

Sau khi đã có thư mục build `web_frontend/dist` (tạo sẵn bởi `setup_dev.ps1`):

```powershell
.\.venv\Scripts\python.exe -m scripts.run_web_server --config config/robot_config.yaml
```

- Mở trực tiếp: `http://127.0.0.1:8000`

> **Lưu ý an toàn:** Không bind backend ra `0.0.0.0` hoặc mạng LAN công ty khi chưa triển khai Authentication/RBAC (Phase 2.6).

---

## 7. Chính sách chuyển máy sạch (Clean Migration)

Khi chuyển sang máy công ty, **không** sao chép các tệp dữ liệu vận hành/cục bộ sau (tất cả đều đã nằm trong `.gitignore`):

- `config/robot_config.local.yaml`
- `config/saved_positions.local.yaml`
- `config/saved_actions.local.yaml`
- `config/ai_settings.local.yaml`
- `.runtime/`, `.venv/`, `web_frontend/node_modules/`, `web_frontend/dist/`

Máy công ty sẽ khởi đầu sạch sẽ với cấu hình mặc định an toàn (`driver: mock`, `read_only: true`, toàn bộ cờ điều khiển vật lý đều `false`). Teach Points, Teach Actions và cấu hình AI trên máy mới sẽ bắt đầu trống.

---

## 8. Cấu hình kết nối robot FR5 thật (thực hiện riêng)

> **Cảnh báo an toàn:** Việc cấu hình và kiểm chứng kết nối tới robot FR5 vật lý phải được thực hiện **tách biệt** sau khi môi trường Mock Mode đã chạy ổn định và có đủ quy trình an toàn xưởng (nút dừng khẩn cấp E-Stop vật lý trong tầm tay, vùng làm việc thông thoáng).

1. Tạo file cục bộ `config/robot_config.local.yaml` (không commit lên Git) với `driver: fairino`, địa chỉ IP controller (ví dụ `192.168.58.2`), và bắt đầu ở chế độ **chỉ đọc** `read_only: true`.
2. Kiểm tra kết nối telemetry ở chế độ `read_only: true` trước khi bật bất kỳ cờ `motion.physical_*_enabled` nào.
3. Chỉ bật các cờ điều khiển vật lý từng bước khi đã hoàn tất kiểm tra stationary verification và được người vận hành phê duyệt tại chỗ.

---

## 9. Quy trình cập nhật thư viện phụ thuộc

Không nâng cấp thư viện tùy tiện. Khi cần thêm hoặc cập nhật gói:

- **Python:**
  1. Cập nhật gói trực tiếp trong `requirements-runtime.txt` (nếu Web Backend / MCP / SDK cần) hoặc `requirements-dev.txt` (nếu chỉ phục vụ Desktop Qt / test).
  2. Cài thử trong `.venv` sạch, chạy `.\.venv\Scripts\python.exe -m pip check` và toàn bộ `unittest`.
  3. Cập nhật phiên bản khóa chính xác trong `requirements-runtime.lock.txt` và `requirements-dev.lock.txt`, đồng bộ `environment.json`.
- **Frontend (`web_frontend/`):**
  1. Cập nhật `web_frontend/package.json` và tái tạo `web_frontend/package-lock.json` có chủ đích.
  2. Chạy `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` để kiểm chứng trước khi commit.

---

## 10. Tương thích FAIRINO SDK

- Repository tích hợp sẵn FAIRINO Python SDK `V2.3.2` (tương thích controller `Robot V4.0.2`) tại `third_party/windows/fairino/Robot.py`.
- SDK yêu cầu gói `python-mbedtls` (đã khóa tại `python-mbedtls==2.10.1` trong `requirements-runtime.lock.txt`) và Python **3.11 64-bit**.
- Nếu nâng cấp firmware controller FR5 trong tương lai, cần đối chiếu phiên bản SDK tương thích từ FAIRINO và kiểm tra lại import offline trước khi kết nối robot.

---

## 11. Lưu ý Proxy, Firewall & Registry doanh nghiệp

Nếu máy công ty đứng sau tường lửa hoặc proxy nội bộ:

- **Biến môi trường Proxy (cấp phiên PowerShell hoặc theo hướng dẫn IT):**
  ```powershell
  $env:HTTP_PROXY = "http://<proxy-host>:<port>"
  $env:HTTPS_PROXY = "http://<proxy-host>:<port>"
  ```
- **Mirror PyPI / npm nội bộ:** Cấu hình `PIP_INDEX_URL` / `PIP_TRUSTED_HOST` hoặc `npm config set registry <company-registry>` theo chuẩn IT công ty. Không tự ý tắt xác thực chứng chỉ SSL nếu không được IT phê duyệt.

---

## 12. Xử lý sự cố thường gặp

| Triệu chứng | Nguyên nhân | Cách xử lý |
| --- | --- | --- |
| `Python 3.11.x (64-bit) was not found` | Chưa cài Python 3.11 64-bit hoặc chưa thêm vào PATH | Cài Python 3.11.9 64-bit, mở lại PowerShell rồi chạy lại `.\deployment\setup_dev.ps1`. |
| `Existing .venv uses Python 3.x` | `.venv` cũ tạo bằng phiên bản Python khác | Script cố tình không tự xóa `.venv`. Kiểm tra rồi xóa thủ công thư mục `.venv` và chạy lại `setup_dev.ps1`. |
| `ModuleNotFoundError: No module named 'mbedtls'` | Chưa cài bằng lockfile chuẩn | Chạy `.\.venv\Scripts\python.exe -m pip install -r requirements-dev.lock.txt`. |
| `npm ci` lỗi mạng / chứng chỉ | Proxy hoặc registry nội bộ công ty | Thiết lập `HTTPS_PROXY` hoặc npm registry theo IT công ty, sau đó chạy lại `setup_dev.ps1`. |
| `Port 127.0.0.1:8000 is already in use` | Phiên backend cũ chưa tắt | Đóng cửa sổ terminal đang chạy server cũ rồi khởi chạy lại. |

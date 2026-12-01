# FAIRINO FR5 Python + Qt + MCP — Phase 1

Bộ source code khởi đầu cho project điều khiển FR5 không dùng ROS 2. Code và UI dùng tiếng Anh, hướng dẫn tiếng Việt. Mặc định **Mock Mode**, không gửi lệnh tới robot. Fairino Mode chỉ đọc trạng thái. Chưa phải phần mềm điều khiển robot dùng trong sản xuất.

## 1. Kiến trúc

```mermaid
flowchart TD
  AI[AI Host / MCP Client] --> MCP[MCP Server - stdio]
  MCP --> BR[Local Bridge - loopback]
  QT[PySide6 Desktop UI] --> S[RobotService]
  BR --> S
  S --> I[RobotInterface]
  I --> M[MockDriver - default]
  I --> F[FairinoSDKDriver - read only]
  I -. future .-> R[ROS2Driver - placeholder]
  F --> SDK[FAIRINO Python SDK]
  SDK --> BOX[Controller Box]
  BOX --> FR5[FR5]
```

Qt sở hữu một RobotService và một driver. MCP chạy thành process riêng qua stdio, chỉ gọi bridge HTTP trên 127.0.0.1. Bridge không có endpoint xác nhận; người vận hành xác nhận trong Qt. Không tạo kết nối SDK thứ hai từ MCP. Chỉ dùng một ứng dụng/driver điều khiển robot tại một thời điểm.

- `interfaces/robot_interface.py`: hợp đồng chung, góc khớp theo độ, TCP theo mm/độ.
- `backend/robot_service.py`: điều phối, kiểm tra chế độ, một lệnh chờ, hết hạn và xác nhận.
- `backend/local_bridge.py`: giao tiếp nội bộ, token ngẫu nhiên mỗi lần mở app, không phải giải pháp bảo mật production.
- `drivers/mock_driver.py`: mô phỏng trạng thái tức thời, không có động học/va chạm.
- `drivers/fairino_sdk_driver.py`: SDK thật, chỉ đọc, không gọi MoveJ/RobotEnable/IO/StopMotion.
- `drivers/ros2_driver.py`: placeholder để triển khai ROS 2 Humble sau này.
- `frontend/main_window.py`: Qt console và xác nhận lệnh.
- `mcp_server/robot_tools.py`: công cụ MCP.
- `config/robot_config.yaml`: config mặc định; bản local ghi đè nếu tồn tại.
- `scripts/`: kiểm tra bridge, MCP, SDK; `tests/`: kiểm thử tự động.

## 2. Cài môi trường trên Windows 10/11

Cài Python 3.10 hoặc 3.11 64-bit theo phiên bản SDK tương thích (ví dụ thư viện `cp310-win_amd64.pyd` yêu cầu CPython 3.10 64-bit). Bản mock không yêu cầu SDK. Cài VS Code nếu muốn chỉnh code. Không cần ROS 2, Docker, AI API key ở giai đoạn này.

Giải nén zip vào thư mục riêng, mở PowerShell tại thư mục `fr5_python_starter` chứa `main.py`.

```powershell
py -0p
py -3.10 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe main.py
```

Nếu dùng Python 3.11 phù hợp SDK, đổi `-3.10` thành `-3.11` khi tạo venv. Các lệnh gọi trực tiếp Python trong venv nên không cần đổi execution policy. Trong VS Code chọn Python: Select Interpreter → `.venv\Scripts\python.exe`. Không dùng quyền admin nếu không cần.

Linux (mock hoặc SDK Linux phù hợp):

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m unittest discover -s tests -v
.venv/bin/python main.py
```

Nếu thiếu `venv`/thư viện đồ họa Qt trên Linux, cài gói hệ thống tương ứng theo bản phân phối. Với Ubuntu 22.04 thường dùng Python 3.10.

## 3. Test Mock Mode trước

Mở Qt bằng lệnh trên. Chọn Connect. J1–J6 bắt đầu bằng 0. Chọn Request Home → chờ Pending hiện lên → Approve selected request → Yes. Sau khi cập nhật, các góc mock là `0, -30, 60, 0, 45, 0`. Đây chỉ là số mô phỏng, **không phải Home an toàn cho FR5 thật**. TCP N/A vì mock chưa có forward kinematics. Test Request Open/Close và Reject. Cancel pending chỉ hủy yêu cầu chưa thực thi, không phải E-stop.

Trong PowerShell thứ hai, cũng ở thư mục project, giữ Qt mở và Connected:

```powershell
.\.venv\Scripts\python.exe -m scripts.check_bridge status
.\.venv\Scripts\python.exe -m scripts.check_mcp get_robot_status
.\.venv\Scripts\python.exe -m scripts.check_mcp move_home
```

Lệnh cuối phải trả `pending` trước khi robot giả lập thay đổi. Xác nhận trên Qt trong 60 giây. Kiểm tra lại `get_robot_status` thấy `last_request.state=executed`. Nếu hết hạn, gửi yêu cầu mới. Không cần chạy MCP server riêng cho script vì script tự mở process stdio. Nếu chạy `python -m mcp_server.robot_tools` trực tiếp, server chờ thông điệp MCP qua stdin, không phải lỗi.

## 4. Chuẩn bị Ethernet cho FR5 thật

1. Xác nhận địa chỉ IP hiện tại của Controller Box và phiên bản WebApp/firmware từ giao diện của hãng. Mặc định thường là `192.168.58.2`, nhưng không giả định thiết bị của bạn chưa đổi IP.
2. Cắm Ethernet vào cổng phù hợp theo tài liệu controller. Nếu IT quản lý NIC/firewall, yêu cầu IT cấp quyền và cấu hình mạng robot riêng, không tự vượt chính sách.
3. Ví dụ nếu controller là `192.168.58.2/24`, đặt Ethernet laptop `192.168.58.100`, subnet mask `255.255.255.0`. Gateway/DNS có thể để trống trên mạng robot trực tiếp riêng; kiểm tra không trùng IP. Nếu mạng công ty khác, dùng thông số IT cấp.
4. Windows Settings → Network & Internet → Ethernet → IP assignment → Edit → Manual → IPv4 (hoặc ncpa.cpl → Ethernet Properties → IPv4). Tên mục có thể thay đổi theo Windows.
5. Kiểm tra PowerShell:

```powershell
ipconfig
ping 192.168.58.2
```

Mở `http://192.168.58.2` (hoặc địa chỉ/giao thức WebApp thật). Ping bị chặn không nhất thiết là mất kết nối. WebApp truy cập được cũng không chứng minh SDK đã hoạt động; nếu cần, nhờ IT kiểm tra các cổng SDK theo đúng phiên bản tài liệu hãng, không mở rộng ra Internet.

## 5. Cài FAIRINO Python SDK đúng phiên bản

- Releases: https://github.com/FAIR-INNOVATION/fairino-python-sdk/releases
- Hướng dẫn cài chính thức: https://support.fairino.us/portal/en/kb/articles/how-to-install-and-start-working-with-pythonsdk
- API manual: https://manual.fairino.support/latest/SDKManual/python_intro.html (chọn phiên bản khớp controller).

Ví dụ tài liệu hãng ghép WebApp 3.9.4 với SDK 2.2.4; không mặc định đây là phiên bản của bạn. Tải release tương ứng, giải nén (ví dụ `C:/FAIRINO_SDK/windows/fairino`). Không lấy SDK từ package không rõ nguồn trên PyPI. Giữ nguyên cấu trúc SDK, không chép chỉ một file `.pyd`.

Nếu SDK có sẵn binary phù hợp Python/OS, thử import trước. Nếu cần build trên Windows, theo hướng dẫn hãng, cài Microsoft C++ Build Tools nếu trình biên dịch yêu cầu. Ví dụ từ thư mục project:

```powershell
$python = (Resolve-Path .\.venv\Scripts\python.exe).Path
$env:PYTHONPATH = 'C:\FAIRINO_SDK\windows'
& $python -c "from fairino import Robot; print(Robot.__file__)"
```

Nếu bản SDK yêu cầu build và có `setup.py`:

```powershell
& $python -m pip install cython setuptools
Push-Location C:\FAIRINO_SDK\windows\fairino
& $python setup.py build_ext --inplace
Pop-Location
& $python -c "from fairino import Robot; print(Robot.__file__)"
```

Đọc README của release để cài các dependency bổ sung/TLS nếu có. Các bản API mới có thể yêu cầu tham số TLS/certificate khác; adapter chuyển `rpc_kwargs` nguyên vẹn, chỉ cấu hình theo tài liệu hãng đúng phiên bản, không tự tắt xác thực hoặc mã hóa. Với Python 3.11 phải có binary phù hợp hoặc build được từ source. Không đổi firmware chỉ để chạy sample.

## 6. Chuyển sang Fairino read-only

Đóng Qt trước. Tạo bản config cá nhân:

```powershell
Copy-Item config\robot_config.yaml config\robot_config.local.yaml
```

Mở `config/robot_config.local.yaml`, giữ các mục còn lại, chỉnh:

```yaml
driver: fairino
fairino:
  ip: 192.168.58.2
  sdk_path: C:/FAIRINO_SDK/windows
  rpc_kwargs: {}
```

`sdk_path` là thư mục cha của package `fairino`, không phải thư mục `fairino` trực tiếp. IP chỉ là ví dụ. Nếu import SDK đã được thiết lập đúng, có thể dùng `sdk_path: null`. Nếu SDK cần tham số RPC bắt buộc, thêm đúng key/value theo manual.

Chạy diagnostic trước khi mở GUI để không tạo hai kết nối SDK:

```powershell
.\.venv\Scripts\python.exe -m scripts.check_sdk
```

Kết quả thành công có `connected: true`, `joints_deg` và `tcp_mm_deg` mỗi mảng 6 số. So sánh với WebApp tại trạng thái đứng yên. Nếu lỗi, giữ read-only, kiểm tra kết nối và phiên bản SDK. Sau khi diagnostic kết thúc, chạy `main.py`, nhấn Connect. Các nút motion không hoạt động với FR5 thật. MCP `get_robot_status` có thể đọc cùng backend. Muốn trở lại mock, đóng Qt rồi đổi `driver: mock` hoặc xóa local config.

## 7. Kết nối AI qua MCP

MCP Python SDK v1: https://github.com/modelcontextprotocol/python-sdk . Bản starter dùng `mcp>=1.12,<2` vì API FastMCP v1. Các lệnh test đã được cung cấp, không yêu cầu AI. Với AI host có hỗ trợ MCP stdio, dùng `config/mcp_client.example.json` làm ví dụ, sửa đường dẫn tuyệt đối tới project/venv. Schema cấu hình thay đổi theo host; không phải mọi ChatGPT client đều nhận local stdio trực tiếp. Không cần mở cổng router, không đưa token bridge hoặc Controller ra Internet.

Tools: `get_robot_status`, `move_home`, `open_gripper`, `close_gripper`. AI chỉ đề nghị lệnh, không có tool approve, không nhập tọa độ tùy ý. Trong mock, Qt phải xác nhận. Trong fairino, mọi lệnh chuyển động bị từ chối. Không gửi lại tự động khi timeout. Kiểm tra trạng thái lệnh trước khi thử lại.

## 8. Lộ trình tiếp theo trước khi cho phép chuyển động thật

- Xác minh firmware/SDK, model FR5 và phiên bản, trạng thái safety, tool/TCP, payload, mode, E-stop vật lý, vùng làm việc, cấu hình tốc độ và giới hạn. Thực hiện đánh giá rủi ro và kiểm thử an toàn theo hướng dẫn hãng với người có chuyên môn. Không dùng việc chạm robot để test an toàn.
- Teach Home và kiểm chứng toàn bộ đường chuyển động từ các trạng thái cho phép. Không lấy mock joints hoặc mặc định `[0]*6` làm Home thật. Xác minh semantics `MoveJ`, trạng thái chạy, fault, SDK timeout/stop và hủy lệnh. Không tự enable/reset/auto retry sau lỗi.
- Thiết kế driver thật có kiểm tra tình trạng và feedback mới, giới hạn tốc độ/quỹ đạo, interlock, command arbitration và stop thích hợp. Nút phần mềm không thay E-stop vật lý. `RobotService` v1 chưa có các bảo đảm thời gian thực/safety-rated này.
- Gripper: xác nhận model, wiring, giao thức và API đúng trước khi viết lệnh I/O. Không suy ra từ màu LED.
- Kiểm thử chuyển động thật dưới giám sát người vận hành, sau đó mới đánh giá việc cho AI tạo yêu cầu chuyển động thật. Khi chuyển ROS 2, triển khai ROS2Driver bằng rclpy/MoveIt 2, giữ hợp đồng units/semantics; đổi driver không tự động bảo đảm an toàn.

## 9. Kết quả kiểm thử và giới hạn

Trong môi trường tạo file đã chạy `python -m unittest discover -s tests -v`: 6 tests pass (mock approval, từ chối/lệnh trùng, hết hạn, disconnect, SDK giả lập, bridge HTTP). Compile toàn bộ Python thành công. Chưa chạy Qt và MCP protocol thật vì môi trường tạo file chưa có PySide6/MCP; chưa thử SDK hãng hoặc robot thật. `scripts.check_mcp` là test để chạy tại máy bạn sau khi cài dependencies. Dependency ranges chưa phải lockfile đã kiểm chứng trên Windows. Sau khi chạy thành công có thể lưu `python -m pip freeze > requirements.lock.txt` theo môi trường của bạn.

## 10. Phase 2.3 — Enhanced FR5 Kinematic Digital Twin

Phase 2.3 upgrades the Industrial Light HMI and 3D URDF/STL visualization while preserving all Phase 1 / 2.1 / 2.2 read-only safety gates and the `RobotService -> RobotInterface` architecture.

### Cài đặt bổ sung cho 3D (Windows Git Bash)

```bash
source .venv/Scripts/activate
python -m pip install -r requirements.txt
python -m pip install -r requirements-3d.txt
```

### Lệnh chạy Mock Mode & Kiểm thử (Windows Git Bash)

Luôn chỉ định `--config config/robot_config.yaml` khi chạy thử nghiệm Mock để bỏ qua `config/robot_config.local.yaml`:

```bash
source .venv/Scripts/activate
python -m unittest discover -s tests -v
python -m compileall -q backend drivers frontend interfaces mcp_server scripts tests
python main.py --config config/robot_config.yaml
```

Trong terminal Git Bash thứ hai (khi app Mock đang mở và đã bấm **Connect**):

```bash
source .venv/Scripts/activate
python -m scripts.check_mcp get_robot_status
python -m scripts.check_mcp move_home
```

### Tính năng Phase 2.3

- **Viewport & Camera**: Nền xám sáng `#e7edf3`, shader studio 3-nguồn sáng tránh mặt tối đen, chi tiết bạc/trắng kết hợp điểm nhấn xanh, lưới 2 tầng (`0.1 m` / `0.5 m`), các nút **Fit**, **Reset**, **Iso**, **Front**, **Side**, **Top**, **− / +**. Camera không bị reset khi nhận mẫu telemetry mới.
- **Telemetry & Rendering tách biệt**: Polling mặc định `10 Hz` (cấu hình `1–20 Hz` trong `app.telemetry_hz`), status chậm `1 Hz` (`app.slow_status_hz`), `FairinoSDKDriver.get_status(fast=True)` ưu tiên bộ đệm CNDE (`GetRobotRealTimeState()` / `RobotStatePkg`) để tránh tăng lưu lượng XML-RPC, tự động hạ về `1 Hz` nếu lỗi hoặc đọc chậm kéo dài, và bỏ qua/gộp poll khi worker bận (`skipped_polls`).
- **Visual-only Interpolation**: Vòng render ~30–60 FPS (`app.render_hz`) nội suy có chặn (`JointInterpolator`) giữa 2 mẫu hợp lệ gần nhất theo thời gian đơn điệu của host (không ngoại suy, reset khi stale/disconnect/bước nhảy lớn). Số liệu hiển thị và **Teach Point** luôn dùng mẫu thô thực tế.
- **Hệ tọa độ & So sánh FK offline**: Hiển thị trục **Base XYZ** và **URDF Flange XYZ** (màu X đỏ, Y xanh lá, Z xanh dương, bật/tắt độc lập). **SDK TCP** chỉ hiển thị marker vị trí (mm→m); bỏ qua vẽ hướng cho tới khi xác minh quy ước Euler trên robot thật. Tab **Teach Point** có nút **Compare selected snapshot: FK vs SDK (offline)** để kiểm tra sai số tịnh tiến/góc khi robot đứng yên.
- **P1 Trail & End Effector**: Quỹ đạo giới hạn tối đa `300` đoạn (`TrailBuffer`), tự ngắt nét khi mất kết nối, stale hoặc đổi tool/workobject. Tùy chọn gripper 3D được giữ ở trạng thái **disabled** vì chưa có asset STL và mounting transform đã xác minh cho FR5 trong `assets/fairino_description`.

---

## 11. Phase 2.4 — Headless FastAPI Web Backend

Phase 2.4 tách lớp thu thập telemetry và bộ nhớ đệm trạng thái ra khỏi PySide6 (`backend/telemetry_service.py` + `backend/state_cache.py`) và cung cấp Web Backend dùng FastAPI (`web_api/`), chạy song song hoặc độc lập với Qt Desktop mà vẫn dùng chung một `RobotService` và `RobotInterface`.

### Cài đặt Web dependencies (Windows PowerShell)

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-web.txt
```

### Chạy Web Backend trên Windows PowerShell (Mock Mode)

```powershell
.\.venv\Scripts\python.exe -m scripts.run_web_server --config config\robot_config.yaml
```

Hoặc dùng Uvicorn trực tiếp (luôn dùng **1 worker duy nhất**):

```powershell
$env:FR5_WEB_CONFIG = "config/robot_config.yaml"
.\.venv\Scripts\python.exe -m uvicorn web_api.main:app --host 127.0.0.1 --port 8000
```

### Kiểm thử REST API, Swagger UI, WebSocket và MCP

- **Swagger UI:** `http://127.0.0.1:8000/docs` | **ReDoc:** `http://127.0.0.1:8000/redoc`
- Trong PowerShell thứ hai:

```powershell
.\.venv\Scripts\python.exe -m scripts.check_web_api
.\.venv\Scripts\python.exe -m scripts.check_websocket --count 5
.\.venv\Scripts\python.exe -m scripts.check_mcp get_robot_status
```

> **Giới hạn vận hành quan trọng:** Không chạy đồng thời Desktop Qt (`python main.py`) và Web Backend (`python -m scripts.run_web_server`) cùng kết nối tới robot FR5 thật (`192.168.58.2`), vì cả hai tiến trình đều mở kết nối SDK riêng. Web Backend mặc định chỉ bind `127.0.0.1` và giữ `FAIRINO — READ ONLY`. Chi tiết API xem tại `API_DOCUMENTATION.md`.

---

## 12. Phase 2.5 — Web Frontend & Live 3D Digital Twin

Phase 2.5 bổ sung giao diện Web (`web_frontend/`) dùng React + TypeScript + Tailwind CSS + Three.js (`@react-three/fiber` / `STLLoader`) kết nối trực tiếp với FastAPI Web Backend (`/api/v1/*`, `/ws/v1/telemetry`, `/assets/fairino_description/*`).

### Cài đặt & Chạy trên Windows PowerShell (Mock Mode mặc định)

```powershell
cd web_frontend
npm ci
cd ..
.\.venv\Scripts\python.exe -m scripts.run_web_dev --config config\robot_config.yaml
```

Mở `http://127.0.0.1:5173/` trên trình duyệt (hoặc build tĩnh `npm run build` để truy cập trực tiếp tại `http://127.0.0.1:8000/` qua `scripts.run_web_server`). Xem [hướng dẫn Web HMI](WEB_FRONTEND_GUIDE.md) và [tiến độ theo phase](PROJECT_STATUS.md#tiến-độ-theo-phase).

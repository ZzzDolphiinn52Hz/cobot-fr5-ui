# TeleKin — Branding & Design System

> **Concept:** Kinetic Spectrum  
> **Design language:** Kinetic Precision  
> **Version:** 1.0 — Proposed  
> **Scope:** TeleKin Cobot Control Center / Robotics Platform

Tài liệu này là quy chuẩn nhận diện thương hiệu và định hướng UI cho TeleKin, được tổng hợp từ concept Dashboard Kinetic Spectrum đã đề xuất. Các mã màu, font và design token dưới đây là thông số thiết kế mục tiêu, không phải kết quả trích xuất chính xác từ ảnh concept AI. Chưa có xác nhận kiểm thử độ tương phản, đăng ký nhãn hiệu hoặc triển khai vào source code.

## 1. Brand Identity

| Thành phần | Quy chuẩn đề xuất |
| --- | --- |
| Brand name | **TeleKin** |
| Product descriptor | Cobot Control Center |
| Định vị dài hạn | Robotics Platform |
| Brand concept | Kinetic Spectrum |
| Design language | Kinetic Precision |
| Primary tagline | Motion beyond simulation. |
| Supporting tagline | From digital intelligence to physical action. |
| Core philosophy | Sim-to-Real |
| Brand personality | Precise, intelligent, modern, reliable, minimal |

### 1.1. Ý nghĩa thương hiệu

- **Tele:** Kết nối và điều khiển từ xa.
- **Kin:** Kinematics, động học và chuyển động.
- **Kinetic Spectrum:** Hành trình từ không gian số, qua trí tuệ và điều khiển, đến chuyển động vật lý.

TeleKin hiện phục vụ điều khiển và giám sát FAIRINO FR5, với định hướng mở rộng sang ROS 2, AI/MCP, Digital Twin và nhiều loại robot. Nhận diện thương hiệu không nên phụ thuộc vào hình dáng riêng của một robot hay một hãng phần cứng.

### 1.2. Nguyên tắc thiết kế

- Industrial Intelligence kết hợp Precision Minimalism.
- Ưu tiên độ rõ ràng, chính xác, khả năng đọc và tính nhất quán hơn trang trí.
- Digital Twin là trung tâm của trải nghiệm điều khiển.
- Phân biệt dữ liệu đo được, trạng thái mô phỏng, trạng thái phần cứng và lệnh đang chờ phê duyệt.
- Không sử dụng màu thương hiệu thay cho tín hiệu vận hành hoặc cảnh báo an toàn.

## 2. Color Palette

### 2.1. Primary — Brand colors

| Color | HEX | RGB | Role |
| --- | --- | --- | --- |
| Kinetic Navy | `#101E2D` | 16, 30, 45 | Virtual; sidebar, logo, text chính |
| Electric Blue | `#3284FF` | 50, 132, 255 | Intelligence; simulation, dữ liệu số, AI accent |
| Signal Teal | `#00C9B7` | 0, 201, 183 | Real; điểm nhấn thương hiệu, motif, tương tác |

### 2.2. Secondary colors

| Color | HEX | Role |
| --- | --- | --- |
| Deep Ocean | `#0B1523` | Nền Digital Twin viewport |
| Steel Blue | `#24516B` | Grid 3D, chi tiết kỹ thuật, accent trên nền tối |
| Graphite | `#506174` | Chữ phụ, mô tả |
| Titanium | `#A5BACB` | Chữ và icon phụ trên nền navy |

### 2.3. Neutral colors

| Color | HEX | Role |
| --- | --- | --- |
| Pure White | `#FFFFFF` | Card, panel, surface chính |
| Titanium White | `#F5F7FA` | Background Light Mode |
| Cloud Gray | `#E8EDF3` | Surface phụ, input, tab track |
| Border Gray | `#D5DEE8` | Border và divider |

### 2.4. Interactive colors

| Token | HEX | Role |
| --- | --- | --- |
| Primary | `#007F79` | Button chính trên nền sáng |
| Primary Hover | `#006B65` | Hover của button chính |
| Primary Soft | `#E6F8F6` | Selected tab, nền tương tác nhẹ |

Signal Teal là màu nhận diện, không bắt buộc là màu nền của mọi button. Dùng teal tối hơn cho chữ và button trên nền trắng; xác minh độ tương phản theo WCAG trước khi chốt.

### 2.5. Semantic — Operational status

| State | HEX | Intended meaning |
| --- | --- | --- |
| Success | `#16A34A` | Connected, online, thao tác thành công |
| Warning | `#F59E0B` | Stale telemetry, gần giới hạn, cần chú ý |
| Danger | `#DC2626` | Fault, lỗi, cảnh báo nghiêm trọng |
| Offline | `#94A3B8` | Offline, unavailable, dữ liệu không hợp lệ |

Các mã trên là màu ngữ nghĩa cơ sở; màu chữ, nền badge và border có thể cần biến thể đậm/nhạt để đạt tương phản. Không suy diễn trạng thái an toàn từ màu xanh hoặc trạng thái Connected. Giữ label và icon đi kèm, không truyền tải thông tin chỉ bằng màu.

## 3. Signature Gradient — Kinetic Spectrum

Dải màu nhận diện đặc trưng của TeleKin:

| Stop | Position | HEX | Symbolism |
| --- | ---: | --- | --- |
| Virtual | 0% | `#101E2D` | Digital world / simulation |
| Intelligence | 45% | `#3284FF` | Intelligence / computation / control |
| Real | 100% | `#00C9B7` | Physical motion |

```css
--brand-gradient: linear-gradient(
  90deg,
  #101E2D 0%,
  #3284FF 45%,
  #00C9B7 100%
);
```

**Application rules**

- Dải màu chạy ngang toàn bộ chiều rộng ứng dụng, phía trên `AppShell`, bao gồm cả sidebar.
- Chiều cao đề xuất: 4px; có thể tăng nhẹ trong splash screen hoặc website branding.
- Không đảo chiều màu hoặc tùy ý thêm màu ngoài ba brand colors.
- Dùng có tiết chế ở active navigation, AI accent, splash screen và các chi tiết thương hiệu.
- Không áp gradient cho fault, emergency stop, safety status hoặc dữ liệu định lượng.
- Dải màu chỉ mang ý nghĩa thương hiệu, không biểu thị trạng thái thực tế hay tiến độ Sim-to-Real.

## 4. Logo & Wordmark

### 4.1. Logo direction

Định hướng đề xuất: **TK Monogram** — kết hợp chữ T và K bằng các nét hình học đơn giản, góc cạnh và dễ nhận diện.

- Tượng trưng cho TeleKin, kết nối và chuyển động.
- Hạn chế chi tiết robot, bánh răng, chip AI hoặc lục giác mang tính minh họa trực tiếp.
- Phải nhận diện được ở kích thước favicon 16 × 16 px; kiểm thử thực tế trước khi chốt.
- Nên có biến thể full-color, monochrome và inverse.

### 4.2. Wordmark

- Viết đúng: **TeleKin** (camel case, T và K viết hoa).
- Font định hướng: Space Grotesk, weight 700.
- Trên nền tối: `Tele` màu trắng, `Kin` màu Signal Teal.
- Trên nền sáng: `Tele` màu Kinetic Navy; `Kin` dùng teal phù hợp độ tương phản.
- Descriptor hiện tại: `COBOT CONTROL CENTER`.
- Descriptor định hướng mở rộng: `ROBOTICS`.

Logo TK hiện chỉ là hướng thiết kế đề xuất, chưa phải master SVG đã được duyệt. Không coi hình logo trong ảnh concept AI là asset chính thức.

## 5. Typography

### 5.1. Font families

| Font | Usage | Weight | Reference |
| --- | --- | --- | --- |
| **Space Grotesk** | Brand, wordmark, headline lớn | 600–700 | [Google Fonts](https://fonts.google.com/specimen/Space+Grotesk) |
| **Inter** | Navigation, button, heading UI, body, form | 400–700 | [Google Fonts](https://fonts.google.com/specimen/Inter) |
| **IBM Plex Mono** | Joint angles, TCP, tốc độ, telemetry, logs | 400–600 | [Google Fonts](https://fonts.google.com/specimen/IBM+Plex+Mono) |

### 5.2. Typography scale

| Role | Font | Size | Weight |
| --- | --- | ---: | ---: |
| Brand display | Space Grotesk | 32px | 700 |
| Sidebar wordmark | Space Grotesk | 20px (proposed) | 700 |
| Page title | Inter | 24px | 700 |
| Section title | Inter | 18px | 600 |
| Card title | Inter | 16px | 600 |
| Body | Inter | 14px | 400 |
| Button / Navigation | Inter | 13px | 600 |
| Label | Inter | 12px | 500 |
| Caption | Inter | 11px | 400 |
| Telemetry | IBM Plex Mono | 12–14px (proposed) | 500–600 |

### 5.3. Font usage rules

- Dùng Inter cho phần lớn UI; Space Grotesk dành cho dấu ấn thương hiệu, tránh lạm dụng.
- Dùng IBM Plex Mono cho số liệu kỹ thuật để tránh chữ số nhảy vị trí khi cập nhật.
- Dùng `font-variant-numeric: tabular-nums` cho telemetry và bảng số.
- Giữ đơn vị đo rõ ràng: `deg` / `°`, `mm`, `N`, `Nm`, `%`, `Hz`.
- Đảm bảo tiếng Việt hiển thị đầy đủ dấu; nếu font brand thiếu glyph, dùng fallback phù hợp.
- Định hướng triển khai: self-host font WOFF2 để ứng dụng hoạt động khi máy công nghiệp không có Internet. Kiểm tra glyph coverage và lưu kèm giấy phép font khi phân phối.

## 6. Dashboard Visual Language

### 6.1. Application shell

- Light Mode cho vùng làm việc, Kinetic Navy cho sidebar.
- Kinetic Spectrum 4px ở top bar.
- Header sáng, tiêu đề Dashboard nổi bật, giữ nhãn Connected và `MOCK — NO PHYSICAL MOTION` hoặc nhãn mode thực tế tương ứng.
- Sidebar giữ 6 mục hiện tại: Dashboard, Motion, Teach Points, Teach Action, AI / MCP, Settings; duy trì khả năng thu gọn.
- Active navigation có thể dùng gradient blue/teal tiết chế hoặc primary solid nếu cần tăng tương phản.
- Footer giữ Backend status, WebSocket status, sample rate và cảnh báo `Visualization is not safety-rated`.

### 6.2. Digital Twin

- Nền viewport Deep Ocean, grid Steel Blue có tương phản vừa phải.
- Model robot giữ hình học URDF/STL, tư thế và màu vật liệu thực tế; không chỉnh hình học robot để khớp ảnh concept.
- Giữ các control Fit, Reset, View và Fullscreen.
- Có thể thêm nhãn model, coordinate frame, mode nếu dữ liệu tương ứng thực sự có sẵn.
- Không thay đổi FK, camera logic, interpolation, nguồn telemetry hoặc semantics của ghost preview chỉ vì redesign.

### 6.3. Robot Status

- Card trắng, bố cục gọn, icon đơn giản.
- Robot State và Robot Mode là hai trường thông tin riêng biệt.
- Giữ cảnh báo fault, E-stop, collision và safety stop hiện có; không để chi tiết thương hiệu che khuất thông tin vận hành.

### 6.4. Live Telemetry

Giữ ba tab: `Joints`, `TCP Pose`, `Force`.

Đối với Joint Telemetry, thay thanh progress bằng thước đo góc (ruler) và marker vị trí hiện tại. Đây là phần thay đổi UI được đề xuất, không phải chức năng mới.

```ts
const position = (value - lower) / (upper - lower);
const markerPercent = Math.max(0, Math.min(100, position * 100));
```

Chỉ tính marker nếu giá trị hợp lệ và `upper > lower`. Giữ các điều kiện valid/stale và giới hạn lấy từ description hiện tại. Giá trị 0° không nhất thiết nằm ở chính giữa vì các joint có giới hạn bất đối xứng.

| Joint | Default lower | Default upper | Marker at 0° |
| --- | ---: | ---: | ---: |
| J1 | -175° | 175° | 50% |
| J2 | -265° | 85° | 75.71% |
| J3 | -162° | 162° | 50% |
| J4 | -265° | 85° | 75.71% |
| J5 | -175° | 175° | 50% |
| J6 | -175° | 175° | 50% |

Các giới hạn trên là fallback hiện có trong `JointTelemetry.tsx`, không phải giới hạn an toàn được chứng nhận. Giữ ưu tiên giới hạn từ robot description. Nếu mất kết nối, stale hoặc không có dữ liệu hợp lệ, hiển thị trạng thái unavailable thay vì giả lập 0°.

### 6.5. AI Copilot / Teach Action

- Có thể dùng accent gradient Electric Blue → Signal Teal cho biểu tượng AI.
- Giữ quick prompts, ô nhập lệnh, Open AI và Teach Action.
- Không làm người dùng hiểu nhầm rằng gửi prompt đồng nghĩa với thực thi chuyển động vật lý.
- Không thay đổi proposal, approval, interlocks hoặc quyền operator.

## 7. Component, Spacing & Iconography

| Token | Value | Usage |
| --- | --- | --- |
| `radius-sm` | 4px | Small elements |
| `radius-md` | 8px | Buttons, inputs, tabs |
| `radius-lg` | 12px | Panels, cards, viewport |
| `space-1` | 4px | Micro spacing |
| `space-2` | 8px | Icon/label gap |
| `space-3` | 12px | Component gap |
| `space-4` | 16px | Card padding |
| `space-5` | 20px | Workspace padding |
| `space-6` | 24px | Section spacing |

- Giữ hệ thống Lucide icons hiện tại, dùng cùng stroke weight và kích thước nhất quán.
- Hạn chế border lồng nhau, shadow nặng, glow và gradient trang trí quá mức.
- Dùng hover, focus-visible và disabled states có thể nhận biết rõ ràng.
- Button thực thi hoặc thay đổi trạng thái phần cứng phải phân biệt được với button mở panel thông tin.
- Animation chỉ hỗ trợ phản hồi tương tác, không gây hiểu lầm về chuyển động robot; hỗ trợ reduced motion.

## 8. CSS Design Tokens

Đây là bộ token mục tiêu để tích hợp vào stylesheet trung tâm của frontend React/TypeScript/Tailwind. Có thể map sang Tailwind theme; cần kiểm tra cấu hình phiên bản thực tế trong repository trước khi tích hợp.

```css
:root {
  /* TeleKin — Brand identity */
  --brand-navy: #101E2D;
  --brand-blue: #3284FF;
  --brand-teal: #00C9B7;
  --brand-gradient: linear-gradient(
    90deg,
    #101E2D 0%,
    #3284FF 45%,
    #00C9B7 100%
  );

  /* Secondary brand colors */
  --brand-deep-ocean: #0B1523;
  --brand-steel-blue: #24516B;
  --brand-graphite: #506174;
  --brand-titanium: #A5BACB;

  /* Interactive elements */
  --primary: #007F79;
  --primary-hover: #006B65;
  --primary-soft: #E6F8F6;

  /* Surfaces */
  --sidebar: #101E2D;
  --viewport: #0B1523;
  --viewport-grid: #24516B;
  --background: #F5F7FA;
  --surface: #FFFFFF;
  --surface-secondary: #E8EDF3;
  --border: #D5DEE8;

  /* Typography colors */
  --text-primary: #101E2D;
  --text-secondary: #506174;
  --text-muted: #64748B;
  --text-inverse: #FFFFFF;
  --text-inverse-muted: #A5BACB;

  /* Operational status */
  --success: #16A34A;
  --warning: #F59E0B;
  --danger: #DC2626;
  --offline: #94A3B8;

  /* Typography families */
  --font-brand: 'Space Grotesk', 'Inter', sans-serif;
  --font-ui: 'Inter', system-ui, sans-serif;
  --font-data: 'IBM Plex Mono', ui-monospace, monospace;

  /* Shape system */
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 12px;

  /* Spacing system */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;

  /* Brand strip */
  --signature-height: 4px;
}

.telekin-signature {
  height: var(--signature-height);
  width: 100%;
  flex-shrink: 0;
  background: var(--brand-gradient);
}

.telekin-wordmark {
  font-family: var(--font-brand);
  font-weight: 700;
}

.telekin-data {
  font-family: var(--font-data);
  font-variant-numeric: tabular-nums;
}
```

## 9. Repository Integration

Repository: [ZzzDolphiinn52Hz/cobot-fr5-ui](https://github.com/ZzzDolphiinn52Hz/cobot-fr5-ui)

Các file dưới đây đã được xác định trong quá trình đọc frontend khi xây dựng concept Dashboard. Tài liệu không xác nhận trạng thái commit mới nhất tại thời điểm triển khai.

| File | Proposed change |
| --- | --- |
| `web_frontend/src/components/layout/AppShell.tsx` | Global brand strip, background, workspace styling |
| `web_frontend/src/components/layout/Sidebar.tsx` | Navy sidebar, wordmark, navigation states |
| `web_frontend/src/components/layout/Header.tsx` | Typography, connection control styling; preserve mode/status semantics |
| `web_frontend/src/components/layout/StatusBar.tsx` | Status typography, spacing, consistent indicators |
| `web_frontend/src/pages/Dashboard.tsx` | Status, telemetry, AI Copilot card styling |
| `web_frontend/src/components/telemetry/JointTelemetry.tsx` | Joint ruler/marker, data typography; preserve valid/stale behavior |
| `web_frontend/src/digital_twin/RobotScene.tsx` | Dark viewport, grid and camera control styling |
| `web_frontend/src/components/brand/TeleKinLogo.tsx` | Proposed logo direction; inspect and review current asset before replacement |

### 9.1. Implementation order

1. Inspect existing CSS/Tailwind configuration, brand assets, package dependencies and tests.
2. Introduce centralized design tokens and font loading.
3. Apply Kinetic Spectrum, sidebar and header styling.
4. Restyle Dashboard, telemetry and viewport.
5. Review the logo separately and replace only after design approval.
6. Extend the shared design language to Motion, Teach Points, Teach Action, AI/MCP and Settings.
7. Run frontend typecheck, lint, tests, production build and visual regression checks using the repository's existing scripts.

### 9.2. Non-goals and safety boundaries

Branding changes are presentation-layer changes. Do not change REST/WebSocket contracts, RobotService, MotionManager, drivers, command execution, AI/MCP approval, TTL, safety interlocks or hardware behavior as part of this work.

Preserve distinctions between Mock, FAIRINO Read Only and FAIRINO Live; preserve backend/offline/stale indicators, fault alerts, controller feedback, disabled states and safety disclaimers. The visualization is not safety-rated and must not be presented as a certified safety system.

## 10. Acceptance Checklist

- [ ] Kinetic Spectrum uses the exact three colors and stop positions in Section 3.
- [ ] Brand colors and semantic status colors remain distinct.
- [ ] Inter, Space Grotesk and IBM Plex Mono are loaded correctly, including required Vietnamese glyphs or fallback.
- [ ] Dashboard retains all existing functionality and navigation.
- [ ] Joint markers map correctly to asymmetric limits and handle invalid/stale data.
- [ ] Digital Twin remains driven by the existing telemetry and rendering logic.
- [ ] Connection states, physical-motion modes and fault alerts remain visible and unambiguous.
- [ ] Text contrast, keyboard focus, disabled states and relevant non-text contrast are checked against WCAG 2.2 AA criteria.
- [ ] Layout is reviewed at supported desktop viewport sizes and with collapsed sidebar.
- [ ] Font assets are available offline if self-hosting is adopted.
- [ ] Existing tests, typecheck, lint and production build pass.
- [ ] No changes to backend motion, approval or hardware safety behavior.
- [ ] Logo master asset and branding are reviewed before official adoption.

---

**TeleKin** — Motion beyond simulation.

*Kinetic Navy · Electric Blue · Signal Teal*  
*Space Grotesk · Inter · IBM Plex Mono*

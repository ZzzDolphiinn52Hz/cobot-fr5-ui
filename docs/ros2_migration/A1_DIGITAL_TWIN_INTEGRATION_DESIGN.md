# A1.9 — Motion Planning & Digital Twin Integration

Baseline [AppShell](../../web_frontend/src/components/layout/AppShell.tsx) giữ scene giữa các trang, [RobotModel](../../web_frontend/src/digital_twin/RobotModel.tsx) tải STL và áp transforms theo joints. `JointInterpolator` làm mượt visual. `ghostJointsDeg` hiện biểu diễn target hoặc preview nội suy phía UI. Reference FK/URDF, trail và ghost hiện tại có thể tái sử dụng sau khi xác minh mapping.

```mermaid
flowchart LR
  A["FR5 actual feedback"] --> B["ros2_control / Joint State Broadcaster"]
  B --> C["Jetson Gateway"]
  C --> D["ROS2Driver normalize"]
  D --> E["RobotStateCache"]
  E --> F["FastAPI WS"]
  F --> G["Zustand actual"]
  G --> H["Three.js"]
  P["MoveIt plan immutable revision"] --> I["Bounded preview DTO"]
  I --> J["Zustand planned"]
  J --> H
```

| State | Nguồn và cách hiện |
| --- | --- |
| Actual | Joint state feedback mỗi sample, mapped name/sign/offset. Stale/unknown hiện rõ và dừng tiến visual; không dùng target hay plan thế chỗ. |
| Target | Intent người dùng, start/goal hiển thị nhãn và frame riêng. |
| Planned | Gateway trả plan ID/revision, duration, validity, scene revision, status/failure reason, preview ghost đường đi. |
| Simulated | State từ fake hardware hoặc playback local có nhãn riêng. Playback không chứng minh an toàn. |

A10 giữ actual store và WS hiện tại qua normalized DTO. A11 thêm preview object riêng gồm joint_names, positions_rad, time_from_start_ns và optional velocities, goal/start, sampling metadata. Adapter validate tên unique, mapping fingerprint, timestamp tăng nghiêm ngặt (mốc 0 cho start nếu có), array shape/finite và bounds số điểm; đổi rad→deg đúng chỗ. Nội suy theo duration chỉ để vẽ, không gửi lại vào controller. Scene objects với frame/transform stamp, execution progress và observed timestamp là kênh riêng. Disable approve nếu hết TTL hoặc scene/model/start-state thay đổi; Gateway tái kiểm khi submit. So sánh ROS TF/FK với visual URDF bằng golden poses R1/R2. [MoveIt Planning Scene Monitor](https://moveit.picknik.ai/humble/doc/examples/planning_scene_monitor/planning_scene_monitor_tutorial.html)

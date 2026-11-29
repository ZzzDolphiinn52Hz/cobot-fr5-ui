# Motion Control Architecture — Phase 3.1 Foundation

**Status:** Mock Simulation & Architectural Interlocks Active; Physical FR5 Motion Strictly Locked (`FAIRINO — READ ONLY`)

---

## 1. Layered Motion Architecture

```
React Web UI (MotionControl.tsx)  ──REST /api/v1/motion/*──▶  FastAPI Motion Router
MCP Client (stdio)                 ──LocalBridge────────────▶  RobotService (RLock)
                                                                 ├── MotionManager (Models + Interlocks + FSM)
                                                                 └── RobotInterface (RAL)
                                                                       ├── MockDriver (time-based simulation)
                                                                       ├── FairinoSDKDriver (READ-ONLY locked)
                                                                       └── ROS2Driver (placeholder)
```

### Design Principles
- **No direct SDK calls from Browser or MCP**: Frontend and MCP communicate exclusively through REST/LocalBridge to backend coordinators.
- **No direct target-to-Digital-Twin bypass**: Editing joint targets in `MotionControl.tsx` only creates a motion request; the 3D Digital Twin renders strictly from live WebSocket `joints_deg` telemetry emitted by the active driver.
- **Single Active Command**: `MotionManager` permits at most one pending request OR one executing command at a time per robot (no unbounded motion queue).

---

## 2. Motion Command State Machine

```mermaid
stateDiagram-v2
    [*] --> pending : request_command() [Interlocks pass]
    pending --> rejected : reject()
    pending --> expired : TTL elapsed
    pending --> cancelled : cancel() / disconnect
    pending --> approved : approve() [Mock-only + fresh telemetry]
    approved --> executing : driver accepted command (SDK/Mock rc == 0)
    approved --> failed : driver rejected / nonzero rc / exception
    executing --> completed : fresh telemetry confirms stopped + done + target/zero error
    executing --> failed : controller error code != 0
    executing --> stop_requested : request_stop()
    stop_requested --> stopped : fresh telemetry confirms motion_complete & stopped
    stop_requested --> execution_unknown : timeout / disconnect / stale telemetry
    executing --> execution_unknown : timeout / disconnect / stale telemetry
```

### State & Outcome Distinctions
- **Command Accepted (`approved -> executing`)**: Backend validated interlocks and dispatched the mock driver call cleanly.
- **SDK Call Returned**: Handled as initiation feedback only — never equates to `completed`.
- **Robot Moving (`executing`)**: Telemetry shows motion in progress (`motion_complete=False`, `robot_state='running'`).
- **Completed (`completed`)**: Fresh connected telemetry verifies `robot_state == 'stopped'`, `motion_complete is True`, and zero fault flags.
- **Communication Lost / Timeout (`execution_unknown`)**: Disconnect or stale telemetry mid-motion immediately transitions active execution to `execution_unknown` (`actual_completion_state='unknown'`). Commands are **never auto-retried** and **never resume automatically on reconnect**.

---

## 3. Software Interlocks vs Safety-Rated Systems

Every request and approval runs a 14-point backend check inside `MotionManager.evaluate_interlocks()`:
1. Driver identity (`driver == 'mock'` required in Phase 3.1; `fairino` unconditionally blocked).
2. Connection state (`connected == True`).
3. Motion capability (`capabilities.physical_motion_enabled` or `mock_execution_allowed`).
4. Host telemetry freshness (`stale == False` and host sample age within `stale_after_sec`).
5. Controller packet freshness warning (surfaces `unknown` honestly for real controller; real physical motion cannot rely solely on CNDE cache).
6. Robot operating mode (blocks unexpected automatic/drag states).
7. Robot fault / error state (`main_error_code == 0`, `sub_error_code == 0`, `emergency_stop != True`, `collision_detected != True`, `safety_stop0 != True`, `safety_stop1 != True`).
8. Servo enable state (`enabled` check where driver exposes servo feedback).
9. Local authorization / operator approval (`never auto-approved`, localhost-only).
10. Request expiration (`monotonic < expires_at`).
11. Strict numeric validation (no `NaN`/`Infinity`, exact 6 joints, finite speed `0 < speed <= 100`).
12. Software target envelope check (URDF limits used **only** as host sanity guard, never treated as verified controller safety limits).
13. Tool & Workobject context check.
14. Single active command & duplicate-target guard.

> **Safety Boundary:** Software interlocks and Web Stop buttons are strictly application-level logic and are **NOT a safety-rated system** or substitute for physical Emergency Stop hardware.

---

## 4. Motion Stop Architecture & Phase 3.1 Blockers

Inspection of `third_party/windows/fairino/Robot.py` (`SDK:V2.3.2`) exposed **four critical blockers** that prevent safely unlocking physical FR5 motion in Phase 3.1:

1. **`RobotService.RLock` + Single Worker Thread Deadlock Risk**:
   - Currently `HeadlessTelemetryService` serializes all SDK operations on a `ThreadPoolExecutor(max_workers=1)` holding `RobotService.lock` (`RLock`).
   - `MoveJ(..., blendT=-1.0)` and `MoveL(..., blendR=-1.0)` are **blocking XML-RPC calls** that do not return until motion finishes. Calling `StopMotion()` (XML-RPC) via the same worker/lock would sit queued **behind the active `MoveJ`** until the robot finishes moving!
2. **Thread-Unsafe XML-RPC Proxy & Unbounded Retry Loops**:
   - `self.robot = xmlrpc.client.ServerProxy(...)` is not thread-safe for concurrent RPC calls and resets socket timeout to `None`.
   - `MoveJ`, `MoveL`, `StartJOG`, `StopMotion`, `RobotEnable`, `Mode`, `SetSpeed`, `ResetAllError` all wrap calls in `while flag: except socket.error: flag = True`, which can hang indefinitely on cable/socket loss.
3. **Out-of-Band `StopMove()` (TCP Port 8080) Unverified**:
   - `Robot.py:14981` implements `StopMove()` over a separate TCP port `8080` socket (`/f/bIII0III102III4IIIStopIII/b/f`), independent of XML-RPC `20003`. Its exact preemption behavior against blocking `MoveJ`, non-blocking `MoveJ(blendT>=0)`, and `StartJOG`/`ImmStopJOG` has **not** yet been verified on physical controller `192.168.58.2`.
4. **Cancel Pending Request vs Stop Active Motion**:
   - **Cancel Pending (`POST /api/v1/motion/requests/{id}/cancel`)**: Revokes an unexecuted approval request before dispatch (`pending -> cancelled`). Does not talk to the controller.
   - **Stop Active Motion (`POST /api/v1/motion/stop`)**: Transitions an executing motion to `stop_requested -> stopped` (or `execution_unknown` on timeout/loss). In Phase 3.1 this executes strictly against `MockDriver`; for physical hardware it remains locked until non-blocking/out-of-band preemption is proven cleanly.

### Proposed Phase 3.2 Stop Design (To Be Verified Before Physical Unlock)
- Never dispatch blocking `blendT=-1.0` inside `HeadlessTelemetryService` worker lock; use non-blocking dispatch or dedicated out-of-band interrupt channel + bounded socket timeouts (`socket_timeout_sec`) + explicit poll loop watching `motion_done` / `robot_state` / `main_code` without infinite socket retries.

# FAIRINO Motion API Reference (Local SDK Inspection)

**Verified Source:** `third_party/windows/fairino/Robot.py` (`GetSDKVersion()` reports `["SDK:V2.3.2", "Robot:V4.0.2"]`)  
**Inspection Method:** Static source inspection only (zero physical motion or enable commands executed).

---

## 1. Transport & Concurrency Overview in `Robot.py`

The verified `RPC` class (`Robot.py:2423`) maintains **four distinct communication channels** to controller IP `192.168.58.2`:
1. **XML-RPC (`port 20003`)**: `self.robot = xmlrpc.client.ServerProxy(link)` (`Robot.py:2484, 2530`). Note that `socket.setdefaulttimeout(None)` is restored at line 2529 and Python's `xmlrpc.client.ServerProxy` is **not thread-safe** for concurrent calls on one instance.
2. **CNDE (`port 20005`)**: `FRCNDEClient` (`Robot.py:2502`) continuously updates `self.robot_state_pkg` (`RobotStatePkg` ctypes struct, replacing legacy port `20004`).
3. **Raw TCP (`port 8080`, optional mTLS)**: `send_message()` (`Robot.py:3108`) opens a dedicated short-lived TCP socket per call (used by `StopMove()` and `PauseMotion()`).
4. **UDP Stream (`port 20007`, optional DTLS)**: Used when `cmdType=1` is passed to `ServoMoveStart` / `ServoJ` / `ServoMoveEnd`.

### Cross-Cutting Vendor Wrapper Behaviors
- **`@xmlrpc_timeout` (`Robot.py:548`)**: Despite its name, this decorator does **not** enforce a socket timeout; it only returns `-4` if `RPC.is_connect == False`.
- **Unbounded `socket.error` Retry Loops**: Motion, mode, enable, speed, error-reset, and soft-limit wrappers (`Mode`, `RobotEnable`, `StartJOG`, `StopJOG`, `ImmStopJOG`, `MoveJ`, `MoveL`, `StopMotion`, `SetSpeed`, `ResetAllError`, `GetJointSoftLimitDeg`) wrap the RPC call in `while flag: try: ... except socket.error: flag = True`. If TCP/socket communication breaks mid-call, the SDK wrapper can loop without returning.
- **Reconnect Spin-Wait**: Almost every method begins with `while self.reconnect_flag: time.sleep(0.1)`.
- **`GetSafetyCode()` Pre-Check (`Robot.py:3171`)**: Motion wrappers (`StartJOG`, `MoveJ`, `MoveL`, `ServoMoveStart`, `ServoJ`) check cached `robot_state_pkg.safety_stop0_state` or `safety_stop1_state`; if `1`, they immediately return `99`.

---

## 2. Motion Execution APIs

### `MoveJ`
- **Signature (`Robot.py:3411`):** `MoveJ(self, joint_pos, tool, user, desc_pos=[0.0, 0.0, 0.0, 0.0, 0.0, 0.0], vel=20.0, acc=0.0, ovl=100.0, exaxis_pos=[0.0, 0.0, 0.0, 0.0], blendT=-1.0, offset_flag=0, offset_pos=[0.0, 0.0, 0.0, 0.0, 0.0, 0.0])`
- **Parameters & Units:** `joint_pos` (`[j1..j6]` in **deg**), `tool` (`int` `[0..14]`), `user` (`int` `[0..14]`), `desc_pos` (`[mm, deg]`; if all zeros, SDK auto-calls `self.robot.GetForwardKin(joint_pos)`), `vel` (velocity **% `[0..100]`**), `acc` (`[0..100]` documented as temporarily unexposed, default `0.0`), `ovl` (scaling **% `[0..100]`**), `exaxis_pos` (`4 floats`), `blendT` (**ms**, `-1.0` = blocking until motion arrives; `[0..500.0]` = non-blocking smooth blend), `offset_flag` (`0`/`1`/`2`), `offset_pos` (`[mm, deg]`).
- **Return Value:** `int` error code (`0` success; `99` if `GetSafetyCode() != 0`; `-4` if disconnected; controller code otherwise).
- **Blocking Behavior:** **Blocking** when `blendT == -1.0`; **non-blocking** when `0 <= blendT <= 500.0`.
- **Prerequisites:** Connected (`RPC.is_connect`), servo enabled (`RobotEnable(1)`), non-faulted controller, valid tool/wobj, safe physical envelope.
- **Unverified / Risks:** Exact duration of blocking RPC timeout under network loss due to `while flag: except socket.error` retry loop; behavior when `StopMotion` is sent concurrently over XML-RPC while `MoveJ(blendT=-1.0)` holds the single RPC proxy.

### `MoveL`
- **Signature (`Robot.py:3472`):** `MoveL(self, desc_pos, tool, user, joint_pos=[0.0, 0.0, 0.0, 0.0, 0.0, 0.0], vel=20.0, acc=0.0, ovl=100.0, blendR=-1.0, blendMode=0, exaxis_pos=[0.0, 0.0, 0.0, 0.0], search=0, offset_flag=0, offset_pos=[0.0, 0.0, 0.0, 0.0, 0.0, 0.0], oacc=100.0, config=-1, velAccParamMode=0, overSpeedStrategy=0, speedPercent=10)`
- **Parameters & Units:** `desc_pos` (`[x,y,z,rx,ry,rz]` in **mm, deg**), `tool`/`user` (`[0..14]`), `joint_pos` (`deg`; if all zeros, SDK calls `GetInverseKin(0, desc_pos, config)`), `vel` (`[0..100] %` or mm/s depending on `velAccParamMode`), `ovl` (`%` or `mm/s`), `blendR` (`-1.0` blocking, `[0..1000] mm` non-blocking blend radius), `oacc`, `config` (`-1` current or `0..7`), `overSpeedStrategy` (calls `JointOverSpeedProtectStart`/`End`).
- **Return Value:** `int` error code (`0` success, nonzero on IK failure, safety failure, or controller error).
- **Blocking Behavior:** **Blocking** when `blendR == -1.0`; **non-blocking** when `blendR >= 0`.
- **Unverified / Risks:** Notice Phase 2.3/2.5 marked `euler_convention_verified = false`; Cartesian `MoveL` targets MUST NOT be unlocked until SDK Euler RPY convention matches URDF/FK verification on physical hardware.

### `ServoMoveStart`, `ServoJ`, `ServoMoveEnd`
- **`ServoMoveStart(self, cmdType=0, filtertime=0, gain=[-1.0]*6)` (`Robot.py:3991`)**: Starts high-rate servo streaming (`cmdType`: `0`=XML-RPC, `1`=UDP; `filtertime`: **ms**). Returns `int` error code.
- **`ServoJ(self, joint_pos, axisPos, acc=0.0, vel=0.0, cmdT=0.008, filterT=0.0, gain=0.0, id=0, cmdType=0)` (`Robot.py:4100`)**: `joint_pos` (**deg**), `axisPos` (4 external axes **mm**), `cmdT` (**s**, recommended `0.001..0.016`, default `0.008`), `cmdType` (`0`=XML-RPC, `1`=UDP). Non-blocking per packet.
- **`ServoMoveEnd(self, cmdType=0)` (`Robot.py:4038`)**: Ends servo motion session (`cmdType` `0`/`1`). Returns `int` error code (`-1`/`-2` on UDP errors, `ERR_PARAM_VALUE=4` on invalid `cmdType`).
- **Unverified / Risks:** Requires hard real-time cadence validation (`8 ms` / `125 Hz`); unsuitable for Web browser direct control and out of scope for non-streaming UI commands.

### `StartJOG`, `StopJOG`, `ImmStopJOG`
- **`StartJOG(self, ref, nb, dir, max_dis, vel=20.0, acc=100.0)` (`Robot.py:3332`)**:
  - `ref`: `0`=Joint jog, `2`=Base frame, `4`=Tool frame, `8`=Workobject frame.
  - `nb`: `1..6` (J1–J6 or X/Y/Z/Rx/Ry/Rz).
  - `dir`: `0`=Negative, `1`=Positive.
  - `max_dis`: Single jog step max distance (**deg** for joint jog, **mm** or **deg** for Cartesian).
  - `vel`, `acc`: **% `[0..100]`**.
  - **Note:** Internally swaps argument order when calling `self.robot.StartJOG(ref, nb, dir, vel, acc, max_dis)`. Checks `GetSafetyCode()`. **Non-blocking** command trigger returning `int` error code.
- **`StopJOG(self, ref)` (`Robot.py:3360`)**: Decelerated jog stop. Parameter `ref`: `1`=Joint jog stop, `3`=Base, `5`=Tool, `9`=Workobject (distinct from `StartJOG` values `0,2,4,8`!).
- **`ImmStopJOG(self)` (`Robot.py:3381`)**: Immediate jog stop (no args, returns `int`).
- **Unverified / Risks:** Continuous/step jog over Web HTTP introduces variable network latency; safe deadman behavior requires heartbeat/lease protocol (not verified yet).

---

## 3. Mode, Enable, Speed, Stop & Fault Reset APIs

| API | Exact Signature (`Robot.py`) | Params & Units | Return | Blocking? | Notes / Unverified Risks |
| --- | --- | --- | --- | --- | --- |
| `Mode` | `Mode(self, state)` (`:3231`) | `state`: `0`=automatic, `1`=manual (`int`) | `int` code | Sync RPC | Unbounded `socket.error` loop |
| `RobotEnable` | `RobotEnable(self, state)` (`:3302`) | `state`: `0`=disable, `1`=enable (`int`) | `int` code | Sync RPC | Unbounded `socket.error` loop |
| `SetSpeed` | `SetSpeed(self, vel)` (`:5312`) | `vel`: global speed **`[0..100]` %** (`int`) | `int` code | Sync RPC | Unbounded `socket.error` loop |
| `StopMotion` | `StopMotion(self)` (`:4760`) | none | `int` code | Sync **XML-RPC** | Shares `self.robot` XML-RPC proxy; can be blocked by blocking `MoveJ`! |
| `StopMove` *(discovered)* | `StopMove(self)` (`:14981`) | none | `0` or `-1`/`ERR_OTHER` | Fresh **TCP 8080** socket | Uses `send_message("/f/bIII0III102III4IIIStopIII/b/f")`; hardware precedence over blocking RPC **unverified** |
| `ResetAllError` | `ResetAllError(self)` (`:5944`) | none | `int` code | Sync RPC | Clears resettable errors only; never auto-trigger |

---

## 4. State Feedback & Kinematics APIs

- **`GetRobotMotionDone(self)` (`Robot.py:6775`)**: No XML-RPC call! Reads cached CNDE field `(0, self.robot_state_pkg.motion_done)` where `1`=done, `0`=moving. *Risk:* reflects latest CNDE cache, which may lag or freeze if CNDE drops (`controller_freshness` is unverified).
- **`GetRobotRealTimeState(self)` (`Robot.py:14967`)**: Reads `(0, self.robot_state_pkg)` directly from CNDE memory without XML-RPC.
- **`GetActualJointPosDegree(self, flag=1)` (`Robot.py:6133`)**: `flag`: `0`=blocking, `1`=non-blocking. Returns `(error, [j1..j6])` in **deg** on `0`, `(error, None)` otherwise. Does NOT have retry loop.
- **`GetActualTCPPose(self, flag=1)` (`Robot.py:6324`)**: Returns `(error, [x,y,z,rx,ry,rz])` in **mm, deg** on `0`; **SDK quirk**: returns bare `error` `int` (not tuple) on failure!
- **`GetActualToolFlangePose(self, flag=1)` (`Robot.py:6391`)**: Reads cached `(0, [flange_cur_pos[0..5]])` in **mm, deg** from CNDE struct (note XML-RPC block is commented out in SDK `V2.3.2`).
- **`GetForwardKin(self, joint_pos)` (`Robot.py:6509`)**: `[j1..j6]` in **deg** -> `(0, [x,y,z,rx,ry,rz])` in **mm, deg** or `(error, None)`. Has `while flag` socket retry loop.
- **`GetInverseKin(self, type, desc_pos, config=-1)` (`Robot.py:6418`)**: `type` (`0`=abs base, `1`=rel base, `2`=rel tool), `desc_pos` (`[mm, deg]`), `config` (`-1` or `0..7`) -> `(0, [j1..j6])` or `(error, None)`.
- **`GetInverseKinHasSolution(self, type, desc_pos, joint_pos_ref)` (`Robot.py:6480`)**: Returns `(0, bool_or_str)` or `(error, None)` checking IK feasibility.
- **`GetRobotErrorCode(self)` (`Robot.py:6789`)**: Reads cached CNDE `(0, [self.robot_state_pkg.main_code, self.robot_state_pkg.sub_code])`.

---

## 5. Joint Limits, Tool, Workobject & Payload APIs

- **`GetJointSoftLimitDeg(self, flag=1)` (`Robot.py:6669`)**: Returns `(0, [j1min, j1max, ..., j6max])` in **deg** *(note SDK docstring at `:6664` mislabels unit as `[mm]`, verified joint limits are degrees)*. Wait: real hardware return values have **not** yet been queried in live Phase 3.1 tests.
- **`GetActualTCPNum(self, flag=1)` (`:6347`) / `GetActualWObjNum(self, flag=1)` (`:6369`)**: Read CNDE cached active `tool` and `user` IDs.
- **`GetTCPOffset(self, flag=1)` (`:6615`)**: RPC call returning active tool offset `[x,y,z,rx,ry,rz]` (**mm, deg**).
- **`SetToolCoord(self, id, t_coord, type, install, toolID, loadNum)` (`:5459`)**: Tool id `[1..15]`, offset `[mm, deg]`.
- **`SetWObjCoord(self, id, coord, refFrame)` (`:5669`)**: WObj id `[0..14]`, `[mm, deg]`.
- **`SetLoadWeight(self, loadNum, weight)` (`:5720`)**: Weight in **kg**.
- **`GetTargetPayload(self, flag=1)` (`:6561`) / `GetTargetPayloadCog(self, flag=1)` (`:6588`)**: Return payload mass (`kg` — unit verified in docstring line 6556 `kg`) and center of gravity `[x,y,z]` (**mm**).
- **`SetRobotInstallPos(self, method)` (`:5743`)**: `0`=upright, `1`=side, `2`=hanging. *(Note: `GetRobotInstallPosition`, `GetToolCoord`, `GetWObjCoord` do NOT exist by those exact names in this SDK `V2.3.2`.)*

---

## 6. Critical Distinction: SDK Acceptance vs Physical Completion

1. **Non-blocking calls (`StartJOG`, `MoveJ` with `blendT >= 0`, `MoveL` with `blendR >= 0`)**: Returning `error == 0` ONLY means the RPC packet was accepted/queued by the controller — the arm has **not** finished moving. Physical completion MUST be confirmed via independent state observation (`robot_state == stopped`, `motion_done == 1`, `mc_queue_len == 0`, zero error codes, target tolerance reached) AND verified fresh telemetry.
2. **Blocking calls (`MoveJ(blendT=-1.0)`, `MoveL(blendR=-1.0)`)**: Even when RPC returns `0` after arrival, communication drop triggers `Robot.py`'s internal `while flag: except socket.error` loop or socket disconnect. If timeout or disconnect occurs on host, **execution outcome MUST be classified as `Execution Unknown`** — never assumed `Completed` or `Failed`, and never automatically retried.

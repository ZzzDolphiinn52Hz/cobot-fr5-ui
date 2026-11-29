#Agent Task — FAIRINO FR5 Control Center (Phase 2.1)

**Role:** Senior Python / PySide6 robotics software engineer. Implement and test the changes in the existing `fr5_python_starter` workspace. Do not create a replacement project. This is a development assignment, not permission to operate physical hardware.

## 1. Context and baseline

The operator uses Windows, Git Bash, Python 3.11 in `.venv`, PySide6, FAIRINO Python SDK and MCP. Phase 1 has successfully read real FR5 joint angles and TCP pose both in Qt and through `python -m scripts.check_mcp get_robot_status`. Mock mode has successfully executed a locally approved MCP `move_home` request. Real mode is deliberately read-only.

Current local configuration (preserve it; do not commit or overwrite): `driver: fairino`, `fairino.ip: 192.168.58.2`, `fairino.sdk_path: third_party/windows`, `fairino.rpc_kwargs: {}`. The SDK source is at `third_party/windows/fairino/Robot.py`. `python-mbedtls==2.10.1` was installed successfully on the operator's environment. Do not modify vendor SDK files. No ROS 2 or AI provider integration is required in this phase.

Architecture to preserve:

```text
Qt UI                       AI host (future)
  |                              |
  |                         MCP server (stdio)
  |                              |
  |                         LocalBridge (localhost)
  +----------> RobotService <----+
                    |
              RobotInterface
               /         \\
        MockDriver    FairinoSDKDriver
                            |
                    FAIRINO Python SDK
                            |
                    Controller Box / FR5
```

## 2. Inspect and plan before editing

- Read `README.md`, `main.py`, `backend/config.py`, `backend/robot_service.py`, `backend/local_bridge.py`, `interfaces/robot_interface.py`, `drivers/*`, `frontend/main_window.py`, `mcp_server/robot_tools.py`, `scripts/*`, `tests/*`, and the SDK's actual `Robot.py` and version documentation. Local workspace is authoritative; reconcile any differences from this brief.
- Check git status and preserve user changes. Do not delete local configuration, SDK, virtual environment or existing code. If version control is absent, create a backup of edited source files outside the working tree or ask before destructive actions.
- Run existing unit tests offline using the project interpreter before changes. Do not start `main.py` with the current fairino local config as part of automated tests. Provide a short implementation plan, then implement without waiting for further approval for ordinary source edits.
- Record exact SDK method signatures and return semantics from local source. Do not guess API names, state enums or error-code meanings. Missing SDK information must be reported as a limitation.

## 3. Deliverables

### A. Qt UI upgrade (English labels)

Refactor `frontend/main_window.py` into a shell with `QTabWidget` and modular tabs, suggested files `dashboard_tab.py`, `motion_tab.py`, `teach_tab.py`, `gripper_tab.py`, `mcp_tab.py`, `styles.qss`. Keep connection controls and persistent mode banner visible across tabs. Use a clean industrial desktop layout, readable typography, resizing and scrolling as appropriate.

| Tab         | Required features in Phase 2.1                                                                                                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard   | Connection state, driver, IP where applicable, six joint values in degrees, TCP XYZ in mm and Rx/Ry/Rz in degrees, data age/stale state, available operating/error states, last error and refresh controls.    |
| Motion      | Existing mock Home request and approval flow remains usable. Real enable/disable, jog, MoveJ/MoveL, speed controls and software stop are disabled or clearly marked future work; no fake operational controls. |
| Teach Point | Capture current valid joint/TCP snapshot, enter name, save, list, inspect, and delete with confirmation. Distinguish mock from real points; show provenance and validation state. No real move-to-point.       |
| Gripper     | Preserve mock open/close requests; display known/unknown state. Real control is disabled.                                                                                                                      |
| AI / MCP    | Existing tools, pending request ID/source/state, local approve/reject/cancel, last request and recent bounded history if implemented. Never claim AI host connected based solely on local bridge availability. |

Global banner must show `MOCK — NO PHYSICAL MOTION` or `FAIRINO — READ ONLY`. Clearly distinguish cancel-pending from stopping physical motion. Do not add a fake emergency stop button. Maintain local operator approval dialog for mock commands; no remote approval endpoint.

### B. Read-only telemetry

Extend `RobotStatus` with backward-compatible optional fields for available read-only states (e.g. robot mode, enable state, motion completion, error codes, tool/workobject identifiers, collision/safety indicators if supported), freshness and diagnostic information. Unknown or unsupported data must stay null/unknown, never silently become zero or safe. Keep existing status fields and units unchanged.

Inspect local SDK implementation for safe read-only getters or documented state access; distinguish transport errors from controller errors. Only use verified read APIs. For SDK variants without a verified field, leave it unavailable and document it. Do not directly mutate vendor state. A successful RPC read is not proof of safety or freshness of the controller's cached packet; label host receipt time accurately and only report controller freshness if actually verifiable.

Use `RobotService` as the sole driver owner; no UI or MCP code imports vendor SDK. Preserve serialized access and prevent overlapping SDK polls. Keep synchronous SDK calls off the GUI thread (existing executor/timer or an equivalent worker design). Target approximately 1 Hz initially; avoid unbounded queues. Mark stale/unavailable data on timeout or read failure, disable affected actions and never silently reuse an old pose for teaching. Ensure disconnect/close cleans up resources and pending commands; if SDK blocks, report it and avoid unsafe parallel calls or forceful termination. Do not invent unsupported SDK timeout settings.

### C. Teach Point / persistence

Add `backend/position_manager.py` (and `robot_state.py` if useful). Store data in a local YAML or JSON file, e.g. `config/saved_positions.local.yaml`, excluded from Git. Use schema version, name, driver, controller identity/IP when known, joint angles, TCP pose (nullable), units, capture UTC timestamp, tool/workobject context when available, and `validation_state: unverified`. Validate finite six-value arrays, unique names, and input lengths. Handle malformed files without silent data loss; write atomically, confirm overwrite/delete. Mock positions must never populate real position lists as usable real targets. Capture through service using a fresh successful read; reject disconnected/stale/unavailable joint data. Teach means save a snapshot only; do not change robot mode, enable robot, move robot, or write controller points. No saved pose is considered safe merely because it was captured.

### D. Compatibility and safety boundaries

- Keep default checked-in config `driver: mock`; preserve local override and allow an explicit mock config for tests/demo even when local override is fairino (e.g. `python main.py --config config/robot_config.yaml`, implement and document if absent).
- Existing `RobotInterface` methods and MCP tool names (`get_robot_status`, `move_home`, `open_gripper`, `close_gripper`) remain compatible. Status schema additions must be JSON serializable. Preserve `scripts.check_mcp` and `scripts.check_sdk` usage.
- Preserve `RobotService` mock-only command gates at both request and approval. `FairinoSDKDriver` must remain read-only, including direct driver calls. No real MoveJ, MoveL, ServoJ, RobotEnable, jogging, gripper actuation, SetSpeed, StopMotion, fault reset, IO output, safety configuration, or automatic movement. No bypass via generic SDK RPC or arbitrary function names. Teach/delete remain local UI operations, not new AI control tools.
- Preserve loopback binding and token checks in LocalBridge. Do not expose network endpoints, credentials, bridge tokens or `.runtime` contents. No external AI calls or remote tunnel. Physical emergency stop and safety systems remain independent. Software diagnostics are not safety-rated.
- Do not invoke any command against the actual FR5 during agent execution. All automated testing uses mock/fake SDK. Physical read-only acceptance is performed manually by operator after reviewing changes.

## 4. Verification and acceptance criteria

Run in Git Bash from project root (adapt if necessary):

```bash
source .venv/Scripts/activate
python -m unittest discover -s tests -v
python -m compileall -q backend drivers frontend interfaces mcp_server scripts
python main.py --config config/robot_config.yaml
# In second terminal with venv active, with MOCK UI running:
python -m scripts.check_mcp get_robot_status
python -m scripts.check_mcp move_home
# Approve locally in Qt, then:
python -m scripts.check_mcp get_robot_status
```

Do not run GUI command against real config. If GUI cannot be exercised automatically, use offscreen Qt tests where available and provide manual checklist; do not claim it was visually tested. Preserve all six original backend tests (or equivalent coverage) and add tests for:

- Legacy MCP tool discovery/status and mock approval, rejection, duplicate, expiry, disconnect.
- Real driver mock/fake SDK telemetry, nonzero return codes, malformed/NaN data, optional unsupported fields and stale state; no hardware network.
- Real motion denied via direct driver, service request and approval, MCP/bridge; no physical action API calls on fake SDK.
- Teach capture validity, disconnected/stale rejection, mock/real separation, round-trip persistence, duplicate/delete handling, corrupt file handling.
- UI tab creation, controls disabled in real mode, mock approval works, polling does not overlap, stale status displayed, graceful shutdown (automated or documented manual checks).
- Local bridge remains authenticated and localhost-only; no approval endpoint; mock test does not use user's real config.

Manual operator acceptance (after code review): close mock app, confirm controller/SDK compatibility and isolated network, then launch `python main.py` with existing local fairino config. Connect read-only, compare displayed joints/TCP to WebApp without moving robot, inspect diagnostic fields, save a stationary pose as unverified, verify real controls disabled and MCP `get_robot_status` works. Do not send a real motion request as a physical test; denial is covered offline. Stop and report any unexpected behavior.

## 5. Final handoff

Update README with Windows/Git Bash setup, explicit mock launch, local config behavior, SDK dependency note, telemetry field mapping (API, signature, return code, units, unsupported fields), Teach Point storage and manual acceptance. Add `PHASE_2_1_REPORT.md` including changed files, architecture decisions, commands actually run, test counts/results, limitations, and next steps. Show a concise diff summary and screenshots if the GUI was genuinely launched in mock mode. Do not claim real hardware verification or tests not run. Do not commit/push unless explicitly requested.

Definition of done: existing Phase 1 behavior is preserved; five tabs are implemented; telemetry and Teach Point work with mock/fake SDK; real mode remains read-only; tests and documentation are delivered. Phase 2.2 (physical motion, gripper, AI host) is explicitly out of scope until operator review and separate safety validation.

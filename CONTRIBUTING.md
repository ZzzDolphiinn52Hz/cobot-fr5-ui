# Contributing to TeleKin Robotics (`telekin-robotics`)

Thank you for contributing to TeleKin Robotics. Because this software interfaces with industrial and collaborative robots, **safety invariants and honest verification boundaries** are mandatory for every change.

---

## 1. Local Development Setup

```powershell
# Automated reproducible Windows setup
.\deployment\setup_dev.ps1

# Verify environment health (read-only)
.\deployment\check_environment.ps1
```

Launch both FastAPI backend and Vite frontend in safe Mock mode:
```powershell
.\.venv\Scripts\python.exe -m scripts.run_web_dev --config config/robot_config.yaml
```

---

## 2. Running Tests & Checks

Before opening any Pull Request, run both suites locally:

### Python Backend & Regression Suite
```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

### Web Frontend (Typecheck, Vitest, Production Build)
```powershell
Set-Location web_frontend
npm run typecheck
npm test
npm run build
```

---

## 3. Non-Negotiable Safety & Repository Rules

1. **Safe Defaults Only:** `config/robot_config.yaml` must always ship with `driver: mock`, `read_only: true`, all physical motion flags `false`, and loopback bind (`127.0.0.1`).
2. **Never Commit Local Configs or Secrets:** Never commit `*.local.yaml`, `.env`, API keys, PATs, or `.runtime/` artifacts. Use `*.example.yaml` templates for new config schemas.
3. **Preserve Approval & Ownership Gates:**
   - AI Assistant and external MCP tools may only propose plans; execution requires explicit operator **Approve & Run** on a TTL-bound, single-use snapshot.
   - All motion execution must acquire the `MotionManager` lease; STOP must remain executable out-of-band without blocking on motion I/O.
4. **Honest Evidence Reporting:** Clearly separate **Mock/Fake automated tests**, **Jetson GenericSystem (fake hardware) live runs**, and **Real physical robot acceptance** in PR descriptions and docs. Never claim physical safety from simulation tests.
5. **Keep Repository Lean:** Do not commit compiled vendor binaries (`.pyd`, `.obj`, `.lib`), IDE folders (`.vscode/`, `.idea/`), or unused 3D mesh packs. When adding a new robot model to the Connector, add only its verified URDF and optimized link meshes.

---

## 4. Documentation Updates

- User-facing or architectural changes must update [CHANGELOG.md](CHANGELOG.md).
- Significant architectural decisions require a new ADR in [docs/architecture/adr/](docs/architecture/adr/).
- Milestone completions should be recorded in [docs/HISTORY.md](docs/HISTORY.md) and [docs/verification/VERIFICATION_SUMMARY.md](docs/verification/VERIFICATION_SUMMARY.md).

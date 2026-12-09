# Phase 4.2.1 & 4.2.2 — Dev Environment & Bosch Devmate Enterprise AI Report

This report consolidates the Phase 4.2.1 reproducible Windows setup baseline and the Phase 4.2.2 Bosch Devmate enterprise AI integration.

---

## 1. Reproducible Windows Environment (Phase 4.2.1)

- **Baseline:** Windows 10/11 64-bit (`AMD64`), Python `3.11.x` (`>=3.11.0,<3.12.0`), Node.js `>=20 LTS`, Git for Windows.
- **Locked Dependencies:**
  - `requirements-runtime.lock.txt` — Web backend, FastAPI, Uvicorn, HTTPX, `truststore`, MCP SDK, `python-mbedtls`, NumPy, Trimesh.
  - `requirements-dev.lock.txt` — Extends runtime lockfile (legacy PySide6/Qt packages removed in v0.6.0).
  - `web_frontend/package-lock.json` — Installed reproducibly with `npm ci`.
- **Automation:** `deployment/setup_dev.ps1` and `deployment/check_environment.ps1` run without administrator rights, verify offline `fairino.Robot` import from `third_party/windows/fairino/Robot.py`, and validate `fairino5_v6` URDF/STL assets.
- **Verification:** Clean installation and test execution verified in an isolated directory containing spaces; `pip check` passed cleanly.

---

## 2. Bosch Devmate Enterprise AI Integration (Phase 4.2.2)

### Architecture
- Unified HTTPX transport (`backend/ai_transport.py`) shared across **Bosch Devmate**, **Gemini**, and **OpenAI/Ollama** (Offline Demo stays local).
- Bosch Devmate uses non-streaming `POST /chat/completions` with Bearer PAT authentication (`https://devmate.bosch.com/api/v3`, default model `claude-haiku-5-5`).
- Supports explicit corporate HTTP/HTTPS proxy URL and Windows OS certificate trust via `truststore`.
- **Test Connection** independently verifies (1) a synthetic text completion and (2) a synthetic function-call round trip (`tool_call_id` + `role=tool`) without touching robot data or tools. TeleKin only exposes robot tools to Devmate after tool verification succeeds.

### Security Controls
- API responses expose only credential presence and a constant mask; upstream error bodies and sensitive HTTP trace details are redacted from logs and UI responses.
- Credentials are scoped per `(provider, base_url)` and stored only in git-ignored `config/ai_settings.local.yaml` (never committed).
- Base URLs reject embedded credentials, query strings, and fragments; Devmate requires HTTPS.
- AI tool calls can only create pending proposals in `PlanApproval`; physical execution still requires operator **Approve & Run** and `MotionManager` safety interlocks.

### Validation & Open Corporate Acceptance
- **Verified (Windows regression):** Python 91/91, Vitest, synthetic completion & tool round trip, Mock Mode proposal creation, HTTP 401/403 handling, HTTP 407 proxy CONNECT handling, self-signed TLS rejection, secret redaction, and live HTTP 401 rejection test against Devmate via corporate proxy + OS trust using a fabricated PAT.
- **Pending on Corporate Workstation:**
  1. Run **Test Connection** with an authorized PAT on the company workstation and verify both chat and tool round trip.
  2. In Mock Mode, confirm a Devmate-generated proposal remains pending until manual approval.
  3. Confirm proxy authentication policy (if HTTP 407 Negotiate/NTLM occurs on production workstations, verify IT-approved credential handling).

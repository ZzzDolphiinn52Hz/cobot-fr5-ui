# Phase 4.2.2 — Bosch Devmate Enterprise AI Integration

## Status

TeleKin now offers Bosch Devmate, Gemini, Ollama / OpenAI and Offline Demo. Windows regression coverage and a live rejection test with a fabricated PAT are complete. Corporate acceptance remains pending for a successful completion and tool calling with an authorized PAT.

## Architecture and implementation

- Bosch Devmate defaults to https://devmate.bosch.com/api/v3 and claude-haiku-5-5, per the supplied Model Router Quickstart specification. TeleKin uses non-streaming POST /chat/completions with Bearer PAT authentication.
- Gemini, Devmate and OpenAI-compatible providers share an HTTPX transport. Devmate uses the existing OpenAI-compatible message and tool orchestration. Gemini keeps native function calling and uses the x-goog-api-key request header. Offline Demo stays local.
- The Devmate client accepts an explicit HTTP or HTTPS proxy URL. A blank field leaves proxy discovery to HTTPX and the process environment. With OS trust enabled, a dedicated truststore SSL context verifies certificates and hostnames against the Windows trust store. With OS trust off, HTTPX's default certificate validation applies. [HTTPX proxy settings](https://www.python-httpx.org/advanced/proxies/) and [HTTPX SSL configuration](https://www.python-httpx.org/advanced/ssl/).
- Test Connection first requests a short text completion with synthetic content. It then asks the model to emit a synthetic function call, validates its ID, name and JSON arguments, returns a role=tool message keyed by tool_call_id, and checks that the model acknowledges the result. The test uses no TeleKin tools or robot data.
- The interface displays chat verification and the tool round-trip result independently. Devmate can chat in text mode before tool verification. TeleKin exposes its existing tools to Devmate after a successful round trip. Verification is held in memory for the saved provider configuration and resets when the settings change or the backend restarts.
- AI HTTP traffic uses the Windows host's normal network and proxy routing. The FAIRINO SDK transport, MotionManager, motion safety gates and external MCP server remain unchanged. AI movement and gripper requests still create proposals, and dispatch still requires explicit operator approval. Development and validation used synthetic messages, Mock Mode and local network test servers. No physical robot movement was performed.

## Windows configuration

1. Install the Windows runtime dependencies from requirements-runtime.lock.txt. The only lock addition is truststore 0.10.4. The development lock already includes the runtime lock.
2. In TeleKin's AI / MCP page, select **Bosch Devmate**. Confirm the model and HTTPS base URL, then enter an authorized PAT in the password field.
3. For a corporate proxy, enter its approved HTTP or HTTPS URL with host and port. Leave the field blank for a direct connection or an environment proxy that HTTPX already recognizes. Keep **Use OS certificate trust** enabled on the company PC.
4. Choose **Save Config**, then **Test Connection**. Verify the separate chat and tool results before using Devmate with robot context. To start from a file, use [the credential-free example](config/ai_settings.example.yaml).

A proxy selected by Windows can differ from the default HTTPX route, particularly where Windows uses automatic proxy configuration. On the Windows workstation, the following command shows the selected proxy locally. If the returned URI is the Devmate destination itself, Windows selected a direct route. Keep any internal proxy address on the workstation.

```powershell
$destination = [Uri]'https://devmate.bosch.com/api/v3'
[System.Net.WebRequest]::GetSystemWebProxy().GetProxy($destination).AbsoluteUri
```

| Diagnostic | Meaning |
| --- | --- |
| Network | DNS, reachability or request timeout |
| Proxy | Failure reaching or negotiating with the proxy |
| Proxy authentication | HTTP 407, including a failed HTTPS CONNECT tunnel |
| TLS | Certificate or handshake failure |
| Authentication | HTTP 401 or 403, including invalid or expired PATs and access restrictions |
| Model | HTTP 400, 404 or 422 from the completion route. Check the model ID, endpoint and request shape |
| Protocol or tool calls | Invalid completion JSON, malformed tool call or failed tool round trip |

## Security changes

- Git index tracking was removed for config/ai_settings.local.yaml and the local file was preserved. Ignore patterns cover local settings, temporary AI settings files and common local secret files. The staged removal leaves existing commits intact. Teach Points and Teach Actions were preserved.
- **Revoke any Gemini API key previously exposed in Git.** Replace it with a new key through the local UI. Earlier commits may still contain the exposed key.
- API configuration responses expose only credential presence and a constant mask. Upstream error bodies, reason phrases and sensitive HTTP trace details are excluded from AI logs and error responses. Known credentials are redacted from provider payloads before tool handling and API responses. Gemini credentials travel in a header.
- Stored keys are scoped to a provider and base URL. Legacy single-key settings are read and migrated on save. Environment credentials stay in the environment. The local YAML remains the storage location for credentials entered through the UI and is protected by the Windows account's file permissions.
- Base URLs reject embedded credentials, query strings and fragments. Devmate requires HTTPS. The proxy setting rejects embedded credentials. TeleKin never requests or stores a Windows account password.

## Windows validation

| Check | Result |
| --- | --- |
| Python regression suite | Passed, 91 tests |
| Dependency consistency | pip check passed |
| Frontend | Typecheck, lint, Vitest 19/19 and production build passed. Vitest emitted a Three.js duplicate-import warning and Vite emitted a bundle-size warning |
| Synthetic non-streaming completion and tool round trip | Passed against an HTTPX test transport |
| Mock Mode proposal | Passed through the API. A Devmate-shaped tool call created a pending wait plan without dispatching the runner |
| Invalid and expired PAT handling | Synthetic HTTP 401/403 cases passed. A live Devmate request with a fabricated invalid PAT returned HTTP 401 via the explicit Windows-selected proxy and OS certificate trust. A genuinely expired PAT remains a corporate acceptance test |
| Corporate routing observations | A Windows system-proxy request without a PAT returned HTTP 401 without a proxy authentication challenge. The default HTTPX route timed out. The same application transport reached HTTP 401 when given the Windows-selected proxy explicitly. These results cover the rejection path |
| HTTP 407 | Passed for synthetic responses and a real CONNECT exchange against a Windows loopback proxy |
| TLS | Windows loopback rejected a self-signed certificate with OS trust enabled and disabled. Both failures were reported as TLS errors |
| Secret handling | Passed for configuration, malformed requests, reflected provider credentials, HTTP logs, legacy settings and provider/URL isolation |
| Gemini, OpenAI and Ollama | Passed wire-format checks with synthetic upstream responses. Offline Demo passed the existing Mock Mode regression |

## Corporate acceptance still pending

1. Use a valid PAT on the company PC with the intended Windows account, network and proxy. Run Test Connection and capture the redacted status for a real non-streaming completion and tool round trip.
2. In Mock Mode only, request a proposal using synthetic inputs and verify it remains pending for approval. Validate the existing tool specifications with the real router before declaring Devmate compatible with TeleKin's MCP-backed workflow.
3. Repeat with a genuinely expired test PAT and a model that the account cannot use. Record the status categories without recording the credential or upstream response body.
4. Confirm the production workstation's proxy policy. The tested route reached Devmate without requesting proxy authentication, so native Windows Integrated Authentication was not required for that route. If the acceptance workstation returns 407 with Negotiate or NTLM, confirm the authentication scheme with corporate IT and add or verify an approved Windows current-user credential path before rollout.

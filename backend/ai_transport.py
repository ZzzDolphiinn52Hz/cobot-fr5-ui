"""HTTP transport and safe diagnostics for AI providers."""

from __future__ import annotations

from contextvars import ContextVar
import logging
import re
import ssl
from typing import Any
from urllib.parse import urlsplit

import httpx


_ai_http_request = ContextVar("ai_http_request", default=False)


class _AIRequestLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        # HTTPX logs the upstream reason phrase, which can contain reflected credentials.
        return not _ai_http_request.get()


logging.getLogger("httpx").addFilter(_AIRequestLogFilter())


def _omit_trace_details(event: str, info: dict[str, Any]) -> None:
    # Completed and failed events can contain raw response headers or exceptions.
    # Started events can reference live keyword arguments used by httpcore.
    if event.endswith((".complete", ".failed")):
        info.clear()


class AIProviderError(RuntimeError):
    def __init__(self, category: str, message: str):
        super().__init__(message)
        self.category = category


def checked_url(value: str, *, proxy: bool = False, https_only: bool = False) -> str:
    """Reject credentials and URL components that can carry secrets."""
    try:
        parts = urlsplit(value)
        schemes = ("https",) if https_only else ("http", "https")
        if (
            parts.scheme in schemes and parts.hostname and parts.port != 0
            and not any(c.isspace() or ord(c) < 32 for c in value)
            and not any(c in value for c in ("@", "?", "#", chr(92)))
            and (not proxy or parts.path in ("", "/"))
        ):
            return value.rstrip("/")
    except ValueError:
        pass
    kind = "proxy" if proxy else "configuration"
    raise AIProviderError(kind, "Enter a valid proxy URL without credentials." if proxy
                          else "Enter a valid AI base URL without credentials, query, or fragment.")


def open_client(*, proxy_url: str = "", use_os_trust: bool = False) -> httpx.Client:
    context: ssl.SSLContext | bool = True
    if use_os_trust:
        try:
            import truststore

            context = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        except (ImportError, OSError, RuntimeError):
            raise AIProviderError("tls", "OS certificate trust is unavailable in this Python environment.") from None
    try:
        proxy = None
        if proxy_url:
            proxy_url = checked_url(proxy_url, proxy=True)
            # Only an HTTPS proxy has an outer TLS connection.
            proxy_context = context if use_os_trust and urlsplit(proxy_url).scheme == "https" else None
            proxy = httpx.Proxy(proxy_url, ssl_context=proxy_context)
        return httpx.Client(proxy=proxy, verify=context, follow_redirects=False)
    except (ValueError, OSError, ImportError, httpx.InvalidURL):
        raise AIProviderError("configuration", "Check the AI proxy and certificate settings.") from None


def _transport_error(exc: httpx.RequestError) -> AIProviderError:
    pending: list[BaseException] = [exc]
    seen: set[int] = set()
    while pending:
        current = pending.pop()
        if id(current) in seen:
            continue
        seen.add(id(current))
        if isinstance(current, ssl.SSLError) or "CERTIFICATE_VERIFY_FAILED" in str(current):
            return AIProviderError("tls", "TLS validation or handshake failed. Check the trusted CA and server name.")
        if current.__cause__ is not None:
            pending.append(current.__cause__)
        # HTTPX/httpcore may carry the native Windows SSL error as a wrapped argument.
        pending.extend(arg for arg in current.args if isinstance(arg, BaseException))
    if isinstance(exc, httpx.ProxyError):
        if re.search(r"\b407\b", str(exc)):
            return AIProviderError("proxy_authentication", "HTTP 407. The corporate proxy requires authentication.")
        return AIProviderError("proxy", "Could not connect through the configured proxy.")
    if isinstance(exc, httpx.TimeoutException):
        return AIProviderError("network", "The AI provider request timed out.")
    return AIProviderError("network", "Could not reach the AI provider. Check DNS, routing, and proxy settings.")


def _status_error(response: httpx.Response) -> AIProviderError:
    status = response.status_code
    if status == 407:
        return AIProviderError("proxy_authentication", "HTTP 407. The corporate proxy requires authentication.")
    if status in (401, 403):
        return AIProviderError(
            "authentication", f"AI provider HTTP {status}. Check the token, its expiry, and access permissions."
        )
    if status in (400, 404, 422):
        return AIProviderError("model", f"AI provider HTTP {status}. Check the model, endpoint, and request format.")
    if 300 <= status < 400:
        return AIProviderError("configuration", f"AI provider HTTP {status}. Check the base URL for redirects.")
    return AIProviderError("provider", f"AI provider HTTP {status}.")


def post_json(
    client: httpx.Client, url: str, payload: dict[str, Any], headers: dict[str, str], timeout: float = 30.0
) -> dict[str, Any]:
    request_scope = _ai_http_request.set(True)
    try:
        response = client.post(
            url, json=payload, headers=headers, timeout=timeout, extensions={"trace": _omit_trace_details},
        )
    except httpx.RequestError as exc:
        raise _transport_error(exc) from None
    except (ValueError, OSError, httpx.InvalidURL):
        raise AIProviderError("configuration", "Check the AI URL and credential settings.") from None
    finally:
        _ai_http_request.reset(request_scope)
    if not response.is_success:
        raise _status_error(response)
    try:
        data = response.json()
    except ValueError:
        raise AIProviderError("protocol", "The AI provider returned invalid JSON.") from None
    if not isinstance(data, dict) or "error" in data:
        raise AIProviderError("protocol", "The AI provider returned an invalid completion.")
    return data


def redact_secrets(value: Any, secrets: tuple[str, ...]) -> Any:
    """Remove configured credentials from strings and nested provider payloads."""
    if isinstance(value, str):
        for secret in secrets:
            value = value.replace(secret, "[redacted]")
        return value
    if isinstance(value, list):
        return [redact_secrets(item, secrets) for item in value]
    if isinstance(value, dict):
        return {redact_secrets(key, secrets): redact_secrets(item, secrets) for key, item in value.items()}
    return value

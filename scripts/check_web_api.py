"""Smoke-check script for the running Phase 2.4 FastAPI REST API."""
from __future__ import annotations

import argparse
import json
import httpx


def main(argv=None):
    parser = argparse.ArgumentParser(description='Check FR5 Web Backend REST endpoints')
    parser.add_argument('--base-url', default='http://127.0.0.1:8000')
    args = parser.parse_args(argv)
    base = args.base_url.rstrip('/')

    endpoints = [
        '/api/v1/health',
        '/api/v1/system/info',
        '/api/v1/robot/status',
        '/api/v1/robot/joints',
        '/api/v1/robot/tcp',
        '/api/v1/robot/flange',
        '/api/v1/robot/diagnostics',
        '/api/v1/robot/description',
        '/api/v1/telemetry/latest',
        '/api/v1/telemetry/performance',
        '/api/v1/positions',
    ]
    with httpx.Client(base_url=base, timeout=5.0) as client:
        for path in endpoints:
            resp = client.get(path)
            print(f'GET {path} -> {resp.status_code} (req={resp.headers.get("X-Request-ID")})')
            resp.raise_for_status()
            if path in ('/api/v1/health', '/api/v1/system/info', '/api/v1/telemetry/performance'):
                print(json.dumps(resp.json(), indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

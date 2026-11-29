"""Headless FastAPI Web Backend launcher (Phase 2.4). No Qt / PySide6 required."""
from __future__ import annotations

import argparse
import logging
import uvicorn

from backend.config import load_config
from web_api.main import create_app


ALLOWED_HOSTS = {'127.0.0.1', 'localhost', '::1'}


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description='FAIRINO FR5 Headless Web Backend (Phase 2.4)')
    parser.add_argument('--config', help='Explicit YAML config; bypasses robot_config.local.yaml')
    parser.add_argument('--host', help='Bind host (localhost/127.0.0.1 only in Phase 2.4)')
    parser.add_argument('--port', type=int, help='Bind port (default from config web.port, 8000)')
    parser.add_argument('--log-level', default='info', choices=['debug', 'info', 'warning', 'error'])
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    logging.basicConfig(
        level=getattr(logging, args.log_level.upper()),
        format='%(asctime)s %(levelname)s %(name)s %(message)s',
    )
    cfg = load_config(args.config)
    host = args.host or cfg['web']['host']
    if host not in ALLOWED_HOSTS:
        raise SystemExit(
            f'Refusing to bind non-loopback host {host!r} in Phase 2.4 before authentication/RBAC is implemented.'
        )
    port = args.port or cfg['web']['port']
    app = create_app(config=cfg)
    # Single process/worker is mandatory so only one RobotService & SDK connection exists.
    uvicorn.run(app, host=host, port=port, workers=1, log_level=args.log_level)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

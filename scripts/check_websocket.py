"""Smoke-check script for /ws/v1/telemetry WebSocket stream."""
from __future__ import annotations

import argparse
import asyncio
import json
import websockets


async def run(url: str, count: int):
    async with websockets.connect(url) as ws:
        print(f'Connected to {url}')
        await ws.send('ping')
        for idx in range(count):
            raw = await asyncio.wait_for(ws.recv(), timeout=5.0)
            msg = json.loads(raw)
            data = msg.get('data') or {}
            print(
                f"[{idx + 1}] type={msg.get('type')} seq={msg.get('sequence')} "
                f"connected={data.get('connected')} driver={data.get('driver')} "
                f"joints={data.get('joints_deg')}"
            )


def main(argv=None):
    parser = argparse.ArgumentParser(description='Check FR5 WebSocket live telemetry')
    parser.add_argument('--url', default='ws://127.0.0.1:8000/ws/v1/telemetry')
    parser.add_argument('--count', type=int, default=5)
    args = parser.parse_args(argv)
    asyncio.run(run(args.url, max(1, args.count)))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

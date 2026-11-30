"""MCP stdio server for FAIRINO FR5 (Phase 4).

Supports:
- Legacy LocalBridge tools (`get_robot_status`, `move_home`, `open_gripper`, `close_gripper`)
- Phase 4 REST-backed tools (`get_force_sensor`, `list_teach_points`, `list_teach_actions`,
  `run_teach_action`, `stop_robot`) talking to the running FastAPI backend (`FR5_API_URL`).
Never owns a direct SDK connection.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any
import urllib.error
import urllib.request

from mcp.server.fastmcp import FastMCP
from backend.local_bridge import BridgeClient

_default_descriptor = Path(__file__).resolve().parents[1] / '.runtime/bridge.json'
client = BridgeClient(Path(os.environ.get('FR5_BRIDGE_DESCRIPTOR', _default_descriptor)))
API_BASE = os.environ.get('FR5_API_URL', 'http://127.0.0.1:8000').rstrip('/')

mcp = FastMCP('FR5 Robot Tools — Phase 4')


def _api_call(path: str, method: str = 'GET', payload: dict[str, Any] | None = None) -> dict[str, Any]:
    url = f'{API_BASE}{path}'
    data = json.dumps(payload).encode('utf-8') if payload is not None else None
    headers = {'Content-Type': 'application/json'} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10.0) as resp:
            return json.loads(resp.read().decode('utf-8'))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode('utf-8', errors='replace')[:300]
        return {'error': f'HTTP {exc.code}: {body}'}
    except urllib.error.URLError as exc:
        return {'error': f'Backend unreachable ({url}): {exc.reason}'}


@mcp.tool()
def get_robot_status() -> dict:
    """Read telemetry, freshness, diagnostics, and pending/history. Not a safety status."""
    return client.status()


@mcp.tool()
def move_home() -> dict:
    """Request Home in mock mode only. Returns pending, not movement. Operator must approve."""
    return client.request('move_home')


@mcp.tool()
def open_gripper() -> dict:
    """Request simulated gripper opening; pending until local operator approval."""
    return client.request('open_gripper')


@mcp.tool()
def close_gripper() -> dict:
    """Request simulated gripper closing; pending until local operator approval."""
    return client.request('close_gripper')


@mcp.tool()
def get_force_sensor() -> dict:
    """Read live 6-axis Force/Torque sensor telemetry [Fx, Fy, Fz (N), Tx, Ty, Tz (Nm)] from FastAPI backend."""
    st = _api_call('/api/v1/robot/status')
    if 'error' in st:
        return st
    return {
        'connected': st.get('connected'),
        'ft_sensor_data': st.get('ft_sensor_data'),
        'units': ['Fx(N)', 'Fy(N)', 'Fz(N)', 'Tx(Nm)', 'Ty(Nm)', 'Tz(Nm)'],
    }


@mcp.tool()
def list_teach_points() -> dict:
    """List saved Teach Points available on the FR5 Web Backend."""
    return _api_call('/api/v1/positions')


@mcp.tool()
def list_teach_actions() -> dict:
    """List saved no-code Teach Action sequences available on the FR5 Web Backend."""
    return _api_call('/api/v1/actions')


@mcp.tool()
def run_teach_action(action_name: str, loop_count: int = 1) -> dict:
    """Run a saved Teach Action sequence by name (only when local hardware/mock unlock is enabled)."""
    listed = _api_call('/api/v1/actions')
    if 'error' in listed:
        return listed
    match = next(
        (a for a in listed.get('actions', []) if str(a.get('name', '')).casefold() == action_name.strip().casefold()),
        None,
    )
    if not match:
        return {'error': f'Teach Action "{action_name}" not found.'}
    return _api_call(
        '/api/v1/actions/runner/run',
        method='POST',
        payload={'name': match['name'], 'steps': match['steps'], 'loop_count': max(0, int(loop_count))},
    )


@mcp.tool()
def stop_robot() -> dict:
    """Immediately trigger emergency out-of-band STOP on the FR5 robot and active Teach Action runner."""
    return _api_call('/api/v1/actions/runner/stop', method='POST')


if __name__ == '__main__':
    mcp.run(transport='stdio')

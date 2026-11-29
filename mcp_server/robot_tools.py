"""MCP stdio server; Qt must be running. Never owns an SDK connection."""
import os
from pathlib import Path
from mcp.server.fastmcp import FastMCP
from backend.local_bridge import BridgeClient

_default_descriptor = Path(__file__).resolve().parents[1] / '.runtime/bridge.json'
client = BridgeClient(Path(os.environ.get('FR5_BRIDGE_DESCRIPTOR', _default_descriptor)))
mcp = FastMCP('FR5 Robot Tools — Phase 2.1')

@mcp.tool()
def get_robot_status() -> dict:
    """Read telemetry, freshness, diagnostics, and pending/history. Not a safety status."""
    return client.status()

@mcp.tool()
def move_home() -> dict:
    """Request Home in mock mode only. Returns pending, not movement. Operator must approve in Qt."""
    return client.request('move_home')

@mcp.tool()
def open_gripper() -> dict:
    """Request simulated gripper opening; pending until local Qt approval. No real IO."""
    return client.request('open_gripper')

@mcp.tool()
def close_gripper() -> dict:
    """Request simulated gripper closing; pending until local Qt approval. No real IO."""
    return client.request('close_gripper')

if __name__ == '__main__': mcp.run(transport='stdio')

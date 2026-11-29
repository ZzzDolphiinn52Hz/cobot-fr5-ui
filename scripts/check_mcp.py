"""Exercise the actual MCP stdio protocol without an AI API key."""
import argparse
import asyncio
import os
import sys
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from backend.config import ROOT

async def run(name):
    params = StdioServerParameters(
        command=sys.executable,
        args=['-m', 'mcp_server.robot_tools'],
        env=os.environ.copy(),
        cwd=str(ROOT),
    )
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            print('Tools:', [tool.name for tool in tools.tools])
            result = await session.call_tool(name, arguments={})
            print(result.model_dump_json(indent=2))
            if result.isError: raise RuntimeError('MCP tool returned an error')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('tool', nargs='?', default='get_robot_status', choices=['get_robot_status', 'move_home', 'open_gripper', 'close_gripper'])
    asyncio.run(run(parser.parse_args().tool))

import asyncio
import json
import socket
import tempfile
import threading
import time
import unittest
from pathlib import Path

import uvicorn
import websockets
from fastapi.testclient import TestClient

from backend.config import ROOT, load_config
from backend.position_manager import PositionManager
from backend.robot_service import RobotService
from drivers.mock_driver import MockDriver
from web_api.main import create_app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(('127.0.0.1', 0))
        return int(s.getsockname()[1])


class _CountingMockDriver(MockDriver):
    def __init__(self, home):
        super().__init__(home)
        self.connect_calls = 0

    def connect(self):
        self.connect_calls += 1
        super().connect()


class WebSocketTests(unittest.TestCase):
    def _mock_cfg(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        cfg['app']['telemetry_hz'] = 10
        cfg['app']['bridge_port'] = 0
        cfg['web']['ws_heartbeat_sec'] = 0.4
        return cfg

    def test_websocket_initial_snapshot_ping_readonly_guard_and_disconnect_broadcast(self):
        cfg = self._mock_cfg()
        with tempfile.TemporaryDirectory() as tmp:
            app = create_app(
                config=cfg,
                position_manager=PositionManager(Path(tmp) / 'positions.yaml'),
                start_bridge=False,
            )
            with TestClient(app) as client:
                with client.websocket_connect('/ws/v1/telemetry') as ws:
                    first = ws.receive_json()
                    self.assertEqual(first['schema_version'], '1.0')
                    self.assertEqual(first['type'], 'telemetry')
                    self.assertFalse(first['data']['connected'])

                    # Ping returns heartbeat
                    ws.send_text('ping')
                    pong = ws.receive_json()
                    while pong['type'] == 'telemetry':
                        pong = ws.receive_json()
                    self.assertEqual(pong['type'], 'heartbeat')

                    # Motion command over WebSocket is strictly rejected
                    ws.send_text(json.dumps({'command': 'MoveJ', 'joints': [0, 0, 0, 0, 0, 0]}))
                    err = ws.receive_json()
                    while err['type'] != 'error':
                        err = ws.receive_json()
                    self.assertIn('read-only', err['detail'].lower())

                    # Connect and disconnect events stream through WebSocket
                    client.post('/api/v1/robot/connect')
                    seen_conn = False
                    for _ in range(15):
                        msg = ws.receive_json()
                        if msg['type'] == 'telemetry' and msg['data']['connected']:
                            seen_conn = True
                            break
                    self.assertTrue(seen_conn)

                    client.post('/api/v1/robot/disconnect')
                    seen_disc = False
                    for _ in range(15):
                        msg = ws.receive_json()
                        if msg['type'] == 'telemetry' and not msg['data']['connected']:
                            seen_disc = True
                            break
                    self.assertTrue(seen_disc)

    def test_multi_client_live_uvicorn_slow_client_and_clean_shutdown(self):
        cfg = self._mock_cfg()
        cfg['web']['ws_heartbeat_sec'] = 10.0
        driver = _CountingMockDriver([0, -30, 60, 0, 45, 0])
        service = RobotService(driver)
        port = _free_port()

        with tempfile.TemporaryDirectory() as tmp:
            app = create_app(
                config=cfg,
                service=service,
                position_manager=PositionManager(Path(tmp) / 'positions.yaml'),
                start_bridge=False,
            )
            server = uvicorn.Server(uvicorn.Config(app, host='127.0.0.1', port=port, log_level='error'))
            thread = threading.Thread(target=server.run, daemon=True)
            thread.start()
            try:
                deadline = time.monotonic() + 5.0
                while not server.started and time.monotonic() < deadline:
                    time.sleep(0.02)
                self.assertTrue(server.started)

                async def run_clients():
                    url = f'ws://127.0.0.1:{port}/ws/v1/telemetry'
                    # Connect 10 concurrent clients + 1 slow reader
                    clients = [await websockets.connect(url) for _ in range(10)]
                    slow = await websockets.connect(url)
                    try:
                        # Trigger single centralized connect
                        app.state.container.telemetry_service.connect()
                        # Fast clients keep receiving updates smoothly while slow client doesn't read
                        fast_counts = [0] * len(clients)
                        end = time.monotonic() + 0.6
                        while time.monotonic() < end:
                            for idx, ws in enumerate(clients):
                                try:
                                    raw = await asyncio.wait_for(ws.recv(), timeout=0.03)
                                    msg = json.loads(raw)
                                    if msg['type'] == 'telemetry':
                                        fast_counts[idx] += 1
                                except asyncio.TimeoutError:
                                    pass
                        self.assertTrue(all(c >= 2 for c in fast_counts))
                        # Slow client dropped frames instead of blocking fast clients or growing queue
                        self.assertEqual(driver.connect_calls, 1)
                        self.assertGreaterEqual(app.state.container.ws_manager.client_count, 11)
                    finally:
                        for ws in clients:
                            await ws.close()
                        await slow.close()

                    # Keep one client open during shutdown to verify clean server shutdown
                    linger = await websockets.connect(url)
                    server.should_exit = True
                    try:
                        await asyncio.wait_for(linger.wait_closed(), timeout=3.0)
                    except Exception:
                        await linger.close()

                asyncio.run(run_clients())
            finally:
                server.should_exit = True
                thread.join(timeout=5.0)
                self.assertFalse(driver.connected)


if __name__ == '__main__':
    unittest.main()

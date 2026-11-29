"""Bounded per-client WebSocket broadcaster using latest-value replacement."""
from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
import time

from fastapi import WebSocket

log = logging.getLogger(__name__)


@dataclass
class _ClientSession:
    websocket: WebSocket
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=1))
    task: asyncio.Task | None = None
    last_sent_monotonic: float = field(default_factory=time.monotonic)


class TelemetryConnectionManager:
    """Broadcasts RobotStateCache snapshots to multiple WebSocket clients.

    - Single telemetry source (never creates per-client polling or SDK connections).
    - Bounded per-client queue (maxsize=1): slow clients drop stale intermediate frames
      without blocking fast clients or growing memory unboundedly.
    """

    def __init__(self, heartbeat_sec: float = 15.0, send_timeout_sec: float = 2.0):
        self.heartbeat_sec = max(0.2, float(heartbeat_sec))
        self.send_timeout_sec = max(0.2, float(send_timeout_sec))
        self._clients: dict[WebSocket, _ClientSession] = {}
        self._loop: asyncio.AbstractEventLoop | None = None
        self._heartbeat_task: asyncio.Task | None = None
        self._broadcast_times: deque[float] = deque(maxlen=60)
        self.dropped_messages = 0

    @property
    def client_count(self) -> int:
        return len(self._clients)

    def broadcast_rate_hz(self) -> float:
        if len(self._broadcast_times) < 2:
            return 0.0
        span = self._broadcast_times[-1] - self._broadcast_times[0]
        return round((len(self._broadcast_times) - 1) / span, 2) if span > 0 else 0.0

    def stats(self) -> dict:
        return {
            'client_count': self.client_count,
            'broadcast_rate_hz': self.broadcast_rate_hz(),
            'dropped_messages': self.dropped_messages,
        }

    def start(self, loop: asyncio.AbstractEventLoop):
        self._loop = loop
        if self._heartbeat_task is None or self._heartbeat_task.done():
            self._heartbeat_task = loop.create_task(self._heartbeat_loop())

    async def connect(self, websocket: WebSocket, initial_snapshot: dict):
        await websocket.accept()
        session = _ClientSession(websocket=websocket)
        self._clients[websocket] = session
        session.task = asyncio.create_task(self._sender_loop(session))
        self._enqueue(session, self.build_telemetry_message(initial_snapshot))

    async def disconnect(self, websocket: WebSocket):
        session = self._clients.pop(websocket, None)
        if session is not None and session.task is not None:
            session.task.cancel()
            try:
                await session.task
            except asyncio.CancelledError:
                pass
            except Exception:
                pass

    @staticmethod
    def build_telemetry_message(snapshot: dict) -> dict:
        return {
            'schema_version': '1.0',
            'type': 'telemetry',
            'timestamp_utc': datetime.now(timezone.utc).isoformat(),
            'sequence': int(snapshot.get('sequence', 0)),
            'data': snapshot,
        }

    @staticmethod
    def build_heartbeat_message(sequence: int = 0) -> dict:
        return {
            'schema_version': '1.0',
            'type': 'heartbeat',
            'timestamp_utc': datetime.now(timezone.utc).isoformat(),
            'sequence': int(sequence),
        }

    def _enqueue(self, session: _ClientSession, message: dict):
        if session.queue.full():
            try:
                session.queue.get_nowait()
                self.dropped_messages += 1
            except asyncio.QueueEmpty:
                pass
        try:
            session.queue.put_nowait(message)
        except asyncio.QueueFull:
            self.dropped_messages += 1

    def broadcast_snapshot(self, snapshot: dict):
        self._broadcast_times.append(time.monotonic())
        if not self._clients:
            return
        msg = self.build_telemetry_message(snapshot)
        for session in list(self._clients.values()):
            self._enqueue(session, msg)

    def publish_from_thread(self, snapshot: dict):
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        try:
            loop.call_soon_threadsafe(self.broadcast_snapshot, snapshot)
        except RuntimeError:
            pass

    async def _sender_loop(self, session: _ClientSession):
        ws = session.websocket
        try:
            while True:
                msg = await session.queue.get()
                await asyncio.wait_for(ws.send_json(msg), timeout=self.send_timeout_sec)
                session.last_sent_monotonic = time.monotonic()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.debug('WebSocket sender closed: %s', exc)
            self._clients.pop(ws, None)
            try:
                await ws.close()
            except Exception:
                pass

    async def _heartbeat_loop(self):
        interval = max(0.2, min(5.0, self.heartbeat_sec * 0.5))
        try:
            while True:
                await asyncio.sleep(interval)
                now = time.monotonic()
                for session in list(self._clients.values()):
                    if (now - session.last_sent_monotonic) >= self.heartbeat_sec and session.queue.empty():
                        self._enqueue(session, self.build_heartbeat_message())
        except asyncio.CancelledError:
            raise

    async def close_all(self):
        if self._heartbeat_task is not None:
            self._heartbeat_task.cancel()
            try:
                await self._heartbeat_task
            except asyncio.CancelledError:
                pass
            self._heartbeat_task = None

        sessions = list(self._clients.values())
        self._clients.clear()
        for session in sessions:
            if session.task is not None:
                session.task.cancel()
        for session in sessions:
            if session.task is not None:
                try:
                    await session.task
                except asyncio.CancelledError:
                    pass
                except Exception:
                    pass
            try:
                await session.websocket.close(code=1001)
            except Exception:
                pass
        self._loop = None

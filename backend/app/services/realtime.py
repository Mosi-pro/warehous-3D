"""Echtzeit-Verteilung von Zustandsänderungen über WebSockets.

Services registrieren geänderte Entitäten mit :func:`emit`. Erst wenn die
Datenbank-Transaktion erfolgreich committet wurde, werden die Ereignisse an alle
verbundenen Clients gesendet. Bei Rollback werden sie verworfen. Damit sehen die
Clients ausschließlich persistierte Zustände.
"""
from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Callable
from typing import Any

from fastapi import WebSocket
from sqlalchemy import event
from sqlalchemy.orm import Session

from ..models import utcnow

log = logging.getLogger("wareflow.realtime")

_PENDING = "wf_pending_events"
_READY = "wf_ready_events"


class Hub:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()
        self.loop: asyncio.AbstractEventLoop | None = None
        self.queue: asyncio.Queue | None = None
        self.listeners: list[Callable[[dict], None]] = []  # z. B. für Tests

    def bind(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop
        self.queue = asyncio.Queue()

    def publish(self, message: dict) -> None:
        for fn in self.listeners:
            fn(message)
        if self.loop is None or self.queue is None or self.loop.is_closed():
            return
        try:
            self.loop.call_soon_threadsafe(self.queue.put_nowait, message)
        except RuntimeError:  # Loop wird gerade beendet
            pass

    async def connect(self, ws: WebSocket) -> None:
        self.clients.add(ws)
        log.info("WebSocket verbunden (%d aktiv)", len(self.clients))

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)
        log.info("WebSocket getrennt (%d aktiv)", len(self.clients))

    async def run(self) -> None:
        assert self.queue is not None
        while True:
            msg = await self.queue.get()
            text = json.dumps(msg, default=str)
            dead = []
            for ws in list(self.clients):
                try:
                    await ws.send_text(text)
                except Exception:  # noqa: BLE001 - Verbindung abgebrochen
                    dead.append(ws)
            for ws in dead:
                self.disconnect(ws)


hub = Hub()


def emit(db: Session, kind: str, obj: Any) -> None:
    """Merkt eine geänderte Entität für den Versand nach dem Commit vor.

    kind: order | task | location | vehicle | product | device | device_event | station
    """
    pending: dict = db.info.setdefault(_PENDING, {})
    pending[(kind, getattr(obj, "id", id(obj)))] = (kind, obj)


@event.listens_for(Session, "before_commit")
def _serialize_before_commit(session: Session) -> None:
    pending: dict = session.info.pop(_PENDING, None) or {}
    if not pending:
        return
    from . import serializers  # Import hier, um Zyklen zu vermeiden

    session.flush()
    ready = session.info.setdefault(_READY, [])
    for kind, obj in pending.values():
        data = serializers.serialize(session, kind, obj)
        if data is not None:
            ready.append({"type": f"{kind}.updated", "data": data})


@event.listens_for(Session, "after_commit")
def _publish_after_commit(session: Session) -> None:
    ready = session.info.pop(_READY, None) or []
    now = utcnow().isoformat()
    for msg in ready:
        msg["server_time"] = now
        hub.publish(msg)


@event.listens_for(Session, "after_rollback")
def _discard_after_rollback(session: Session) -> None:
    session.info.pop(_PENDING, None)
    session.info.pop(_READY, None)

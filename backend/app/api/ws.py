import asyncio
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status

from ..db import SessionLocal
from ..models import utcnow
from ..services.realtime import hub
from .deps import user_from_token

router = APIRouter()


@router.websocket("/api/ws")
async def websocket_endpoint(ws: WebSocket):
    """Echtzeit-Kanal. Authentifizierung über `?token=<JWT>`.

    Nachrichten: `{"type": "<entity>.updated", "data": {...}, "server_time": "..."}`
    """
    token = ws.query_params.get("token", "")
    db = SessionLocal()
    try:
        user = await asyncio.to_thread(user_from_token, db, token)
    finally:
        db.close()
    if user is None:
        await ws.close(code=status.WS_1008_POLICY_VIOLATION)
        return
    await ws.accept()
    await hub.connect(ws)
    await ws.send_text(json.dumps({"type": "hello", "data": {"user": user.name}, "server_time": utcnow().isoformat()}))
    try:
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text(json.dumps({"type": "pong", "data": {}, "server_time": utcnow().isoformat()}))
    except WebSocketDisconnect:
        pass
    finally:
        hub.disconnect(ws)

import uuid

from tests.conftest import login


def test_websocket_requires_token(client):
    import pytest
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/api/ws?token=invalid") as ws:
            ws.receive_text()


def test_events_published_after_commit(client, employee):
    from app.services.realtime import hub

    received = []
    hub.listeners.append(received.append)
    try:
        p = client.get("/api/products", headers=employee).json()[0]
        r = client.post("/api/orders", headers={**employee, "Idempotency-Key": str(uuid.uuid4())},
                        json={"items": [{"product_id": p["id"], "quantity": 1}]})
        assert r.status_code == 201
        types = {e["type"] for e in received}
        assert {"order.updated", "task.updated", "location.updated", "product.updated"} <= types
        order_ev = [e for e in received if e["type"] == "order.updated"][-1]
        assert order_ev["data"]["status"] == "reserved" and "server_time" in order_ev

        # Fehlgeschlagene Transaktion veröffentlicht nichts
        received.clear()
        r = client.post("/api/orders", headers={**employee, "Idempotency-Key": str(uuid.uuid4())},
                        json={"items": [{"product_id": p["id"], "quantity": 999}]})
        assert r.status_code == 409
        assert received == []
    finally:
        hub.listeners.remove(received.append)


def test_websocket_receives_updates(client, employee):
    token = employee["Authorization"].split()[1]
    with client.websocket_connect(f"/api/ws?token={token}") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "hello"
        ws.send_text("ping")
        assert ws.receive_json()["type"] == "pong"
    _ = login

from tests.conftest import device_headers, esp_event


def test_missing_and_wrong_token(client):
    assert client.post("/api/device/events", json=esp_event()).status_code == 401
    assert client.post("/api/device/events", headers=device_headers("wrong-token"), json=esp_event()).status_code == 401


def test_device_cannot_act_for_other_station(client):
    r = client.post("/api/device/events", headers=device_headers(), json=esp_event(station="packing-99"))
    assert r.status_code == 403


def test_device_id_must_match_token(client):
    body = esp_event()
    body["device_id"] = "someone-else"
    assert client.post("/api/device/events", headers=device_headers(), json=body).status_code == 403


def test_unknown_event(client):
    r = client.post("/api/device/events", headers=device_headers(), json=esp_event(event="order.completed"))
    assert r.status_code == 422


def test_no_waiting_order_is_rejected_and_logged(client, admin):
    r = client.post("/api/device/events", headers=device_headers(), json=esp_event("nope-1"))
    assert r.status_code == 409
    assert r.json()["status"] == "rejected"
    evs = client.get("/api/devices/events", headers=admin).json()
    assert evs[0]["result"] == "rejected" and evs[0]["event_uid"] == "nope-1"
    # Retry mit gleicher ID -> Duplikat, keine erneute Verarbeitung
    r = client.post("/api/device/events", headers=device_headers(), json=esp_event("nope-1"))
    assert r.status_code == 200 and r.json()["status"] == "duplicate"


def test_heartbeat_marks_online(client, admin):
    dash = client.get("/api/dashboard", headers=admin).json()
    assert dash["esp32_online"] is False
    r = client.post("/api/device/events", headers=device_headers(),
                    json={**esp_event(None, event="device.heartbeat"), "firmware": "1.0.0"})
    assert r.status_code == 200
    dash = client.get("/api/dashboard", headers=admin).json()
    assert dash["esp32_online"] is True
    assert dash["devices"][0]["firmware"] == "1.0.0"


def test_disabled_device_rejected(client, admin):
    dev = client.get("/api/devices", headers=admin).json()[0]
    client.patch(f"/api/devices/{dev['id']}", headers=admin, json={"is_active": False})
    assert client.post("/api/device/events", headers=device_headers(), json=esp_event()).status_code == 403


def test_station_state_endpoint(client):
    r = client.get("/api/device/station-state", headers=device_headers())
    assert r.status_code == 200 and r.json() == {"station_id": "packing-01", "waiting_order": None, "items": 0}

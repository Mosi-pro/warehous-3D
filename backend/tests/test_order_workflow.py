"""End-to-End-Tests des automatisierten Bestellprozesses (Schritte 1–15)."""
import uuid

from tests.conftest import device_headers, esp_event


def _product(client, h, sku):
    return next(p for p in client.get("/api/products", headers=h).json() if p["sku"] == sku)


def _order(client, h, oid):
    return client.get(f"/api/orders/{oid}", headers=h).json()


def _place(client, h, items, key=None):
    return client.post("/api/orders", headers={**h, "Idempotency-Key": key or str(uuid.uuid4())}, json={"items": items})


def _status(client, h, oid):
    return _order(client, h, oid)["status"]


def test_full_workflow_sale(client, employee, admin, sim):
    p1 = _product(client, employee, "WF-1001")  # an zwei Plätzen: R1-S01 (24) & R3-S05 (10)
    p2 = _product(client, employee, "WF-1003")
    assert p1["stock_available"] == 34

    # 1–4: Bestellung, Auftrag, Reservierung, Lagerplatzermittlung
    r = _place(client, employee, [{"product_id": p1["id"], "quantity": 2}, {"product_id": p2["id"], "quantity": 1}])
    assert r.status_code == 201, r.text
    order = r.json()
    oid = order["id"]
    assert order["order_number"].startswith("WF-")
    assert order["status"] == "reserved"
    assert len(order["tasks"]) == 2 and all(t["status"] == "queued" for t in order["tasks"])
    assert _product(client, employee, "WF-1001")["stock_available"] == 32
    assert _product(client, employee, "WF-1001")["stock_total"] == 34  # physisch noch da
    locs = {l["code"]: l for l in client.get("/api/locations", headers=employee).json()}
    assert locs["R1-S01"]["status"] == "reserved" and locs["R1-S01"]["reserved_quantity"] == 2

    # ESP32 darf vor Ankunft nichts bestätigen
    r = client.post("/api/device/events", headers=device_headers(), json=esp_event("early-1"))
    assert r.status_code == 409 and r.json()["status"] == "rejected"

    # 5: Transportwagen fährt los
    sim.step()
    o = _order(client, employee, oid)
    assert o["status"] == "picking"
    assert all(t["status"] == "active" and t["phase"] == "to_location" for t in o["tasks"])
    assert len({t["vehicle_id"] for t in o["tasks"]}) == 2  # zwei Wagen parallel
    t0 = o["tasks"][0]
    assert t0["route"] and t0["phase_duration_ms"] > 0 and t0["phase_started_at"]

    # 6–7: Aufnahme und Fahrt zur Station
    sim.run_until(lambda: any(t["phase"] == "loading" for t in _order(client, employee, oid)["tasks"]))
    sim.run_until(lambda: _status(client, employee, oid) == "arrived")
    # 8: Auftrag erscheint auf dem Packstationsmonitor
    sim.run_until(lambda: _status(client, employee, oid) == "awaiting_packing")
    mon = client.get("/api/stations/packing-01/monitor", headers=employee).json()
    assert mon["current"]["id"] == oid and mon["current_station_status"] == "packing_pending"

    # 9–11: ESP32 meldet packing.confirmed, Backend prüft & bestätigt
    r = client.post("/api/device/events", headers=device_headers(), json=esp_event("press-42"))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "accepted" and r.json()["order_number"] == order["order_number"]
    # Retry desselben Events wird nicht doppelt verarbeitet
    r = client.post("/api/device/events", headers=device_headers(), json=esp_event("press-42"))
    assert r.status_code == 200 and r.json()["status"] == "duplicate"
    o = _order(client, employee, oid)
    assert o["status"] == "packing_confirmed"
    assert sum(1 for h in o["history"] if h["event"] == "packing.confirmed") == 1
    assert next(h for h in o["history"] if h["event"] == "packing.confirmed")["actor_type"] == "device"

    # 12–13: Förderband zur Kasse
    sim.run_until(lambda: _status(client, employee, oid) == "conveying")
    convey = next(t for t in _order(client, employee, oid)["tasks"] if t["type"] == "convey")
    assert convey["phase"] == "conveying" and len(convey["route"]) == 2
    sim.run_until(lambda: _status(client, employee, oid) == "at_checkout")
    assert any(x["id"] == oid for x in client.get("/api/checkout/queue", headers=employee).json())

    # 14–15: Verkauf, Abschluss, endgültige Bestandsbuchung
    r = client.post(f"/api/checkout/orders/{oid}/action", headers=employee, json={"action": "sold"})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "completed" and r.json()["fulfillment"] == "sold"
    p1_after = _product(client, employee, "WF-1001")
    assert p1_after["stock_total"] == 32 and p1_after["stock_reserved"] == 0 and p1_after["stock_available"] == 32
    locs = {l["code"]: l for l in client.get("/api/locations", headers=employee).json()}
    assert locs["R1-S01"]["status"] == "occupied" and locs["R1-S01"]["quantity"] == 22

    # Vollständige Historie
    events = [h["event"] for h in _order(client, employee, oid)["history"]]
    for e in ["order.created", "stock.reserved", "vehicle.dispatched", "product.loaded", "product.arrived",
              "packing.pending", "packing.confirmed", "conveyor.started", "conveyor.arrived", "checkout.sold"]:
        assert e in events, e
    # Wagen kehren zurück und werden frei
    sim.run_until(lambda: all(v["status"] == "idle" for v in client.get("/api/warehouse/state", headers=employee).json()["vehicles"]))
    dash = client.get("/api/dashboard", headers=admin).json()
    assert dash["orders_completed"] == 1 and dash["esp32_online"] is True


def test_shipping_flow(client, employee, sim):
    p = _product(client, employee, "WF-1009")
    oid = _place(client, employee, [{"product_id": p["id"], "quantity": 1}]).json()["id"]
    sim.run_until(lambda: _status(client, employee, oid) == "awaiting_packing")
    assert client.post("/api/device/events", headers=device_headers(), json=esp_event("s-1")).status_code == 200
    sim.run_until(lambda: _status(client, employee, oid) == "at_checkout")
    # "versendet" erst nach "Versand vorbereiten"
    assert client.post(f"/api/checkout/orders/{oid}/action", headers=employee, json={"action": "shipped"}).status_code == 409
    r = client.post(f"/api/checkout/orders/{oid}/action", headers=employee, json={"action": "prepare_shipping"})
    assert r.json()["status"] == "shipping_prepared"
    r = client.post(f"/api/checkout/orders/{oid}/action", headers=employee, json={"action": "shipped", "note": "DHL 123"})
    assert r.json()["status"] == "completed" and r.json()["fulfillment"] == "shipped"
    # kein zweiter Abschluss
    assert client.post(f"/api/checkout/orders/{oid}/action", headers=employee, json={"action": "sold"}).status_code == 409


def test_insufficient_stock(client, employee):
    p = _product(client, employee, "WF-1010")  # 4 Stück
    r = _place(client, employee, [{"product_id": p["id"], "quantity": 5}])
    assert r.status_code == 409 and r.json()["code"] == "insufficient_stock"
    assert _product(client, employee, "WF-1010")["stock_reserved"] == 0


def test_idempotency_prevents_duplicate_orders(client, employee):
    p = _product(client, employee, "WF-1002")
    key = str(uuid.uuid4())
    r1 = _place(client, employee, [{"product_id": p["id"], "quantity": 1}], key)
    r2 = _place(client, employee, [{"product_id": p["id"], "quantity": 1}], key)
    assert r1.status_code == 201 and r2.status_code == 200
    assert r1.json()["id"] == r2.json()["id"]
    assert _product(client, employee, "WF-1002")["stock_reserved"] == 1
    assert len(client.get("/api/orders?scope=mine", headers=employee).json()) == 1


def test_order_numbers_unique(client, employee):
    p = _product(client, employee, "WF-1003")
    nums = {_place(client, employee, [{"product_id": p["id"], "quantity": 1}]).json()["order_number"] for _ in range(5)}
    assert len(nums) == 5


def test_split_allocation_over_two_locations(client, employee, sim):
    p = _product(client, employee, "WF-1001")  # 24 + 10
    r = _place(client, employee, [{"product_id": p["id"], "quantity": 30}])
    assert r.status_code == 201
    tasks = r.json()["tasks"]
    assert sorted(t["quantity"] for t in tasks) == [6, 24]
    assert {t["location_code"] for t in tasks} == {"R1-S01", "R3-S05"}


def test_cancel_releases_reservation(client, employee, sim):
    p = _product(client, employee, "WF-1004")
    oid = _place(client, employee, [{"product_id": p["id"], "quantity": 3}]).json()["id"]
    assert _product(client, employee, "WF-1004")["stock_available"] == 5
    r = client.post(f"/api/orders/{oid}/cancel", headers=employee)
    assert r.status_code == 200 and r.json()["status"] == "cancelled"
    assert _product(client, employee, "WF-1004")["stock_available"] == 8
    sim.step()
    assert all(t["status"] == "cancelled" for t in _order(client, employee, oid)["tasks"])


def test_cancel_not_allowed_during_transport(client, employee, sim):
    p = _product(client, employee, "WF-1004")
    oid = _place(client, employee, [{"product_id": p["id"], "quantity": 1}]).json()["id"]
    sim.step()
    assert _status(client, employee, oid) == "picking"
    assert client.post(f"/api/orders/{oid}/cancel", headers=employee).status_code == 409


def test_queue_more_orders_than_vehicles(client, employee, sim):
    ids = []
    for sku in ("WF-1001", "WF-1002", "WF-1005"):
        p = _product(client, employee, sku)
        ids.append(_place(client, employee, [{"product_id": p["id"], "quantity": 1}]).json()["id"])
    sim.step()
    statuses = [_status(client, employee, i) for i in ids]
    assert statuses.count("picking") == 2 and statuses.count("reserved") == 1
    sim.run_until(lambda: all(_status(client, employee, i) == "awaiting_packing" for i in ids), max_seconds=900)
    # Packstation arbeitet FIFO ab: jede Bestätigung bestätigt genau einen Auftrag
    confirmed = []
    for n in range(3):
        r = client.post("/api/device/events", headers=device_headers(), json=esp_event(f"q-{n}"))
        assert r.status_code == 200
        confirmed.append(r.json()["order_number"])
    assert len(set(confirmed)) == 3
    r = client.post("/api/device/events", headers=device_headers(), json=esp_event("q-extra"))
    assert r.status_code == 409


def test_virtual_confirm_button(client, employee, sim):
    p = _product(client, employee, "WF-1006")
    oid = _place(client, employee, [{"product_id": p["id"], "quantity": 1}]).json()["id"]
    sim.run_until(lambda: _status(client, employee, oid) == "awaiting_packing")
    r = client.post("/api/stations/packing-01/confirm", headers=employee)
    assert r.status_code == 200 and r.json()["status"] == "packing_confirmed"
    h = next(x for x in _order(client, employee, oid)["history"] if x["event"] == "packing.confirmed")
    assert h["actor_type"] == "user"


def test_blocked_location_not_used(client, admin, employee):
    loc = next(l for l in client.get("/api/locations", headers=admin).json() if l["code"] == "R1-S01")
    client.patch(f"/api/locations/{loc['id']}", headers=admin, json={"is_blocked": True})
    p = _product(client, employee, "WF-1001")
    assert p["stock_available"] == 10
    r = _place(client, employee, [{"product_id": p["id"], "quantity": 5}])
    assert r.json()["tasks"][0]["location_code"] == "R3-S05"

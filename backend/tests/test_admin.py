def _loc(client, h, code):
    return next(l for l in client.get("/api/locations", headers=h).json() if l["code"] == code)


def test_default_layout(client, admin):
    locs = client.get("/api/locations", headers=admin).json()
    assert len(locs) == 20
    assert {l["rack_row"] for l in locs} == {1, 2, 3, 4}
    assert len({l["code"] for l in locs}) == 20
    statuses = {l["status"] for l in locs}
    assert statuses <= {"empty", "occupied", "reserved", "error"}
    assert "empty" in statuses and "occupied" in statuses


def test_create_product_with_location_and_stock(client, admin):
    empty = next(l for l in client.get("/api/locations", headers=admin).json() if l["status"] == "empty")
    r = client.post("/api/products", headers=admin, json={
        "sku": "NEU-001", "name": "Neuer Artikel", "description": "Test", "price": 9.99,
        "location_id": empty["id"], "initial_stock": 7,
    })
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["stock_total"] == 7 and p["stock_available"] == 7
    assert p["locations"][0]["code"] == empty["code"]
    assert _loc(client, admin, empty["code"])["status"] == "occupied"
    assert client.post("/api/products", headers=admin, json={"sku": "NEU-001", "name": "x", "price": 1}).status_code == 409


def test_create_location_and_assign_stock(client, admin):
    r = client.post("/api/locations", headers=admin, json={"rack_row": 5, "slot": 1, "capacity": 30})
    assert r.status_code == 201, r.text
    loc = r.json()
    assert loc["code"] == "R5-S01" and loc["status"] == "empty"
    prod = client.get("/api/products", headers=admin).json()[0]
    r = client.put(f"/api/locations/{loc['id']}/stock", headers=admin, json={"product_id": prod["id"], "quantity": 12})
    assert r.status_code == 200 and r.json()["status"] == "occupied"
    assert client.put(f"/api/locations/{loc['id']}/stock", headers=admin, json={"product_id": prod["id"], "quantity": 31}).status_code == 422
    assert client.post("/api/locations", headers=admin, json={"rack_row": 5, "slot": 1}).status_code == 409


def test_block_location_sets_error(client, admin):
    loc = _loc(client, admin, "R1-S01")
    r = client.patch(f"/api/locations/{loc['id']}", headers=admin, json={"is_blocked": True})
    assert r.json()["status"] == "error"
    r = client.patch(f"/api/locations/{loc['id']}", headers=admin, json={"is_blocked": False})
    assert r.json()["status"] == "occupied"


def test_image_upload_validates_type(client, admin):
    prod = client.get("/api/products", headers=admin).json()[0]
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 64
    r = client.post(f"/api/products/{prod['id']}/image", headers=admin, files={"file": ("a.png", png, "image/png")})
    assert r.status_code == 200 and r.json()["image_url"].endswith(".png")
    r = client.post(f"/api/products/{prod['id']}/image", headers=admin, files={"file": ("a.png", b"<script>", "image/png")})
    assert r.status_code == 415


def test_device_admin_token_shown_once(client, admin):
    stations = client.get("/api/stations", headers=admin).json()
    packing = next(s for s in stations if s["type"] == "packing")
    r = client.post("/api/devices", headers=admin, json={"device_id": "packing-station-02", "name": "Zweites Gerät", "station_id": packing["id"]})
    assert r.status_code == 201
    token = r.json()["token"]
    assert token.startswith("wfd_")
    listed = client.get("/api/devices", headers=admin).json()
    assert all("token" not in d for d in listed)
    # Token funktioniert
    r = client.post("/api/device/events", headers={"X-Device-Token": token},
                    json={"device_id": "packing-station-02", "station_id": "packing-01", "event": "device.heartbeat"})
    assert r.status_code == 200

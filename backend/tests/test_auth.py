from tests.conftest import login


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["database"] == "ok"


def test_login_and_me(client, admin):
    r = client.get("/api/auth/me", headers=admin)
    assert r.status_code == 200
    assert r.json()["role"] == "admin"


def test_wrong_password(client):
    r = client.post("/api/auth/login", json={"email": "admin@test.local", "password": "falsch"})
    assert r.status_code == 401


def test_protected_endpoints_require_auth(client):
    for path in ("/api/products", "/api/orders", "/api/dashboard", "/api/warehouse/state", "/api/devices"):
        assert client.get(path).status_code == 401, path


def test_employee_cannot_use_admin_endpoints(client, employee):
    r = client.post("/api/products", headers=employee, json={"sku": "X-1", "name": "X", "price": 1})
    assert r.status_code == 403
    assert client.get("/api/devices", headers=employee).status_code == 403
    assert client.get("/api/users", headers=employee).status_code == 403


def test_password_is_hashed(client, employee):
    from sqlalchemy import select

    from app import models as m
    from app.db import SessionLocal

    with SessionLocal() as db:
        u = db.scalars(select(m.User).where(m.User.email == "mia@test.local")).one()
        assert u.password_hash.startswith("$2") and "employee-pass-1" not in u.password_hash


def test_last_admin_cannot_be_demoted(client, admin):
    me = client.get("/api/auth/me", headers=admin).json()
    r = client.patch(f"/api/users/{me['id']}", headers=admin, json={"role": "employee"})
    assert r.status_code == 409


def test_invalid_input_rejected(client, admin):
    r = client.post("/api/products", headers=admin, json={"sku": "bad sku!", "name": "", "price": -1})
    assert r.status_code == 422
    assert "Ungültige Eingabe" in r.json()["detail"]


def test_inactive_user_cannot_login(client, admin, employee):
    users = client.get("/api/users", headers=admin).json()
    mia = next(u for u in users if u["email"] == "mia@test.local")
    assert client.patch(f"/api/users/{mia['id']}", headers=admin, json={"is_active": False}).status_code == 200
    r = client.post("/api/auth/login", json={"email": "mia@test.local", "password": "employee-pass-1"})
    assert r.status_code == 401
    assert client.get("/api/auth/me", headers=employee).status_code == 401
    _ = login  # noqa


def test_change_own_password(client, employee):
    r = client.post("/api/auth/password", headers=employee, json={"current_password": "falsch", "new_password": "neues-passwort-1"})
    assert r.status_code == 400
    r = client.post("/api/auth/password", headers=employee, json={"current_password": "employee-pass-1", "new_password": "neues-passwort-1"})
    assert r.status_code == 204
    assert client.post("/api/auth/login", json={"email": "mia@test.local", "password": "neues-passwort-1"}).status_code == 200

import os
import tempfile
from datetime import timedelta

_tmp = tempfile.mkdtemp(prefix="wareflow-test-")
os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", f"sqlite:///{_tmp}/test.db"))
os.environ["ENVIRONMENT"] = "test"
os.environ["SIMULATION_ENABLED"] = "false"
os.environ["MEDIA_DIR"] = f"{_tmp}/media"
os.environ["ADMIN_EMAIL"] = "admin@test.local"
os.environ["ADMIN_PASSWORD"] = "admin-test-password"
os.environ["ESP32_DEVICE_ID"] = "packing-station-01"
os.environ["ESP32_DEVICE_TOKEN"] = "test-device-token-0123456789abcdef"
os.environ["SEED_DEMO_DATA"] = "true"
os.environ["SECRET_KEY"] = "test-secret-key-test-secret-key-0123456789"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import models as m  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.services.simulation import SimulationEngine  # noqa: E402

DEVICE_TOKEN = os.environ["ESP32_DEVICE_TOKEN"]


@pytest.fixture()
def client():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with TestClient(app) as c:
        yield c


def login(client, email="admin@test.local", password="admin-test-password") -> dict:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture()
def admin(client):
    return login(client)


@pytest.fixture()
def employee(client, admin):
    r = client.post("/api/users", headers=admin, json={"email": "mia@test.local", "name": "Mia", "password": "employee-pass-1", "role": "employee"})
    assert r.status_code == 201, r.text
    return login(client, "mia@test.local", "employee-pass-1")


class Sim:
    """Treibt die Prozess-Engine deterministisch mit simulierter Zeit."""

    def __init__(self):
        self.engine = SimulationEngine()
        self.now = m.utcnow()

    def step(self, seconds: float = 0.5) -> None:
        self.now += timedelta(seconds=seconds)
        db = SessionLocal()
        try:
            self.engine.tick(db, self.now)
        finally:
            db.close()

    def run_until(self, predicate, max_seconds: float = 600, step: float = 0.5) -> None:
        elapsed = 0.0
        while elapsed < max_seconds:
            self.step(step)
            elapsed += step
            if predicate():
                return
        raise AssertionError("Bedingung in der Simulation nicht erreicht")


@pytest.fixture()
def sim(client, monkeypatch):
    """Kontrollierte Uhr: Backend-Services und Engine sehen dieselbe simulierte Zeit."""
    s = Sim()
    monkeypatch.setattr(m, "utcnow", lambda: s.now)
    return s


def device_headers(token: str = DEVICE_TOKEN) -> dict:
    return {"Authorization": f"Bearer {token}"}


def esp_event(event_id: str | None = "evt-1", station: str = "packing-01", event: str = "packing.confirmed") -> dict:
    body = {"device_id": "packing-station-01", "station_id": station, "event": event, "source": "esp32"}
    if event_id:
        body["event_id"] = event_id
    return body

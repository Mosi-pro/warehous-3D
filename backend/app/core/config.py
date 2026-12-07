"""Zentrale Konfiguration. Sämtliche Werte kommen aus Umgebungsvariablen (.env)."""
from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "WAREFLOW"
    environment: str = Field(default="production", description="development | production | test")
    log_level: str = "INFO"

    database_url: str = "postgresql+psycopg://wareflow:wareflow@db:5432/wareflow"

    # Sicherheit
    secret_key: str = Field(default="", description="JWT-Signaturschlüssel, mind. 32 Zeichen")
    access_token_expire_minutes: int = 60 * 12
    cors_origins: str = ""

    # Erstes Administratorkonto (wird nur angelegt, wenn noch kein Admin existiert)
    admin_email: str = ""
    admin_password: str = ""
    admin_name: str = "Administrator"

    # Gerät für die Standard-Packstation (optional, Token wird gehasht gespeichert)
    esp32_device_id: str = "packing-station-01"
    esp32_device_token: str = ""

    # Demo-/Testdaten beim ersten Start anlegen
    seed_demo_data: bool = True

    # Lager-Standardlayout (nur für die Erstbefüllung)
    warehouse_rows: int = 4
    warehouse_slots_per_row: int = 5
    warehouse_slot_capacity: int = 50

    # Simulation
    simulation_enabled: bool = True
    simulation_tick_ms: int = 200
    vehicle_count: int = 2
    vehicle_speed: float = 2.5  # m/s
    conveyor_speed: float = 1.2  # m/s
    load_seconds: float = 2.5
    unload_seconds: float = 2.0
    conveyor_place_seconds: float = 1.5

    # Packstation: virtueller Bestätigungsknopf (nur Entwicklung)
    dev_virtual_confirm: bool = False

    # Geräte gelten als verbunden, wenn sie sich in diesem Zeitraum gemeldet haben
    device_online_seconds: int = 45

    media_dir: str = "/data/media"
    max_upload_bytes: int = 2 * 1024 * 1024

    @field_validator("secret_key")
    @classmethod
    def _secret_len(cls, v: str) -> str:
        if v and len(v) < 32:
            raise ValueError("SECRET_KEY muss mindestens 32 Zeichen lang sein")
        return v

    @property
    def is_dev(self) -> bool:
        return self.environment in ("development", "test")

    @property
    def virtual_confirm_enabled(self) -> bool:
        return self.dev_virtual_confirm or self.is_dev

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if not s.secret_key:
        if s.environment == "production":
            raise RuntimeError("SECRET_KEY ist nicht gesetzt. Bitte in .env konfigurieren (siehe .env.example).")
        # Entwicklung/Test: zufälliger, flüchtiger Schlüssel – niemals fest im Code
        import secrets

        s.secret_key = secrets.token_urlsafe(48)
    return s

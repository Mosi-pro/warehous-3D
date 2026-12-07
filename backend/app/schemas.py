"""Pydantic-Schemas für Ein- und Ausgaben der API."""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

SKU_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9\-_.]{1,63}$"
# Bewusst tolerant (auch interne Domains wie firma.local), aber strukturell geprüft
Email = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]


# ---------- Auth / Benutzer ----------
class LoginIn(BaseModel):
    email: Email
    password: str = Field(min_length=1, max_length=200)


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=10, max_length=200)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    email: str
    name: str
    role: str
    is_active: bool
    created_at: datetime


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class UserCreate(BaseModel):
    email: Email
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=10, max_length=200)
    role: Literal["admin", "employee"] = "employee"


class UserUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    password: str | None = Field(default=None, min_length=10, max_length=200)
    role: Literal["admin", "employee"] | None = None
    is_active: bool | None = None


# ---------- Produkte ----------
class ProductCreate(BaseModel):
    sku: str = Field(pattern=SKU_PATTERN)
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=5000)
    price: float = Field(ge=0, le=1_000_000)
    location_id: int | None = Field(default=None, description="Lagerplatz für den Anfangsbestand")
    initial_stock: int = Field(default=0, ge=0, le=100_000)


class ProductUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    price: float | None = Field(default=None, ge=0, le=1_000_000)
    is_active: bool | None = None


class ProductLocationOut(BaseModel):
    location_id: int
    code: str
    quantity: int
    reserved_quantity: int


class ProductOut(BaseModel):
    id: int
    sku: str
    name: str
    description: str
    price: float
    image_url: str | None
    is_active: bool
    stock_total: int
    stock_reserved: int
    stock_available: int
    locations: list[ProductLocationOut]


# ---------- Lagerplätze ----------
class LocationCreate(BaseModel):
    rack_row: int = Field(ge=1, le=99)
    slot: int = Field(ge=1, le=99)
    level: int = Field(default=1, ge=1, le=6)
    capacity: int = Field(default=50, ge=1, le=100_000)
    x: float | None = Field(default=None, ge=-200, le=200)
    z: float | None = Field(default=None, ge=-200, le=200)
    note: str = Field(default="", max_length=255)


class LocationUpdate(BaseModel):
    capacity: int | None = Field(default=None, ge=1, le=100_000)
    is_blocked: bool | None = None
    note: str | None = Field(default=None, max_length=255)


class StockAssign(BaseModel):
    product_id: int
    quantity: int = Field(ge=0, le=100_000, description="Neuer physischer Bestand am Platz")


class LocationProductOut(BaseModel):
    id: int
    sku: str
    name: str
    image_url: str | None
    price: float


class LocationOut(BaseModel):
    id: int
    code: str
    rack_row: int
    slot: int
    level: int
    x: float
    y: float
    z: float
    capacity: int
    status: str
    is_blocked: bool
    note: str
    quantity: int
    reserved_quantity: int
    product: LocationProductOut | None


# ---------- Stationen / Fahrzeuge ----------
class StationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    code: str
    name: str
    type: str
    x: float
    y: float
    z: float
    is_active: bool


class VehicleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    code: str
    name: str
    status: str
    x: float
    z: float
    home_x: float
    home_z: float


# ---------- Aufträge ----------
class OrderItemIn(BaseModel):
    product_id: int
    quantity: int = Field(ge=1, le=1000)


class OrderCreate(BaseModel):
    items: list[OrderItemIn] = Field(min_length=1, max_length=50)
    note: str = Field(default="", max_length=500)

    @field_validator("items")
    @classmethod
    def _merge_duplicates(cls, items: list[OrderItemIn]) -> list[OrderItemIn]:
        merged: dict[int, int] = {}
        for it in items:
            merged[it.product_id] = merged.get(it.product_id, 0) + it.quantity
        return [OrderItemIn(product_id=p, quantity=q) for p, q in merged.items()]


class TaskOut(BaseModel):
    id: int
    order_id: int
    order_number: str
    type: str
    status: str
    phase: str | None
    location_id: int | None
    location_code: str | None
    station_id: int | None
    vehicle_id: int | None
    quantity: int
    product_sku: str | None
    product_name: str | None
    route: list[list[float]]
    phase_started_at: datetime | None
    phase_duration_ms: int
    delivered_at: datetime | None
    created_at: datetime
    completed_at: datetime | None


class OrderItemOut(BaseModel):
    id: int
    product_id: int
    sku: str
    name: str
    quantity: int
    unit_price: float
    image_url: str | None
    location_codes: list[str]


class OrderOut(BaseModel):
    id: int
    order_number: str
    status: str
    fulfillment: str | None
    user_id: int
    user_name: str
    packing_station_id: int | None
    packing_station_code: str | None
    total_amount: float
    note: str
    created_at: datetime
    updated_at: datetime
    arrived_at: datetime | None
    packed_at: datetime | None
    completed_at: datetime | None
    items: list[OrderItemOut]
    tasks: list[TaskOut]


class HistoryOut(BaseModel):
    id: int
    from_status: str | None
    to_status: str
    event: str
    message: str
    actor_type: str
    actor_name: str | None
    created_at: datetime


class OrderDetailOut(OrderOut):
    history: list[HistoryOut]


class CheckoutAction(BaseModel):
    action: Literal["sold", "picked_up", "prepare_shipping", "shipped"]
    note: str = Field(default="", max_length=500)


# ---------- Geräte ----------
class DeviceEventIn(BaseModel):
    device_id: str = Field(min_length=1, max_length=64)
    station_id: str = Field(min_length=1, max_length=64)
    event: str = Field(min_length=1, max_length=64, pattern=r"^[a-z0-9_.]+$")
    source: str = Field(default="esp32", max_length=32)
    event_id: str | None = Field(default=None, min_length=1, max_length=80, pattern=r"^[A-Za-z0-9\-_.:]+$")
    firmware: str | None = Field(default=None, max_length=64)
    timestamp_ms: int | None = None


class DeviceEventResult(BaseModel):
    status: Literal["accepted", "rejected", "duplicate", "ignored"]
    event: str
    message: str
    order_number: str | None = None
    order_status: str | None = None


class DeviceCreate(BaseModel):
    device_id: str = Field(min_length=3, max_length=64, pattern=r"^[A-Za-z0-9\-_.]+$")
    name: str = Field(min_length=1, max_length=120)
    station_id: int | None = None


class DeviceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    station_id: int | None = None
    is_active: bool | None = None


class DeviceOut(BaseModel):
    id: int
    device_id: str
    name: str
    station_id: int | None
    station_code: str | None
    is_active: bool
    online: bool
    last_seen_at: datetime | None
    last_ip: str | None
    firmware: str | None
    created_at: datetime


class DeviceWithToken(DeviceOut):
    token: str


class DeviceEventOut(BaseModel):
    id: int
    device_id: str
    event_uid: str
    event: str
    station_code: str
    result: str
    message: str
    order_id: int | None
    received_at: datetime

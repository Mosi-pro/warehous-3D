from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.security import generate_device_token, hash_device_token
from ..db import get_db
from ..services import devices as svc
from ..services.orders import current_station_order
from ..services.realtime import emit
from ..services.serializers import device_event_out, device_out
from .deps import client_ip, require_admin

router = APIRouter(tags=["Geräte (ESP32)"])


def _token(authorization: str | None, x_device_token: str | None) -> str | None:
    if x_device_token:
        return x_device_token.strip()
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


@router.post(
    "/api/device/events",
    response_model=s.DeviceEventResult,
    summary="Geräte-Event empfangen (ESP32)",
    description="Authentifizierung per `Authorization: Bearer <device-token>` oder `X-Device-Token`. "
    "`packing.confirmed` bestätigt den aktuell an der Station wartenden Auftrag – das Gerät kann keinen Auftrag vorgeben. "
    "Antworten: 200 verarbeitet/Duplikat, 409 kein passender Auftrag (nicht wiederholen), 401/403 Authentifizierung.",
)
def device_event(
    data: s.DeviceEventIn,
    request: Request,
    authorization: str | None = Header(default=None),
    x_device_token: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    dev = svc.authenticate_device(db, _token(authorization, x_device_token))
    code, result = svc.handle_event(db, dev, data, client_ip(request))
    return JSONResponse(status_code=code, content=result.model_dump(mode="json"))


class StationStateOut(BaseModel):
    station_id: str
    waiting_order: str | None
    items: int


@router.get("/api/device/station-state", response_model=StationStateOut, summary="Wartet ein Auftrag an meiner Station? (für Status-LED)")
def station_state(
    request: Request,
    authorization: str | None = Header(default=None),
    x_device_token: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    dev = svc.authenticate_device(db, _token(authorization, x_device_token))
    if dev.station is None:
        raise HTTPException(409, "Gerät ist keiner Station zugeordnet")
    order = current_station_order(db, dev.station)
    svc._touch(db, dev, client_ip(request), None)
    db.commit()
    return StationStateOut(
        station_id=dev.station.code,
        waiting_order=order.order_number if order else None,
        items=sum(i.quantity for i in order.items) if order else 0,
    )


# ---------------- Verwaltung ----------------
admin = APIRouter(prefix="/api/devices", tags=["Geräte (ESP32)"], dependencies=[Depends(require_admin)])


@admin.get("", response_model=list[s.DeviceOut])
def list_devices(db: Session = Depends(get_db)):
    return [device_out(d) for d in db.scalars(select(m.Device).order_by(m.Device.id))]


@admin.post("", response_model=s.DeviceWithToken, status_code=201, summary="Gerät anlegen – Token wird nur einmal angezeigt")
def create_device(data: s.DeviceCreate, db: Session = Depends(get_db)):
    if db.scalars(select(m.Device).where(m.Device.device_id == data.device_id)).first():
        raise HTTPException(409, "device_id existiert bereits")
    if data.station_id is not None and db.get(m.Station, data.station_id) is None:
        raise HTTPException(404, "Station nicht gefunden")
    token = generate_device_token()
    d = m.Device(device_id=data.device_id, name=data.name, station_id=data.station_id, token_hash=hash_device_token(token))
    db.add(d)
    db.flush()
    emit(db, "device", d)
    db.commit()
    return s.DeviceWithToken(**device_out(d).model_dump(), token=token)


@admin.post("/{device_pk}/rotate-token", response_model=s.DeviceWithToken, summary="Neuen Token erzeugen")
def rotate(device_pk: int, db: Session = Depends(get_db)):
    d = db.get(m.Device, device_pk)
    if d is None:
        raise HTTPException(404, "Gerät nicht gefunden")
    token = generate_device_token()
    d.token_hash = hash_device_token(token)
    db.commit()
    return s.DeviceWithToken(**device_out(d).model_dump(), token=token)


@admin.patch("/{device_pk}", response_model=s.DeviceOut)
def update_device(device_pk: int, data: s.DeviceUpdate, db: Session = Depends(get_db)):
    d = db.get(m.Device, device_pk)
    if d is None:
        raise HTTPException(404, "Gerät nicht gefunden")
    if data.name is not None:
        d.name = data.name
    if "station_id" in data.model_fields_set:
        if data.station_id is not None and db.get(m.Station, data.station_id) is None:
            raise HTTPException(404, "Station nicht gefunden")
        d.station_id = data.station_id
    if data.is_active is not None:
        d.is_active = data.is_active
    db.flush()
    db.refresh(d)
    emit(db, "device", d)
    db.commit()
    return device_out(d)


@admin.get("/events", response_model=list[s.DeviceEventOut], summary="Letzte Geräte-Events")
def events(limit: int = 50, db: Session = Depends(get_db)):
    q = select(m.DeviceEvent).order_by(m.DeviceEvent.id.desc()).limit(min(limit, 200))
    return [device_event_out(e) for e in db.scalars(q)]

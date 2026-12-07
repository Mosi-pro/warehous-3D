"""Verarbeitung von Geräte-Events (ESP32).

Garantien:
* Authentifizierung über individuellen, gehashten Device-Token.
* Gerät darf nur Events für die ihm zugeordnete Station senden.
* Doppelte Events (gleiche event_id, z. B. durch Retry) werden nicht erneut verarbeitet
  (Unique-Constraint device_pk + event_uid).
* Das Gerät bestimmt nie den Auftrag – das Backend wählt den wartenden Auftrag der Station.
"""
from __future__ import annotations

import hashlib
import logging
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.security import device_token_matches
from .errors import DomainError
from .orders import confirm_packing
from .realtime import emit

log = logging.getLogger("wareflow.devices")

HEARTBEAT_EVENTS = {"device.heartbeat", "device.boot"}
SUPPORTED_EVENTS = HEARTBEAT_EVENTS | {"packing.confirmed"}
# Ohne event_id werden Bestätigungen innerhalb dieses Fensters als Doppelauslösung verworfen
NO_ID_DEBOUNCE = timedelta(seconds=2)


def authenticate_device(db: Session, token: str | None) -> m.Device:
    if not token:
        raise DomainError("Device-Token fehlt", 401, "unauthorized")
    # Token-Hash ist eindeutig; Vergleich zusätzlich zeitkonstant
    from ..core.security import hash_device_token

    dev = db.scalars(select(m.Device).where(m.Device.token_hash == hash_device_token(token))).one_or_none()
    if dev is None or not device_token_matches(token, dev.token_hash):
        raise DomainError("Ungültiger Device-Token", 401, "unauthorized")
    if not dev.is_active:
        raise DomainError("Gerät ist deaktiviert", 403, "device_disabled")
    return dev


def _touch(db: Session, dev: m.Device, ip: str | None, firmware: str | None) -> None:
    was_online = dev.last_seen_at is not None
    dev.last_seen_at = m.utcnow()
    if ip:
        dev.last_ip = ip[:64]
    if firmware:
        dev.firmware = firmware[:64]
    emit(db, "device", dev)
    if not was_online:
        log.info("Gerät %s erstmals verbunden", dev.device_id)


def handle_event(db: Session, dev: m.Device, data: s.DeviceEventIn, ip: str | None) -> tuple[int, s.DeviceEventResult]:
    if data.device_id != dev.device_id:
        raise DomainError("device_id passt nicht zum Token", 403, "device_mismatch")
    station = dev.station
    if station is None:
        raise DomainError("Gerät ist keiner Station zugeordnet", 409, "no_station")
    if data.station_id != station.code:
        raise DomainError(f"Gerät ist Station '{station.code}' zugeordnet, nicht '{data.station_id}'", 403, "station_mismatch")
    if data.event not in SUPPORTED_EVENTS:
        raise DomainError(f"Unbekanntes Event '{data.event}'", 422, "unknown_event")

    _touch(db, dev, ip, data.firmware)

    if data.event in HEARTBEAT_EVENTS:
        if data.event == "device.boot":
            log.info("Gerät %s gestartet (Firmware %s, IP %s)", dev.device_id, data.firmware, ip)
        db.commit()
        return 200, s.DeviceEventResult(status="ignored" if data.event == "device.heartbeat" else "accepted", event=data.event, message="ok")

    # --- packing.confirmed ---
    if data.event_id:
        uid = data.event_id
    else:
        last = db.scalars(
            select(m.DeviceEvent)
            .where(m.DeviceEvent.device_pk == dev.id, m.DeviceEvent.event == data.event, m.DeviceEvent.result == "accepted")
            .order_by(m.DeviceEvent.id.desc())
            .limit(1)
        ).first()
        if last is not None and m.utcnow() - m.as_utc(last.received_at) < NO_ID_DEBOUNCE:
            db.commit()
            return 200, s.DeviceEventResult(status="duplicate", event=data.event, message="Doppelauslösung verworfen")
        uid = "auto-" + hashlib.sha256(f"{dev.id}:{m.utcnow().isoformat()}".encode()).hexdigest()[:24]

    existing = db.scalars(select(m.DeviceEvent).where(m.DeviceEvent.device_pk == dev.id, m.DeviceEvent.event_uid == uid)).one_or_none()
    if existing is not None:
        db.commit()
        order_number = None
        if existing.order_id:
            o = db.get(m.Order, existing.order_id)
            order_number = o.order_number if o else None
        return 200, s.DeviceEventResult(
            status="duplicate", event=data.event, message=f"Bereits verarbeitet ({existing.result}): {existing.message}", order_number=order_number
        )

    db.commit()  # last_seen sichern, bevor der fachliche Teil scheitern kann

    ev = m.DeviceEvent(
        device_pk=dev.id,
        event_uid=uid,
        event=data.event,
        station_code=data.station_id,
        payload=data.model_dump(mode="json"),
        result="accepted",
        message="",
    )
    try:
        order = confirm_packing(db, station, actor_type="device", device=dev)
        ev.order_id = order.id
        ev.message = f"Verpackung für {order.order_number} bestätigt"
        db.add(ev)
        db.flush()
        emit(db, "device_event", ev)
        db.commit()
        log.info("ESP32 %s: packing.confirmed -> %s", dev.device_id, order.order_number)
        return 200, s.DeviceEventResult(
            status="accepted", event=data.event, message=ev.message, order_number=order.order_number, order_status=order.status
        )
    except IntegrityError:
        db.rollback()
        return 200, s.DeviceEventResult(status="duplicate", event=data.event, message="Bereits verarbeitet")
    except DomainError as err:
        db.rollback()
        ev = m.DeviceEvent(
            device_pk=dev.id,
            event_uid=uid,
            event=data.event,
            station_code=data.station_id,
            payload=data.model_dump(mode="json"),
            result="rejected",
            message=err.message[:255],
        )
        db.add(ev)
        try:
            db.flush()
            emit(db, "device_event", ev)
            db.commit()
        except IntegrityError:
            db.rollback()
            return 200, s.DeviceEventResult(status="duplicate", event=data.event, message="Bereits verarbeitet")
        log.info("ESP32 %s: packing.confirmed abgelehnt: %s", dev.device_id, err.message)
        return err.status_code, s.DeviceEventResult(status="rejected", event=data.event, message=err.message)

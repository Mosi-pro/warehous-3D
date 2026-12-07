from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.config import get_settings
from ..db import get_db
from ..services import orders as svc
from ..services.serializers import device_out, order_out
from .deps import current_user

router = APIRouter(prefix="/api/stations", tags=["Stationen"])

STATION_STATUS = {
    m.OrderStatus.RESERVED: "waiting_for_product",
    m.OrderStatus.PICKING: "waiting_for_product",
    m.OrderStatus.ARRIVED: "product_arrived",
    m.OrderStatus.AWAITING_PACKING: "packing_pending",
    m.OrderStatus.PACKING_CONFIRMED: "packing_confirmed",
    m.OrderStatus.CONVEYING: "forwarding",
}


class MonitorOut(BaseModel):
    station: s.StationOut
    current: s.OrderOut | None
    current_station_status: str | None
    queue: list[s.OrderOut]
    recent: list[s.OrderOut]
    devices: list[s.DeviceOut]
    virtual_confirm_enabled: bool


def _station(db: Session, code: str) -> m.Station:
    st = db.scalars(select(m.Station).where(m.Station.code == code)).one_or_none()
    if st is None:
        raise HTTPException(404, "Station nicht gefunden")
    return st


@router.get("", response_model=list[s.StationOut])
def list_stations(db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    return list(db.scalars(select(m.Station).order_by(m.Station.id)))


@router.get("/{code}/monitor", response_model=MonitorOut, summary="Daten für den Packstationsmonitor")
def monitor(code: str, db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    st = _station(db, code)
    active = list(
        db.scalars(
            select(m.Order)
            .where(m.Order.packing_station_id == st.id, m.Order.status.in_(list(STATION_STATUS)))
            .order_by(m.Order.id)
        )
    )
    # Priorität: wartet auf Bestätigung > angekommen > bestätigt/Weitertransport > unterwegs
    prio = [
        m.OrderStatus.AWAITING_PACKING, m.OrderStatus.ARRIVED, m.OrderStatus.PACKING_CONFIRMED,
        m.OrderStatus.CONVEYING, m.OrderStatus.PICKING, m.OrderStatus.RESERVED,
    ]
    current = None
    for p in prio:
        cand = [o for o in active if o.status == p]
        if cand:
            current = sorted(cand, key=lambda o: (o.arrived_at or o.created_at, o.id))[0]
            break
    recent = list(
        db.scalars(
            select(m.Order)
            .where(m.Order.packing_station_id == st.id, m.Order.packed_at.is_not(None), m.Order.status.not_in(list(STATION_STATUS)))
            .order_by(m.Order.packed_at.desc())
            .limit(5)
        )
    )
    devices = list(db.scalars(select(m.Device).where(m.Device.station_id == st.id)))
    return MonitorOut(
        station=s.StationOut.model_validate(st),
        current=order_out(current) if current else None,
        current_station_status=STATION_STATUS.get(current.status) if current else None,
        queue=[order_out(o) for o in active if current is None or o.id != current.id],
        recent=[order_out(o) for o in recent],
        devices=[device_out(d) for d in devices],
        virtual_confirm_enabled=get_settings().virtual_confirm_enabled,
    )


@router.post("/{code}/confirm", response_model=s.OrderOut, summary="Virtueller Bestätigungsknopf (nur Entwicklungsmodus)")
def virtual_confirm(code: str, db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    if not get_settings().virtual_confirm_enabled:
        raise HTTPException(403, "Virtueller Bestätigungsknopf ist deaktiviert (nur im Entwicklungsmodus)")
    st = _station(db, code)
    order = svc.confirm_packing(db, st, actor_type="user", user=user)
    db.commit()
    return order_out(order)

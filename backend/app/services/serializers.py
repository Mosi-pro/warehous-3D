"""Wandelt ORM-Objekte in API-/WebSocket-Darstellungen um."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.config import get_settings


def product_out(p: m.Product) -> s.ProductOut:
    inv = [i for i in p.inventory]
    total = sum(i.quantity for i in inv)
    reserved = sum(i.reserved_quantity for i in inv)
    available = sum(i.available for i in inv if not i.location.is_blocked)
    return s.ProductOut(
        id=p.id,
        sku=p.sku,
        name=p.name,
        description=p.description,
        price=float(p.price),
        image_url=p.image_url,
        is_active=p.is_active,
        stock_total=total,
        stock_reserved=reserved,
        stock_available=max(available, 0),
        locations=[
            s.ProductLocationOut(location_id=i.location_id, code=i.location.code, quantity=i.quantity, reserved_quantity=i.reserved_quantity)
            for i in sorted(inv, key=lambda x: x.location.code)
        ],
    )


def location_out(loc: m.WarehouseLocation) -> s.LocationOut:
    inv = loc.inventory
    product = None
    if inv is not None:
        p = inv.product
        product = s.LocationProductOut(id=p.id, sku=p.sku, name=p.name, image_url=p.image_url, price=float(p.price))
    return s.LocationOut(
        id=loc.id,
        code=loc.code,
        rack_row=loc.rack_row,
        slot=loc.slot,
        level=loc.level,
        x=loc.x,
        y=loc.y,
        z=loc.z,
        capacity=loc.capacity,
        status=loc.status,
        is_blocked=loc.is_blocked,
        note=loc.note,
        quantity=inv.quantity if inv else 0,
        reserved_quantity=inv.reserved_quantity if inv else 0,
        product=product,
    )


def task_out(t: m.WarehouseTask) -> s.TaskOut:
    item = t.order_item
    return s.TaskOut(
        id=t.id,
        order_id=t.order_id,
        order_number=t.order.order_number,
        type=t.type,
        status=t.status,
        phase=t.phase,
        location_id=t.location_id,
        location_code=t.location.code if t.location else None,
        station_id=t.station_id,
        vehicle_id=t.vehicle_id,
        quantity=t.quantity,
        product_sku=item.sku if item else None,
        product_name=item.name if item else None,
        route=[list(map(float, p)) for p in (t.route or [])],
        phase_started_at=m.as_utc(t.phase_started_at),
        phase_duration_ms=t.phase_duration_ms,
        delivered_at=m.as_utc(t.delivered_at),
        created_at=m.as_utc(t.created_at),
        completed_at=m.as_utc(t.completed_at),
    )


def order_out(o: m.Order, detail: bool = False) -> s.OrderOut:
    items = []
    for it in o.items:
        codes = sorted({t.location.code for t in o.tasks if t.order_item_id == it.id and t.location is not None})
        items.append(
            s.OrderItemOut(
                id=it.id,
                product_id=it.product_id,
                sku=it.sku,
                name=it.name,
                quantity=it.quantity,
                unit_price=float(it.unit_price),
                image_url=it.product.image_url,
                location_codes=codes,
            )
        )
    data = dict(
        id=o.id,
        order_number=o.order_number,
        status=o.status,
        fulfillment=o.fulfillment,
        user_id=o.user_id,
        user_name=o.user.name,
        packing_station_id=o.packing_station_id,
        packing_station_code=o.packing_station.code if o.packing_station else None,
        total_amount=float(o.total_amount),
        note=o.note,
        created_at=m.as_utc(o.created_at),
        updated_at=m.as_utc(o.updated_at),
        arrived_at=m.as_utc(o.arrived_at),
        packed_at=m.as_utc(o.packed_at),
        completed_at=m.as_utc(o.completed_at),
        items=items,
        tasks=[task_out(t) for t in o.tasks],
    )
    if not detail:
        return s.OrderOut(**data)
    history = [
        s.HistoryOut(
            id=h.id,
            from_status=h.from_status,
            to_status=h.to_status,
            event=h.event,
            message=h.message,
            actor_type=h.actor_type,
            actor_name=(h.user.name if h.user else (h.device.device_id if h.device else None)),
            created_at=m.as_utc(h.created_at),
        )
        for h in o.history
    ]
    return s.OrderDetailOut(**data, history=history)


def device_online(d: m.Device) -> bool:
    last = m.as_utc(d.last_seen_at)
    if last is None or not d.is_active:
        return False
    return m.utcnow() - last <= timedelta(seconds=get_settings().device_online_seconds)


def device_out(d: m.Device) -> s.DeviceOut:
    return s.DeviceOut(
        id=d.id,
        device_id=d.device_id,
        name=d.name,
        station_id=d.station_id,
        station_code=d.station.code if d.station else None,
        is_active=d.is_active,
        online=device_online(d),
        last_seen_at=m.as_utc(d.last_seen_at),
        last_ip=d.last_ip,
        firmware=d.firmware,
        created_at=m.as_utc(d.created_at),
    )


def device_event_out(e: m.DeviceEvent) -> s.DeviceEventOut:
    return s.DeviceEventOut(
        id=e.id,
        device_id=e.device.device_id,
        event_uid=e.event_uid,
        event=e.event,
        station_code=e.station_code,
        result=e.result,
        message=e.message,
        order_id=e.order_id,
        received_at=m.as_utc(e.received_at),
    )


def serialize(db: Session, kind: str, obj) -> dict | None:
    if kind == "order":
        return order_out(obj).model_dump(mode="json")
    if kind == "task":
        return task_out(obj).model_dump(mode="json")
    if kind == "location":
        return location_out(obj).model_dump(mode="json")
    if kind == "product":
        return product_out(obj).model_dump(mode="json")
    if kind == "vehicle":
        return s.VehicleOut.model_validate(obj).model_dump(mode="json")
    if kind == "device":
        return device_out(obj).model_dump(mode="json")
    if kind == "device_event":
        return device_event_out(obj).model_dump(mode="json")
    if kind == "station":
        return s.StationOut.model_validate(obj).model_dump(mode="json")
    return None


def all_products(db: Session, include_inactive: bool = False) -> list[s.ProductOut]:
    q = select(m.Product).order_by(m.Product.sku)
    if not include_inactive:
        q = q.where(m.Product.is_active.is_(True))
    return [product_out(p) for p in db.scalars(q)]

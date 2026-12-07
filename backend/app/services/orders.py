"""Auftragslogik: Anlage, Reservierung, Zustandsübergänge, Abschluss.

Alle Zustandsänderungen eines Auftrags laufen über :func:`transition`, das jeden
Schritt in ``order_history`` protokolliert. Bestandsänderungen erfolgen unter
Zeilensperren (SELECT ... FOR UPDATE) in deterministischer Reihenfolge.
"""
from __future__ import annotations

import logging
import uuid
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.config import get_settings
from . import layout
from .errors import DomainError, NotFound
from .inventory import lock_inventory_at_locations, lock_inventory_for_products, refresh_location
from .realtime import emit

log = logging.getLogger("wareflow.orders")
OS = m.OrderStatus

STATUS_LABELS = {
    OS.RESERVED: "Bestand reserviert",
    OS.PICKING: "Wartet auf Produkt",
    OS.ARRIVED: "Produkt angekommen",
    OS.AWAITING_PACKING: "Verpackung ausstehend",
    OS.PACKING_CONFIRMED: "Verpackung bestätigt",
    OS.CONVEYING: "Weitertransport",
    OS.AT_CHECKOUT: "An Kasse / Versand",
    OS.SHIPPING_PREPARED: "Versand vorbereitet",
    OS.COMPLETED: "Abgeschlossen",
    OS.CANCELLED: "Storniert",
}


def transition(
    db: Session,
    order: m.Order,
    to_status: str,
    event: str,
    message: str = "",
    *,
    actor_type: str = "system",
    user: m.User | None = None,
    device: m.Device | None = None,
) -> None:
    """Setzt den Status (falls abweichend) und schreibt einen Historieneintrag."""
    db.add(
        m.OrderHistory(
            order_id=order.id,
            from_status=order.status,
            to_status=to_status,
            event=event,
            message=message[:500],
            actor_type=actor_type,
            user_id=user.id if user else None,
            device_pk=device.id if device else None,
        )
    )
    if order.status != to_status:
        log.info("Auftrag %s: %s -> %s (%s)", order.order_number, order.status, to_status, event)
    order.status = to_status
    order.updated_at = m.utcnow()
    emit(db, "order", order)


def lock_order(db: Session, order_id: int) -> m.Order:
    order = db.scalars(
        select(m.Order).where(m.Order.id == order_id).with_for_update().execution_options(populate_existing=True)
    ).one_or_none()
    if order is None:
        raise NotFound("Auftrag nicht gefunden")
    return order


def _choose_packing_station(db: Session) -> m.Station | None:
    stations = list(
        db.scalars(
            select(m.Station).where(m.Station.type == m.StationType.PACKING, m.Station.is_active.is_(True)).order_by(m.Station.id)
        )
    )
    if not stations:
        return None
    load = dict(
        db.execute(
            select(m.Order.packing_station_id, func.count())
            .where(m.Order.status.in_(m.ACTIVE_ORDER_STATUSES))
            .group_by(m.Order.packing_station_id)
        ).all()
    )
    return min(stations, key=lambda st: (load.get(st.id, 0), st.id))


def create_order(db: Session, user: m.User, data: s.OrderCreate, idempotency_key: str | None) -> tuple[m.Order, bool]:
    key = (idempotency_key or "").strip() or str(uuid.uuid4())
    if len(key) > 80:
        raise DomainError("Idempotency-Key zu lang (max. 80 Zeichen)", 422, "invalid_key")

    existing = db.scalars(select(m.Order).where(m.Order.user_id == user.id, m.Order.idempotency_key == key)).one_or_none()
    if existing is not None:
        return existing, False

    station = _choose_packing_station(db)
    if station is None:
        raise DomainError("Keine aktive Kommissionierstation konfiguriert", 503, "no_station")

    product_ids = [it.product_id for it in data.items]
    products = {p.id: p for p in db.scalars(select(m.Product).where(m.Product.id.in_(product_ids)))}
    for pid in product_ids:
        p = products.get(pid)
        if p is None or not p.is_active:
            raise DomainError(f"Produkt {pid} ist nicht verfügbar", 422, "invalid_product")

    rows = lock_inventory_for_products(db, product_ids)

    # Allokation: Plätze mit größtem verfügbaren Bestand zuerst (wenige Fahrten)
    allocations: list[tuple[s.OrderItemIn, m.Inventory, int]] = []
    shortages = []
    for item in sorted(data.items, key=lambda i: i.product_id):
        candidates = sorted(
            (r for r in rows if r.product_id == item.product_id and not r.location.is_blocked and r.available > 0),
            key=lambda r: (-r.available, r.location.code),
        )
        need = item.quantity
        for inv in candidates:
            if need <= 0:
                break
            take = min(need, inv.available)
            allocations.append((item, inv, take))
            need -= take
        if need > 0:
            p = products[item.product_id]
            shortages.append({"product_id": p.id, "sku": p.sku, "requested": item.quantity, "available": item.quantity - need})
    if shortages:
        names = ", ".join(f"{x['sku']} (verfügbar {x['available']}, angefragt {x['requested']})" for x in shortages)
        raise DomainError(f"Nicht genügend Bestand: {names}", 409, "insufficient_stock", {"shortages": shortages})

    order = m.Order(
        order_number=f"TMP-{uuid.uuid4().hex[:20]}",
        user_id=user.id,
        status=OS.RESERVED,
        packing_station_id=station.id,
        idempotency_key=key,
        note=data.note,
        total_amount=Decimal("0"),
    )
    db.add(order)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        existing = db.scalars(select(m.Order).where(m.Order.user_id == user.id, m.Order.idempotency_key == key)).one()
        return existing, False
    order.order_number = f"WF-{m.utcnow():%Y%m%d}-{order.id:06d}"

    total = Decimal("0")
    item_rows: dict[int, m.OrderItem] = {}
    for item in data.items:
        p = products[item.product_id]
        oi = m.OrderItem(order=order, product_id=p.id, sku=p.sku, name=p.name, quantity=item.quantity, unit_price=p.price)
        db.add(oi)
        item_rows[p.id] = oi
        total += Decimal(p.price) * item.quantity
    order.total_amount = total
    db.flush()

    parts = []
    for item, inv, qty in allocations:
        inv.reserved_quantity += qty
        task = m.WarehouseTask(
            order_id=order.id,
            order_item_id=item_rows[item.product_id].id,
            type=m.TaskType.PICK,
            status=m.TaskStatus.QUEUED,
            location_id=inv.location_id,
            station_id=station.id,
            quantity=qty,
            route=[],
        )
        db.add(task)
        refresh_location(db, inv.location)
        parts.append(f"{inv.location.code}: {qty}× {products[item.product_id].sku}")
    db.flush()
    for p in products.values():
        emit(db, "product", p)
    for t in order.tasks:
        emit(db, "task", t)

    order.status = None  # type: ignore[assignment]  # erster Historieneintrag ohne Vorgänger
    transition(db, order, OS.RESERVED, "order.created", f"Bestellung {order.order_number} eingegangen", actor_type="user", user=user)
    transition(db, order, OS.RESERVED, "stock.reserved", "Bestand reserviert, Lagerplätze ermittelt – " + "; ".join(parts))
    return order, True


def cancel_order(db: Session, order_id: int, user: m.User, reason: str = "") -> m.Order:
    order = lock_order(db, order_id)
    if user.role != m.Role.ADMIN and order.user_id != user.id:
        raise DomainError("Keine Berechtigung für diesen Auftrag", 403, "forbidden")
    if order.status not in (OS.RESERVED, OS.AWAITING_PACKING):
        raise DomainError(
            f"Stornierung im Status '{STATUS_LABELS.get(order.status, order.status)}' nicht möglich "
            "(nur vor Transportbeginn oder an der Packstation)",
            409,
            "invalid_state",
        )
    tasks = [t for t in order.tasks if t.type == m.TaskType.PICK and t.status != m.TaskStatus.CANCELLED]
    invs = lock_inventory_at_locations(db, [t.location_id for t in tasks if t.location_id])
    for t in tasks:
        inv = invs.get(t.location_id)
        if inv is not None:
            inv.reserved_quantity = max(0, inv.reserved_quantity - t.quantity)
            refresh_location(db, inv.location)
            emit(db, "product", inv.product)
        if t.status == m.TaskStatus.QUEUED:
            t.status = m.TaskStatus.CANCELLED
            t.completed_at = m.utcnow()
            emit(db, "task", t)
    msg = "Auftrag storniert, Reservierung freigegeben"
    if order.status == OS.AWAITING_PACKING:
        msg += ", Ware wird zurückgelagert"
    if reason:
        msg += f" – {reason}"
    transition(db, order, OS.CANCELLED, "order.cancelled", msg, actor_type="user", user=user)
    order.completed_at = m.utcnow()
    return order


def current_station_order(db: Session, station: m.Station, lock: bool = False) -> m.Order | None:
    q = (
        select(m.Order)
        .where(m.Order.packing_station_id == station.id, m.Order.status == OS.AWAITING_PACKING)
        .order_by(m.Order.arrived_at, m.Order.id)
        .limit(1)
    )
    if lock:
        q = q.with_for_update().execution_options(populate_existing=True)
    return db.scalars(q).one_or_none()


def confirm_packing(
    db: Session,
    station: m.Station,
    *,
    actor_type: str,
    user: m.User | None = None,
    device: m.Device | None = None,
) -> m.Order:
    """Bestätigt den Verpackungsschritt für den aktuell wartenden Auftrag der Station.

    Der Aufrufer (ESP32 oder virtueller Knopf) gibt keinen Auftrag vor – das Backend
    bestimmt ihn anhand der Station und validiert den Zustandsübergang.
    """
    if station.type != m.StationType.PACKING:
        raise DomainError("Station ist keine Kommissionierstation", 422, "invalid_station")
    order = current_station_order(db, station, lock=True)
    if order is None:
        pending = db.scalars(
            select(m.Order).where(
                m.Order.packing_station_id == station.id, m.Order.status.in_([OS.RESERVED, OS.PICKING, OS.ARRIVED])
            )
        ).first()
        if pending is not None:
            raise DomainError(
                f"Auftrag {pending.order_number} ist noch nicht vollständig an der Station "
                f"({STATUS_LABELS.get(pending.status, pending.status)})",
                409,
                "not_ready",
            )
        raise DomainError("An dieser Station wartet kein Auftrag auf Bestätigung", 409, "no_waiting_order")

    if order.status != OS.AWAITING_PACKING:  # erneute Prüfung unter Sperre
        raise DomainError("Auftragsstatus hat sich geändert", 409, "invalid_state")

    now = m.utcnow()
    order.packed_at = now
    source = "ESP32-Taster" if actor_type == "device" else "virtuellen Bestätigungsknopf"
    transition(
        db,
        order,
        OS.PACKING_CONFIRMED,
        "packing.confirmed",
        f"Verpackung an {station.name} über {source} bestätigt",
        actor_type=actor_type,
        user=user,
        device=device,
    )
    st = get_settings()
    task = m.WarehouseTask(
        order_id=order.id,
        type=m.TaskType.CONVEY,
        status=m.TaskStatus.ACTIVE,
        phase=m.TaskPhase.PLACING,
        station_id=station.id,
        quantity=sum(i.quantity for i in order.items),
        route=[list(layout.CONVEYOR_START)],
        phase_started_at=now,
        phase_duration_ms=int(st.conveyor_place_seconds * 1000),
        started_at=now,
    )
    db.add(task)
    db.flush()
    emit(db, "task", task)
    return order


def _complete(db: Session, order: m.Order, fulfillment: str, event: str, message: str, user: m.User) -> None:
    tasks = [t for t in order.tasks if t.type == m.TaskType.PICK and t.status != m.TaskStatus.CANCELLED]
    invs = lock_inventory_at_locations(db, [t.location_id for t in tasks if t.location_id])
    parts = []
    for t in tasks:
        inv = invs.get(t.location_id)
        if inv is None:
            raise DomainError(f"Bestandszeile für Lagerplatz {t.location_id} fehlt", 500, "inventory_missing")
        if inv.quantity < t.quantity or inv.reserved_quantity < t.quantity:
            raise DomainError(f"Inkonsistenter Bestand an {inv.location.code}", 500, "inventory_inconsistent")
        inv.quantity -= t.quantity
        inv.reserved_quantity -= t.quantity
        refresh_location(db, inv.location)
        emit(db, "product", inv.product)
        parts.append(f"{inv.location.code} −{t.quantity}")
    order.fulfillment = fulfillment
    order.completed_at = m.utcnow()
    transition(db, order, OS.COMPLETED, event, f"{message}. Bestand gebucht: " + ", ".join(parts), actor_type="user", user=user)


def checkout_action(db: Session, order_id: int, action: str, user: m.User, note: str = "") -> m.Order:
    order = lock_order(db, order_id)
    suffix = f" – {note}" if note else ""
    if action in ("sold", "picked_up", "prepare_shipping"):
        if order.status != OS.AT_CHECKOUT:
            raise DomainError(
                f"Aktion nur an der Kasse möglich (aktueller Status: {STATUS_LABELS.get(order.status, order.status)})",
                409,
                "invalid_state",
            )
    if action == "sold":
        _complete(db, order, m.Fulfillment.SOLD, "checkout.sold", "Als verkauft markiert" + suffix, user)
    elif action == "picked_up":
        _complete(db, order, m.Fulfillment.PICKED_UP, "checkout.picked_up", "Als abgeholt markiert" + suffix, user)
    elif action == "prepare_shipping":
        transition(db, order, OS.SHIPPING_PREPARED, "shipping.prepared", "Versand vorbereitet" + suffix, actor_type="user", user=user)
    elif action == "shipped":
        if order.status != OS.SHIPPING_PREPARED:
            raise DomainError("Versand muss zuerst vorbereitet werden", 409, "invalid_state")
        _complete(db, order, m.Fulfillment.SHIPPED, "shipping.shipped", "Als versendet markiert" + suffix, user)
    else:  # pragma: no cover - durch Schema ausgeschlossen
        raise DomainError("Unbekannte Aktion", 422, "invalid_action")
    return order

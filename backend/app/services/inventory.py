"""Bestandsführung: Lagerplatzstatus und Bestandsbuchungen."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .realtime import emit


def compute_location_status(loc: m.WarehouseLocation) -> str:
    if loc.is_blocked:
        return m.LocationStatus.ERROR
    inv = loc.inventory
    if inv is None or inv.quantity <= 0:
        return m.LocationStatus.EMPTY
    if inv.reserved_quantity > 0:
        return m.LocationStatus.RESERVED
    return m.LocationStatus.OCCUPIED


def refresh_location(db: Session, loc: m.WarehouseLocation) -> None:
    new = compute_location_status(loc)
    if loc.status != new:
        loc.status = new
    emit(db, "location", loc)


def lock_inventory_for_products(db: Session, product_ids: list[int]) -> list[m.Inventory]:
    """Sperrt Bestandszeilen (SELECT ... FOR UPDATE) in deterministischer Reihenfolge."""
    if not product_ids:
        return []
    q = (
        select(m.Inventory)
        .where(m.Inventory.product_id.in_(sorted(set(product_ids))))
        .order_by(m.Inventory.id)
        .with_for_update()
    )
    return list(db.scalars(q))


def lock_inventory_at_locations(db: Session, location_ids: list[int]) -> dict[int, m.Inventory]:
    if not location_ids:
        return {}
    q = (
        select(m.Inventory)
        .where(m.Inventory.location_id.in_(sorted(set(location_ids))))
        .order_by(m.Inventory.id)
        .with_for_update()
    )
    return {inv.location_id: inv for inv in db.scalars(q)}

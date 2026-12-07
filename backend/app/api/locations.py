from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..db import get_db
from ..services import layout
from ..services.inventory import lock_inventory_at_locations, refresh_location
from ..services.realtime import emit
from ..services.serializers import location_out
from .deps import current_user, require_admin

router = APIRouter(prefix="/api/locations", tags=["Lagerplätze"])


@router.get("", response_model=list[s.LocationOut])
def list_locations(db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    q = select(m.WarehouseLocation).order_by(m.WarehouseLocation.rack_row, m.WarehouseLocation.slot, m.WarehouseLocation.level)
    return [location_out(loc) for loc in db.scalars(q)]


@router.get("/{location_id}", response_model=s.LocationOut)
def get_location(location_id: int, db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    loc = db.get(m.WarehouseLocation, location_id)
    if loc is None:
        raise HTTPException(404, "Lagerplatz nicht gefunden")
    return location_out(loc)


@router.post("", response_model=s.LocationOut, status_code=201, dependencies=[Depends(require_admin)])
def create_location(data: s.LocationCreate, db: Session = Depends(get_db)):
    exists = db.scalars(
        select(m.WarehouseLocation).where(
            m.WarehouseLocation.rack_row == data.rack_row, m.WarehouseLocation.slot == data.slot, m.WarehouseLocation.level == data.level
        )
    ).first()
    if exists:
        raise HTTPException(409, f"Lagerplatz {exists.code} existiert bereits")
    x, y, z = layout.location_position(data.rack_row, data.slot, data.level)
    if data.x is not None:
        x = data.x
    if data.z is not None:
        z = data.z
    if abs(x - layout.MAIN_LANE_X) < 2.5:
        raise HTTPException(422, "Position kollidiert mit der Hauptfahrspur – bitte x-Koordinate angeben")
    loc = m.WarehouseLocation(
        code=layout.location_code(data.rack_row, data.slot, data.level),
        rack_row=data.rack_row, slot=data.slot, level=data.level, x=x, y=y, z=z, capacity=data.capacity, note=data.note,
        status=m.LocationStatus.EMPTY,
    )
    db.add(loc)
    db.flush()
    emit(db, "location", loc)
    db.commit()
    return location_out(loc)


@router.patch("/{location_id}", response_model=s.LocationOut, dependencies=[Depends(require_admin)])
def update_location(location_id: int, data: s.LocationUpdate, db: Session = Depends(get_db)):
    loc = db.get(m.WarehouseLocation, location_id)
    if loc is None:
        raise HTTPException(404, "Lagerplatz nicht gefunden")
    if data.capacity is not None:
        if loc.inventory and loc.inventory.quantity > data.capacity:
            raise HTTPException(409, "Kapazität kleiner als aktueller Bestand")
        loc.capacity = data.capacity
    if data.is_blocked is not None:
        loc.is_blocked = data.is_blocked
    if data.note is not None:
        loc.note = data.note
    refresh_location(db, loc)
    if loc.inventory:
        emit(db, "product", loc.inventory.product)
    db.commit()
    return location_out(loc)


@router.put("/{location_id}/stock", response_model=s.LocationOut, dependencies=[Depends(require_admin)], summary="Produkt zuweisen / Bestand setzen")
def set_stock(location_id: int, data: s.StockAssign, db: Session = Depends(get_db)):
    loc = db.get(m.WarehouseLocation, location_id)
    if loc is None:
        raise HTTPException(404, "Lagerplatz nicht gefunden")
    product = db.get(m.Product, data.product_id)
    if product is None:
        raise HTTPException(404, "Produkt nicht gefunden")
    if data.quantity > loc.capacity:
        raise HTTPException(422, f"Menge übersteigt Kapazität ({loc.capacity})")
    inv = lock_inventory_at_locations(db, [loc.id]).get(loc.id)
    old_product = None
    if inv is None:
        inv = m.Inventory(product_id=product.id, location_id=loc.id, quantity=data.quantity, reserved_quantity=0)
        db.add(inv)
    else:
        if inv.product_id != product.id:
            if inv.reserved_quantity > 0 or inv.quantity > 0:
                raise HTTPException(409, f"Lagerplatz enthält noch {inv.product.sku} – zuerst auf 0 setzen")
            old_product = inv.product
            inv.product_id = product.id
        if data.quantity < inv.reserved_quantity:
            raise HTTPException(409, f"Menge kleiner als reservierter Bestand ({inv.reserved_quantity})")
        inv.quantity = data.quantity
    db.flush()
    db.refresh(loc)
    db.refresh(product)
    refresh_location(db, loc)
    emit(db, "product", product)
    if old_product is not None:
        db.refresh(old_product)
        emit(db, "product", old_product)
    db.commit()
    return location_out(loc)


@router.delete("/{location_id}/stock", response_model=s.LocationOut, dependencies=[Depends(require_admin)], summary="Lagerplatz leeren (Zuordnung entfernen)")
def clear_stock(location_id: int, db: Session = Depends(get_db)):
    loc = db.get(m.WarehouseLocation, location_id)
    if loc is None:
        raise HTTPException(404, "Lagerplatz nicht gefunden")
    inv = lock_inventory_at_locations(db, [loc.id]).get(loc.id)
    if inv is not None:
        if inv.reserved_quantity > 0:
            raise HTTPException(409, "Lagerplatz hat reservierten Bestand")
        used = db.scalars(select(m.WarehouseTask).where(m.WarehouseTask.location_id == loc.id).limit(1)).first()
        product = inv.product
        if used is None:
            db.delete(inv)
        else:  # Historie erhalten: Zeile behalten, aber leeren
            inv.quantity = 0
        db.flush()
        db.refresh(loc)
        db.refresh(product)
        emit(db, "product", product)
    refresh_location(db, loc)
    db.commit()
    return location_out(loc)

from decimal import Decimal
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.config import get_settings
from ..db import get_db
from ..services.inventory import refresh_location
from ..services.realtime import emit
from ..services.serializers import all_products, product_out
from .deps import current_user, require_admin

router = APIRouter(prefix="/api/products", tags=["Produkte"])

IMAGE_TYPES = {
    "image/png": (".png", b"\x89PNG"),
    "image/jpeg": (".jpg", b"\xff\xd8\xff"),
    "image/webp": (".webp", b"RIFF"),
}


@router.get("", response_model=list[s.ProductOut], summary="Produktkatalog mit Bestand")
def list_products(include_inactive: bool = False, db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    return all_products(db, include_inactive and user.role == m.Role.ADMIN)


@router.get("/{product_id}", response_model=s.ProductOut)
def get_product(product_id: int, db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    p = db.get(m.Product, product_id)
    if p is None:
        raise HTTPException(404, "Produkt nicht gefunden")
    return product_out(p)


@router.post("", response_model=s.ProductOut, status_code=201, dependencies=[Depends(require_admin)])
def create_product(data: s.ProductCreate, db: Session = Depends(get_db)):
    if db.scalars(select(m.Product).where(m.Product.sku == data.sku)).first():
        raise HTTPException(409, "Artikelnummer existiert bereits")
    p = m.Product(sku=data.sku, name=data.name, description=data.description, price=Decimal(str(data.price)))
    db.add(p)
    db.flush()
    if data.location_id is not None:
        loc = db.get(m.WarehouseLocation, data.location_id)
        if loc is None:
            raise HTTPException(404, "Lagerplatz nicht gefunden")
        if loc.inventory is not None:
            raise HTTPException(409, f"Lagerplatz {loc.code} ist bereits mit {loc.inventory.product.sku} belegt")
        if data.initial_stock > loc.capacity:
            raise HTTPException(422, f"Anfangsbestand übersteigt Kapazität ({loc.capacity})")
        inv = m.Inventory(product_id=p.id, location_id=loc.id, quantity=data.initial_stock, reserved_quantity=0)
        db.add(inv)
        db.flush()
        db.refresh(loc)
        refresh_location(db, loc)
    db.refresh(p)
    emit(db, "product", p)
    db.commit()
    return product_out(p)


@router.patch("/{product_id}", response_model=s.ProductOut, dependencies=[Depends(require_admin)])
def update_product(product_id: int, data: s.ProductUpdate, db: Session = Depends(get_db)):
    p = db.get(m.Product, product_id)
    if p is None:
        raise HTTPException(404, "Produkt nicht gefunden")
    if data.name is not None:
        p.name = data.name
    if data.description is not None:
        p.description = data.description
    if data.price is not None:
        p.price = Decimal(str(data.price))
    if data.is_active is not None:
        p.is_active = data.is_active
    emit(db, "product", p)
    for inv in p.inventory:
        emit(db, "location", inv.location)
    db.commit()
    return product_out(p)


@router.post("/{product_id}/image", response_model=s.ProductOut, dependencies=[Depends(require_admin)], summary="Produktbild hochladen (PNG/JPEG/WebP)")
async def upload_image(product_id: int, file: UploadFile = File(...), db: Session = Depends(get_db)):
    p = db.get(m.Product, product_id)
    if p is None:
        raise HTTPException(404, "Produkt nicht gefunden")
    st = get_settings()
    ctype = (file.content_type or "").lower()
    if ctype not in IMAGE_TYPES:
        raise HTTPException(415, "Nur PNG, JPEG oder WebP erlaubt")
    data = await file.read(st.max_upload_bytes + 1)
    if len(data) > st.max_upload_bytes:
        raise HTTPException(413, "Datei zu groß")
    ext, magic = IMAGE_TYPES[ctype]
    if not data.startswith(magic):
        raise HTTPException(415, "Dateiinhalt passt nicht zum Bildtyp")
    folder = Path(st.media_dir) / "products"
    folder.mkdir(parents=True, exist_ok=True)
    import secrets

    name = f"{p.sku}-{secrets.token_hex(4)}{ext}"
    (folder / name).write_bytes(data)
    p.image_url = f"/media/products/{name}"
    emit(db, "product", p)
    db.commit()
    return product_out(p)

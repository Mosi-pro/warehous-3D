from pathlib import Path

from sqlalchemy import select

from app import models as m
from app.core.config import get_settings
from app.db import SessionLocal
from app.services.seed import upgrade_demo_images


def test_demo_products_use_product_photos(client, admin):
    products = client.get("/api/products", headers=admin).json()
    assert products and all(p["image_url"].endswith(".jpg") for p in products)
    r = client.get(products[0]["image_url"])
    assert r.status_code == 200 and r.content[:3] == b"\xff\xd8\xff"  # JPEG


def test_old_placeholder_images_are_replaced_but_uploads_are_kept(client):
    with SessionLocal() as db:
        a, b = db.scalars(select(m.Product).order_by(m.Product.sku).limit(2)).all()
        a.image_url = f"/media/products/{a.sku}.svg"  # alte Demo-Grafik
        b.image_url = "/media/products/eigenes-bild.png"  # selbst hochgeladen
        db.commit()
        upgrade_demo_images(db, get_settings())
        db.commit()
        db.refresh(a)
        db.refresh(b)
        assert a.image_url == f"/media/products/{a.sku}.jpg"
        assert (Path(get_settings().media_dir) / "products" / f"{a.sku}.jpg").is_file()
        assert b.image_url == "/media/products/eigenes-bild.png"

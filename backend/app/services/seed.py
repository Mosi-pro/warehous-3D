"""Erstbefüllung: Admin, Stationen, Fahrzeuge, Lagerlayout, Gerät und Testdaten.

Alles ist idempotent – bestehende Daten werden nicht überschrieben.
Zugangsdaten stammen ausschließlich aus Umgebungsvariablen.
"""
from __future__ import annotations

import logging
import shutil
from decimal import Decimal
from pathlib import Path
from xml.sax.saxutils import escape

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models as m
from ..core.config import Settings, get_settings
from ..core.security import hash_device_token, hash_password
from . import layout
from .inventory import compute_location_status

log = logging.getLogger("wareflow.seed")

# Studio-Renderings der Demo-Produkte (erzeugt mit tools/product-renders)
PRODUCT_ASSETS = Path(__file__).resolve().parent.parent / "assets" / "products"

DEMO_PRODUCTS = [
    ("WF-1001", "Industrie-Sensor IR-200", "Infrarot-Näherungssensor, 10–30 V DC, IP67, M18-Gewinde.", "49.90", "#22d3ee", "sensor"),
    ("WF-1002", "Servo-Motor SM-12", "Präziser Servomotor, 12 kg·cm Haltemoment, Metallgetriebe.", "89.00", "#f97316", "motor"),
    ("WF-1003", "Kabelbinder-Set 500 Stk.", "UV-beständige Kabelbinder, 200 × 4,8 mm, schwarz.", "12.50", "#a3e635", "bars"),
    ("WF-1004", "LED-Signalsäule 3-fach", "Signalsäule rot/gelb/grün mit Summer, 24 V.", "64.90", "#ef4444", "tower"),
    ("WF-1005", "Hutschienen-Netzteil 24 V / 5 A", "Schaltnetzteil 120 W für DIN-Hutschiene.", "39.90", "#eab308", "box"),
    ("WF-1006", "Schutzhandschuhe Gr. 9 (10 Paar)", "Schnittschutz Level C, Nitril-beschichtet.", "7.90", "#34d399", "bars"),
    ("WF-1007", "Barcode-Scanner BS-40", "2D-Handscanner, USB/Bluetooth, inkl. Ladestation.", "129.00", "#818cf8", "device"),
    ("WF-1008", "Lagerbox Euro 60×40", "Stapelbarer Eurobehälter aus PP, 60 × 40 × 22 cm.", "18.40", "#60a5fa", "box"),
    ("WF-1009", "ESP32-S3 Dev Board", "Mikrocontroller-Board mit WLAN/BLE, 8 MB PSRAM.", "14.90", "#2dd4bf", "chip"),
    ("WF-1010", "Etikettendrucker LP-2", "Thermodirektdrucker für Versandetiketten bis 104 mm.", "219.00", "#f472b6", "device"),
    ("WF-1011", "Stretchfolie 500 mm", "Handstretchfolie 23 µm, 300 m Rolle, transparent.", "21.90", "#94a3b8", "roll"),
    ("WF-1012", "Akkuschrauber AS-18", "18-V-Akkuschrauber, 2 Akkus, 60 Nm, im Koffer.", "149.00", "#fb923c", "motor"),
]

# (Regalreihe, Platz) -> (SKU, Menge). Nicht aufgeführte Plätze bleiben leer.
DEMO_STOCK = {
    (1, 1): ("WF-1001", 24), (1, 2): ("WF-1002", 12), (1, 3): ("WF-1003", 40), (1, 4): ("WF-1009", 30),
    (2, 1): ("WF-1004", 8), (2, 2): ("WF-1005", 16), (2, 4): ("WF-1006", 45),
    (3, 1): ("WF-1007", 6), (3, 2): ("WF-1008", 20), (3, 3): ("WF-1010", 4), (3, 5): ("WF-1001", 10),
    (4, 1): ("WF-1011", 18), (4, 2): ("WF-1012", 5), (4, 4): ("WF-1009", 15),
}

GLYPHS = {
    "sensor": '<rect x="70" y="90" width="120" height="60" rx="14" fill="{c}"/><circle cx="190" cy="120" r="22" fill="#0b1220" stroke="{c}" stroke-width="8"/><rect x="40" y="112" width="34" height="16" fill="{c}" opacity=".6"/>',
    "motor": '<rect x="60" y="80" width="110" height="80" rx="10" fill="{c}"/><rect x="170" y="110" width="40" height="20" rx="4" fill="{c}" opacity=".7"/><g stroke="#0b1220" stroke-width="6"><line x1="85" y1="80" x2="85" y2="160"/><line x1="110" y1="80" x2="110" y2="160"/><line x1="135" y1="80" x2="135" y2="160"/></g>',
    "bars": '<g fill="{c}"><rect x="60" y="70" width="16" height="100" rx="8"/><rect x="90" y="60" width="16" height="120" rx="8"/><rect x="120" y="70" width="16" height="100" rx="8"/><rect x="150" y="60" width="16" height="120" rx="8"/><rect x="180" y="70" width="16" height="100" rx="8"/></g>',
    "tower": '<rect x="105" y="40" width="50" height="36" rx="6" fill="#ef4444"/><rect x="105" y="80" width="50" height="36" rx="6" fill="#eab308"/><rect x="105" y="120" width="50" height="36" rx="6" fill="#22c55e"/><rect x="95" y="160" width="70" height="24" rx="4" fill="#64748b"/>',
    "box": '<path d="M130 50 L200 85 L200 160 L130 195 L60 160 L60 85 Z" fill="{c}"/><path d="M130 50 L200 85 L130 120 L60 85 Z" fill="#ffffff" opacity=".25"/><path d="M130 120 L130 195" stroke="#0b1220" stroke-width="4" opacity=".4"/>',
    "device": '<rect x="70" y="55" width="120" height="130" rx="16" fill="{c}"/><rect x="88" y="75" width="84" height="56" rx="6" fill="#0b1220"/><g fill="#0b1220" opacity=".6"><circle cx="100" cy="155" r="8"/><circle cx="130" cy="155" r="8"/><circle cx="160" cy="155" r="8"/></g>',
    "chip": '<rect x="80" y="70" width="100" height="100" rx="10" fill="{c}"/><rect x="105" y="95" width="50" height="50" rx="4" fill="#0b1220"/><g stroke="{c}" stroke-width="6"><line x1="95" y1="50" x2="95" y2="70"/><line x1="130" y1="50" x2="130" y2="70"/><line x1="165" y1="50" x2="165" y2="70"/><line x1="95" y1="170" x2="95" y2="190"/><line x1="130" y1="170" x2="130" y2="190"/><line x1="165" y1="170" x2="165" y2="190"/></g>',
    "roll": '<ellipse cx="130" cy="70" rx="60" ry="20" fill="{c}"/><rect x="70" y="70" width="120" height="100" fill="{c}" opacity=".75"/><ellipse cx="130" cy="170" rx="60" ry="20" fill="{c}"/><ellipse cx="130" cy="70" rx="18" ry="6" fill="#0b1220"/>',
}


def product_svg(sku: str, name: str, color: str, glyph: str) -> str:
    g = GLYPHS.get(glyph, GLYPHS["box"]).replace("{c}", color)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 260" width="260" height="260">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e293b"/><stop offset="1" stop-color="#0f172a"/></linearGradient>
<radialGradient id="gl" cx=".5" cy=".45" r=".5"><stop offset="0" stop-color="{color}" stop-opacity=".35"/><stop offset="1" stop-color="{color}" stop-opacity="0"/></radialGradient></defs>
<rect width="260" height="260" rx="24" fill="url(#bg)"/><circle cx="130" cy="118" r="110" fill="url(#gl)"/>
{g}
<text x="130" y="232" text-anchor="middle" font-family="Inter,Segoe UI,Arial" font-size="15" font-weight="600" fill="#cbd5e1">{escape(sku)}</text>
<title>{escape(name)}</title></svg>"""


def ensure_admin(db: Session, st: Settings) -> None:
    has_admin = db.scalar(select(func.count()).select_from(m.User).where(m.User.role == m.Role.ADMIN)) or 0
    if has_admin:
        return
    if not st.admin_email:
        log.warning("Kein Administrator vorhanden. ADMIN_EMAIL in .env setzen und neu starten.")
        return
    password = st.admin_password
    if not password:
        # Einmaliges Zufallspasswort – nur im Datenvolume abgelegt, nie im Repository
        import os
        import secrets

        password = secrets.token_urlsafe(14)
        path = Path(st.data_dir) / "initial-admin-password.txt"
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                f.write(f"{st.admin_email}\n{password}\n")
            log.warning("Initiales Admin-Passwort erzeugt: siehe %s (nach erster Anmeldung ändern und Datei löschen)", path)
        except OSError:
            log.warning("Initiales Admin-Passwort für %s: %s (bitte sofort ändern)", st.admin_email, password)
    elif len(password) < 10:
        log.error("ADMIN_PASSWORD muss mindestens 10 Zeichen haben – Admin wurde nicht angelegt.")
        return
    db.add(m.User(email=st.admin_email.lower(), name=st.admin_name, password_hash=hash_password(password), role=m.Role.ADMIN))
    log.info("Administrator %s angelegt", st.admin_email)


def ensure_stations(db: Session) -> None:
    if db.scalar(select(func.count()).select_from(m.Station)):
        return
    db.add_all(
        [
            m.Station(code="packing-01", name="Kommissionierstation 1", type=m.StationType.PACKING, x=layout.PACKING_STATION_POS[0], z=layout.PACKING_STATION_POS[1]),
            m.Station(code="checkout-01", name="Kasse 1", type=m.StationType.CHECKOUT, x=layout.CHECKOUT_POS[0], z=layout.CHECKOUT_POS[1]),
            m.Station(code="shipping-01", name="Versandstation", type=m.StationType.SHIPPING, x=layout.SHIPPING_POS[0], z=layout.SHIPPING_POS[1]),
        ]
    )
    log.info("Stationen angelegt")


def ensure_vehicles(db: Session, st: Settings) -> None:
    count = db.scalar(select(func.count()).select_from(m.Vehicle)) or 0
    for i in range(count, st.vehicle_count):
        hx, hz = layout.vehicle_home(i)
        db.add(m.Vehicle(code=f"FTS-{i + 1}", name=f"Transportwagen {i + 1}", x=hx, z=hz, home_x=hx, home_z=hz))


def ensure_locations(db: Session, st: Settings) -> None:
    if db.scalar(select(func.count()).select_from(m.WarehouseLocation)):
        return
    for r in range(1, st.warehouse_rows + 1):
        for sl in range(1, st.warehouse_slots_per_row + 1):
            x, y, z = layout.location_position(r, sl)
            db.add(m.WarehouseLocation(code=layout.location_code(r, sl), rack_row=r, slot=sl, level=1, x=x, y=y, z=z, capacity=st.warehouse_slot_capacity))
    log.info("%d Lagerplätze angelegt", st.warehouse_rows * st.warehouse_slots_per_row)


def ensure_device(db: Session, st: Settings) -> None:
    if not st.esp32_device_token:
        return
    if len(st.esp32_device_token) < 24:
        log.error("ESP32_DEVICE_TOKEN muss mindestens 24 Zeichen haben – Gerät nicht angelegt.")
        return
    dev = db.scalars(select(m.Device).where(m.Device.device_id == st.esp32_device_id)).one_or_none()
    token_hash = hash_device_token(st.esp32_device_token)
    if dev is None:
        station = db.scalars(select(m.Station).where(m.Station.code == "packing-01")).one_or_none()
        db.add(m.Device(device_id=st.esp32_device_id, name="ESP32-S3 Packstation 1", station_id=station.id if station else None, token_hash=token_hash))
        log.info("Gerät %s angelegt", st.esp32_device_id)
    elif dev.token_hash != token_hash:
        dev.token_hash = token_hash
        log.info("Token für Gerät %s aus Umgebung aktualisiert", st.esp32_device_id)


def _demo_image(media: Path, sku: str, name: str, color: str, glyph: str) -> str:
    photo = PRODUCT_ASSETS / f"{sku}.jpg"
    if photo.is_file():
        shutil.copyfile(photo, media / f"{sku}.jpg")
        return f"/media/products/{sku}.jpg"
    (media / f"{sku}.svg").write_text(product_svg(sku, name, color, glyph), encoding="utf-8")
    return f"/media/products/{sku}.svg"


def upgrade_demo_images(db: Session, st: Settings) -> None:
    """Ersetzt die früheren Platzhalter-Grafiken der Demo-Produkte durch Produktfotos.

    Betroffen sind nur Produkte, deren Bild noch exakt die alte Demo-Grafik ist –
    selbst hochgeladene Bilder bleiben unangetastet.
    """
    demo = {sku: (name, color, glyph) for sku, name, _d, _p, color, glyph in DEMO_PRODUCTS}
    media = Path(st.media_dir) / "products"
    for p in db.scalars(select(m.Product).where(m.Product.sku.in_(demo))):
        if p.image_url != f"/media/products/{p.sku}.svg" or not (PRODUCT_ASSETS / f"{p.sku}.jpg").is_file():
            continue
        try:
            media.mkdir(parents=True, exist_ok=True)
            p.image_url = _demo_image(media, p.sku, *demo[p.sku])
            log.info("Produktfoto für %s aktualisiert", p.sku)
        except OSError as err:
            log.warning("Produktfoto für %s nicht kopiert: %s", p.sku, err)
            return


def ensure_demo_data(db: Session, st: Settings) -> None:
    if not st.seed_demo_data or db.scalar(select(func.count()).select_from(m.Product)):
        return
    media = Path(st.media_dir) / "products"
    try:
        media.mkdir(parents=True, exist_ok=True)
    except OSError as err:
        log.warning("Medienverzeichnis nicht beschreibbar (%s) – Demo-Bilder werden übersprungen", err)
        media = None  # type: ignore[assignment]
    products: dict[str, m.Product] = {}
    for sku, name, desc, price, color, glyph in DEMO_PRODUCTS:
        image_url = None
        if media is not None:
            image_url = _demo_image(media, sku, name, color, glyph)
        p = m.Product(sku=sku, name=name, description=desc, price=Decimal(price), image_url=image_url)
        db.add(p)
        products[sku] = p
    db.flush()
    locs = {(loc.rack_row, loc.slot): loc for loc in db.scalars(select(m.WarehouseLocation).where(m.WarehouseLocation.level == 1))}
    for pos, (sku, qty) in DEMO_STOCK.items():
        loc = locs.get(pos)
        if loc is None:
            continue
        inv = m.Inventory(product_id=products[sku].id, location_id=loc.id, quantity=min(qty, loc.capacity), reserved_quantity=0)
        db.add(inv)
        loc.inventory = inv
        loc.status = compute_location_status(loc)
    log.info("Testdaten angelegt: %d Produkte", len(products))


def bootstrap(db: Session, st: Settings | None = None) -> None:
    st = st or get_settings()
    ensure_admin(db, st)
    ensure_stations(db)
    db.flush()
    ensure_vehicles(db, st)
    ensure_locations(db, st)
    db.flush()
    ensure_device(db, st)
    ensure_demo_data(db, st)
    upgrade_demo_images(db, st)
    db.commit()

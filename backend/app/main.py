"""WAREFLOW – FastAPI-Anwendung."""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from .api import auth, checkout, devices, locations, orders, products, stations, users, warehouse, ws
from .core.config import get_settings
from .core.logging import setup_logging
from .db import SessionLocal, engine
from .services.errors import DomainError
from .services.realtime import hub
from .services.seed import bootstrap
from .services.simulation import SimulationRunner

settings = get_settings()
setup_logging(settings.log_level)
log = logging.getLogger("wareflow")


@asynccontextmanager
async def lifespan(app: FastAPI):
    loop = asyncio.get_running_loop()
    hub.bind(loop)
    background = [asyncio.create_task(hub.run(), name="ws-hub")]
    try:
        Path(settings.media_dir).mkdir(parents=True, exist_ok=True)
    except OSError:
        log.warning("Medienverzeichnis %s nicht anlegbar", settings.media_dir)
    db = SessionLocal()
    try:
        bootstrap(db, settings)
    finally:
        db.close()
    runner = None
    if settings.simulation_enabled:
        runner = SimulationRunner(SessionLocal, settings)
        background.append(asyncio.create_task(runner.run(), name="simulation"))
    log.info("WAREFLOW gestartet (Umgebung: %s)", settings.environment)
    yield
    if runner:
        runner.stop()
    for t in background:
        t.cancel()
    await asyncio.gather(*background, return_exceptions=True)


app = FastAPI(
    title="WAREFLOW API",
    version="1.0.0",
    description="Warehouse-Management und Digital-Twin-Steuerung. Echtzeit-Updates über WebSocket `/api/ws`.",
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

if settings.cors_origin_list:
    app.add_middleware(
        CORSMiddleware, allow_origins=settings.cors_origin_list, allow_credentials=True, allow_methods=["*"], allow_headers=["*"]
    )


@app.exception_handler(DomainError)
async def domain_error_handler(_: Request, exc: DomainError):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.message, "code": exc.code, **exc.details})


@app.exception_handler(RequestValidationError)
async def validation_handler(_: Request, exc: RequestValidationError):
    errors = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    msg = "; ".join(f"{e['field']}: {e['message']}" for e in errors) or "Ungültige Eingabe"
    return JSONResponse(status_code=422, content={"detail": f"Ungültige Eingabe – {msg}", "code": "validation_error", "errors": errors})


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):
    log.exception("Unbehandelter Fehler: %s", exc)
    return JSONResponse(status_code=500, content={"detail": "Interner Serverfehler", "code": "internal_error"})


@app.get("/api/health", tags=["System"], summary="Healthcheck inkl. Datenbank")
def health():
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001
        return JSONResponse(status_code=503, content={"status": "error", "database": "unreachable"})
    return {"status": "ok", "database": "ok", "websocket_clients": len(hub.clients)}


for r in (auth.router, users.router, products.router, locations.router, orders.router, stations.router, checkout.router,
          devices.router, devices.admin, warehouse.router, ws.router):
    app.include_router(r)


class _Media(StaticFiles):
    """Liefert Medien aus; Verzeichnis wird bei Bedarf angelegt."""


_media_path = Path(settings.media_dir)
try:
    _media_path.mkdir(parents=True, exist_ok=True)
    app.mount("/media", _Media(directory=str(_media_path)), name="media")
except OSError:
    log.warning("Medienverzeichnis %s nicht verfügbar – /media deaktiviert", _media_path)

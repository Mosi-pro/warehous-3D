"""Prozess-Engine des Digital Twins.

Die Engine ist die einzige Instanz, die Transportaufträge (warehouse_tasks) zeitlich
fortschreibt. Jede Phase (Fahrt zum Lagerplatz, Aufnahme, Fahrt zur Station,
Entladen, Rückfahrt, Förderband) wird mit Route, Startzeit und Dauer in der
Datenbank gespeichert. Die 3D-Ansicht interpoliert die Bewegung ausschließlich aus
diesen persistierten Werten – es gibt keine davon unabhängige Animation.

Phasenübergänge werden mit der exakten Endzeit der Vorphase gebucht, so dass die
Engine nach einem Neustart verpasste Übergänge deterministisch nachholt.
"""
from __future__ import annotations

import asyncio
import logging
import math
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from .. import models as m
from ..core.config import Settings, get_settings
from . import layout
from .orders import STATUS_LABELS, lock_order, transition
from .realtime import emit

log = logging.getLogger("wareflow.simulation")
OS = m.OrderStatus
TP = m.TaskPhase


def phase_end(t: m.WarehouseTask) -> datetime | None:
    start = m.as_utc(t.phase_started_at)
    if start is None:
        return None
    return start + timedelta(milliseconds=t.phase_duration_ms)


def _travel_ms(route: list[list[float]], speed: float) -> int:
    return max(1, int(math.ceil(layout.route_length(route) / max(speed, 0.01) * 1000)))


class SimulationEngine:
    def __init__(self, settings: Settings | None = None):
        self.settings = settings or get_settings()

    # ------------------------------------------------------------------ helpers
    def _set_phase(self, t: m.WarehouseTask, phase: str, route: list[list[float]], start: datetime, duration_ms: int) -> None:
        t.phase = phase
        t.route = route
        t.phase_started_at = start
        t.phase_duration_ms = duration_ms

    def _vehicle_position(self, v: m.Vehicle, task: m.WarehouseTask | None, now: datetime) -> tuple[float, float]:
        if task is None or not task.route:
            return (v.x, v.z)
        start = m.as_utc(task.phase_started_at)
        if start is None or task.phase_duration_ms <= 0:
            return (task.route[-1][0], task.route[-1][1])
        frac = (now - start).total_seconds() * 1000 / task.phase_duration_ms
        return layout.point_along(task.route, frac)

    # ------------------------------------------------------------------ phases
    def _advance(self, db: Session, t: m.WarehouseTask, order: m.Order) -> None:
        """Schließt die aktuelle Phase ab und startet die nächste (Startzeit = Phasenende)."""
        st = self.settings
        end = phase_end(t)
        assert end is not None
        vehicle = t.vehicle
        if vehicle is not None and t.route:
            vehicle.x, vehicle.z = t.route[-1][0], t.route[-1][1]
            emit(db, "vehicle", vehicle)

        if t.type == m.TaskType.PICK:
            loc = t.location
            assert loc is not None
            acc = layout.access_point(loc.x, loc.z)
            if t.phase == TP.TO_LOCATION:
                self._set_phase(t, TP.LOADING, [list(acc)], end, int(st.load_seconds * 1000))
                transition(db, order, order.status, "vehicle.at_location", f"{vehicle.name if vehicle else 'Wagen'} an Lagerplatz {loc.code} angekommen")
            elif t.phase == TP.LOADING:
                route = layout.plan_route(acc, layout.PACKING_DOCK)
                self._set_phase(t, TP.TO_STATION, route, end, _travel_ms(route, st.vehicle_speed))
                item = t.order_item
                transition(
                    db, order, order.status, "product.loaded",
                    f"{t.quantity}× {item.name if item else 'Produkt'} an {loc.code} aufgenommen, Fahrt zur Kommissionierstation",
                )
            elif t.phase == TP.TO_STATION:
                self._set_phase(t, TP.UNLOADING, [list(layout.PACKING_DOCK)], end, int(st.unload_seconds * 1000))
                db.flush()
                picks = [x for x in order.tasks if x.type == m.TaskType.PICK and x.status != m.TaskStatus.CANCELLED]
                all_there = all(x.delivered_at is not None or x.phase == TP.UNLOADING for x in picks)
                if all_there and order.status == OS.PICKING:
                    order.arrived_at = end
                    transition(db, order, OS.ARRIVED, "product.arrived", "Produkt an der Kommissionierstation angekommen")
            elif t.phase == TP.UNLOADING:
                t.delivered_at = end
                db.flush()
                picks = [x for x in order.tasks if x.type == m.TaskType.PICK and x.status != m.TaskStatus.CANCELLED]
                if all(x.delivered_at is not None for x in picks) and order.status in (OS.PICKING, OS.ARRIVED):
                    if order.arrived_at is None:
                        order.arrived_at = end
                    transition(
                        db, order, OS.AWAITING_PACKING, "packing.pending",
                        "Auftrag auf Packstationsmonitor – Verpackung ausstehend, warte auf ESP32-Bestätigung",
                    )
                home = (vehicle.home_x, vehicle.home_z) if vehicle else layout.PACKING_DOCK
                route = layout.plan_route(layout.PACKING_DOCK, home)
                self._set_phase(t, TP.RETURNING, route, end, _travel_ms(route, st.vehicle_speed))
            elif t.phase == TP.RETURNING:
                self._finish(db, t, end)
        else:  # CONVEY
            if t.phase == TP.PLACING:
                route = layout.conveyor_route()
                self._set_phase(t, TP.CONVEYING, route, end, _travel_ms(route, st.conveyor_speed))
                if order.status == OS.PACKING_CONFIRMED:
                    transition(db, order, OS.CONVEYING, "conveyor.started", "Paket auf Förderband gesetzt – Weitertransport zur Kasse/Versand")
            elif t.phase == TP.CONVEYING:
                self._finish(db, t, end)
                if order.status == OS.CONVEYING:
                    transition(db, order, OS.AT_CHECKOUT, "conveyor.arrived", "Paket an Kasse/Versandstation angekommen")
        emit(db, "task", t)

    def _finish(self, db: Session, t: m.WarehouseTask, at: datetime) -> None:
        t.status = m.TaskStatus.COMPLETED
        t.completed_at = at
        if t.route:
            t.route = [t.route[-1]]
        t.phase_duration_ms = 0
        t.phase_started_at = at
        if t.vehicle is not None:
            t.vehicle.status = m.VehicleStatus.IDLE
            emit(db, "vehicle", t.vehicle)
        emit(db, "task", t)

    def _start_pick(self, db: Session, t: m.WarehouseTask, order: m.Order, v: m.Vehicle, start_pos: tuple[float, float], now: datetime) -> None:
        loc = t.location
        assert loc is not None
        route = layout.plan_route(start_pos, layout.access_point(loc.x, loc.z))
        v.status = m.VehicleStatus.BUSY
        v.x, v.z = start_pos
        t.vehicle_id = v.id
        t.vehicle = v
        t.status = m.TaskStatus.ACTIVE
        t.started_at = now
        self._set_phase(t, TP.TO_LOCATION, route, now, _travel_ms(route, self.settings.vehicle_speed))
        to_status = OS.PICKING if order.status == OS.RESERVED else order.status
        transition(db, order, to_status, "vehicle.dispatched", f"{v.name} fährt zu Lagerplatz {loc.code}")
        emit(db, "task", t)
        emit(db, "vehicle", v)

    # ------------------------------------------------------------------ tick
    def tick(self, db: Session, now: datetime | None = None) -> int:
        """Führt einen Simulationsschritt aus. Gibt die Anzahl der Änderungen zurück."""
        now = now or m.utcnow()
        changes = 0

        # 1) fällige Phasen abschließen (je Auftrag unter Zeilensperre)
        active = list(db.scalars(select(m.WarehouseTask).where(m.WarehouseTask.status == m.TaskStatus.ACTIVE)))
        due_orders = sorted({t.order_id for t in active if (phase_end(t) or now) <= now})
        for oid in due_orders:
            order = lock_order(db, oid)
            tasks = list(
                db.scalars(
                    select(m.WarehouseTask)
                    .where(m.WarehouseTask.order_id == oid, m.WarehouseTask.status == m.TaskStatus.ACTIVE)
                    .order_by(m.WarehouseTask.id)
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            )
            for t in tasks:
                guard = 0
                while t.status == m.TaskStatus.ACTIVE and (end := phase_end(t)) is not None and end <= now and guard < 10:
                    self._advance(db, t, order)
                    changes += 1
                    guard += 1

        # 2) wartende Kommissionieraufträge an freie (oder heimkehrende) Wagen vergeben
        queued = list(
            db.scalars(
                select(m.WarehouseTask)
                .where(m.WarehouseTask.status == m.TaskStatus.QUEUED, m.WarehouseTask.type == m.TaskType.PICK)
                .order_by(m.WarehouseTask.id)
            )
        )
        if queued:
            vehicles = list(db.scalars(select(m.Vehicle).where(m.Vehicle.status != m.VehicleStatus.ERROR).order_by(m.Vehicle.id)))
            for t in queued:
                candidates: list[tuple[float, m.Vehicle, tuple[float, float], m.WarehouseTask | None]] = []
                for v in vehicles:
                    if v.status == m.VehicleStatus.IDLE:
                        pos = (v.x, v.z)
                        candidates.append((0.0, v, pos, None))
                    else:
                        running = db.scalars(
                            select(m.WarehouseTask).where(
                                m.WarehouseTask.vehicle_id == v.id, m.WarehouseTask.status == m.TaskStatus.ACTIVE
                            )
                        ).first()
                        if running is not None and running.phase == TP.RETURNING:
                            pos = self._vehicle_position(v, running, now)
                            candidates.append((0.0, v, pos, running))
                if not candidates:
                    break
                loc = t.location
                target = layout.access_point(loc.x, loc.z) if loc else layout.PACKING_DOCK
                _dist, v, pos, returning = min(
                    ((math.dist(c[2], target), c[1], c[2], c[3]) for c in candidates), key=lambda c: (c[0], c[1].id)
                )
                order = lock_order(db, t.order_id)
                db.refresh(t)
                if t.status != m.TaskStatus.QUEUED or order.status not in (OS.RESERVED, OS.PICKING):
                    continue
                if returning is not None:
                    returning.route = [[round(pos[0], 3), round(pos[1], 3)]]
                    self._finish(db, returning, now)
                self._start_pick(db, t, order, v, pos, now)
                db.flush()  # Folgeabfragen sehen den belegten Wagen
                changes += 1

        db.commit()
        return changes


class SimulationRunner:
    """Führt die Engine periodisch im Hintergrund aus (ein Thread pro Tick)."""

    def __init__(self, session_factory: sessionmaker, settings: Settings | None = None):
        self.session_factory = session_factory
        self.settings = settings or get_settings()
        self.engine = SimulationEngine(self.settings)
        self._stop = asyncio.Event()

    def _tick_once(self) -> int:
        db = self.session_factory()
        try:
            return self.engine.tick(db)
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    async def run(self) -> None:
        interval = self.settings.simulation_tick_ms / 1000
        log.info("Simulation gestartet (Tick %d ms, %d Fahrzeuge)", self.settings.simulation_tick_ms, self.settings.vehicle_count)
        while not self._stop.is_set():
            try:
                await asyncio.to_thread(self._tick_once)
            except Exception:  # noqa: BLE001
                log.exception("Fehler im Simulationsschritt")
            try:
                await asyncio.wait_for(self._stop.wait(), timeout=interval)
            except asyncio.TimeoutError:
                pass

    def stop(self) -> None:
        self._stop.set()


__all__ = ["SimulationEngine", "SimulationRunner", "STATUS_LABELS", "phase_end"]

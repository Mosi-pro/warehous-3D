"""Geometrie des virtuellen Lagers und Wegeplanung der Transportwagen.

Koordinatensystem: x nach rechts, z nach vorne (Richtung Kamera), y nach oben, Einheit Meter.
Die Wagen fahren ausschließlich über Gassen (Manhattan-Routing über die Hauptfahrspur).
"""
from __future__ import annotations

import math

SLOT_SPACING = 4.0
FIRST_SLOT_X = -8.0
FIRST_ROW_Z = 4.0
ROW_SPACING = 5.0
LEVEL_HEIGHT = 1.4
BASE_HEIGHT = 0.35
AISLE_OFFSET = 2.1  # Abstand Regal -> Gassen-Haltepunkt

MAIN_LANE_X = 13.0
PACKING_DOCK = (MAIN_LANE_X, 10.0)
PACKING_STATION_POS = (16.0, 10.0)
CONVEYOR_START = (17.6, 10.0)
CONVEYOR_END = (29.0, 10.0)
CHECKOUT_POS = (30.8, 10.0)
SHIPPING_POS = (30.5, 16.0)


def vehicle_home(index: int) -> tuple[float, float]:
    return (15.8, 13.2 + index * 2.6)


def location_position(rack_row: int, slot: int, level: int = 1) -> tuple[float, float, float]:
    x = FIRST_SLOT_X + (slot - 1) * SLOT_SPACING
    z = FIRST_ROW_Z - (rack_row - 1) * ROW_SPACING
    y = BASE_HEIGHT + (level - 1) * LEVEL_HEIGHT
    return (x, y, z)


def location_code(rack_row: int, slot: int, level: int = 1) -> str:
    return f"R{rack_row}-S{slot:02d}" + (f"-L{level}" if level > 1 else "")


def access_point(x: float, z: float) -> tuple[float, float]:
    """Haltepunkt in der Gasse vor einem Lagerplatz."""
    return (x, z + AISLE_OFFSET)


def _dedupe(points: list[tuple[float, float]]) -> list[list[float]]:
    out: list[list[float]] = []
    for p in points:
        q = [round(p[0], 3), round(p[1], 3)]
        if not out or out[-1] != q:
            out.append(q)
    return out


def plan_route(start: tuple[float, float], goal: tuple[float, float]) -> list[list[float]]:
    sx, sz = start
    gx, gz = goal
    if math.isclose(sx, gx, abs_tol=1e-3) and math.isclose(sz, gz, abs_tol=1e-3):
        return _dedupe([start])
    pts = [start, (MAIN_LANE_X, sz), (MAIN_LANE_X, gz), goal]
    return _dedupe(pts)


def route_length(route: list[list[float]]) -> float:
    return sum(math.dist(route[i], route[i + 1]) for i in range(len(route) - 1))


def point_along(route: list[list[float]], fraction: float) -> tuple[float, float]:
    """Interpolierte Position auf der Route (0..1)."""
    if not route:
        raise ValueError("leere Route")
    if len(route) == 1:
        return (route[0][0], route[0][1])
    fraction = max(0.0, min(1.0, fraction))
    total = route_length(route)
    if total <= 0:
        return (route[-1][0], route[-1][1])
    target = total * fraction
    acc = 0.0
    for i in range(len(route) - 1):
        seg = math.dist(route[i], route[i + 1])
        if acc + seg >= target:
            t = 0 if seg == 0 else (target - acc) / seg
            return (
                route[i][0] + (route[i + 1][0] - route[i][0]) * t,
                route[i][1] + (route[i + 1][1] - route[i][1]) * t,
            )
        acc += seg
    return (route[-1][0], route[-1][1])


def conveyor_route() -> list[list[float]]:
    return _dedupe([CONVEYOR_START, CONVEYOR_END])

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.config import get_settings
from ..db import get_db
from ..services import layout
from ..services.serializers import device_online, device_out, location_out, order_out, task_out
from .deps import current_user

router = APIRouter(prefix="/api", tags=["Lager & Dashboard"])


class LayoutOut(BaseModel):
    main_lane_x: float
    packing_dock: list[float]
    packing_station: list[float]
    conveyor_start: list[float]
    conveyor_end: list[float]
    checkout: list[float]
    shipping: list[float]
    aisle_offset: float
    level_height: float


class WarehouseStateOut(BaseModel):
    server_time: str
    layout: LayoutOut
    locations: list[s.LocationOut]
    vehicles: list[s.VehicleOut]
    stations: list[s.StationOut]
    tasks: list[s.TaskOut]
    orders: list[s.OrderOut]
    devices: list[s.DeviceOut]
    device_online_seconds: int


@router.get("/warehouse/state", response_model=WarehouseStateOut, summary="Vollständiger Zustand für den 3D-Digital-Twin")
def warehouse_state(db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    locs = db.scalars(select(m.WarehouseLocation).order_by(m.WarehouseLocation.rack_row, m.WarehouseLocation.slot))
    tasks = db.scalars(select(m.WarehouseTask).where(m.WarehouseTask.status == m.TaskStatus.ACTIVE).order_by(m.WarehouseTask.id))
    orders = db.scalars(select(m.Order).where(m.Order.status.in_(m.ACTIVE_ORDER_STATUSES)).order_by(m.Order.id))
    return WarehouseStateOut(
        server_time=m.utcnow().isoformat(),
        layout=LayoutOut(
            main_lane_x=layout.MAIN_LANE_X,
            packing_dock=list(layout.PACKING_DOCK),
            packing_station=list(layout.PACKING_STATION_POS),
            conveyor_start=list(layout.CONVEYOR_START),
            conveyor_end=list(layout.CONVEYOR_END),
            checkout=list(layout.CHECKOUT_POS),
            shipping=list(layout.SHIPPING_POS),
            aisle_offset=layout.AISLE_OFFSET,
            level_height=layout.LEVEL_HEIGHT,
        ),
        locations=[location_out(x) for x in locs],
        vehicles=[s.VehicleOut.model_validate(v) for v in db.scalars(select(m.Vehicle).order_by(m.Vehicle.id))],
        stations=[s.StationOut.model_validate(x) for x in db.scalars(select(m.Station).order_by(m.Station.id))],
        tasks=[task_out(t) for t in tasks],
        orders=[order_out(o) for o in orders],
        devices=[device_out(d) for d in db.scalars(select(m.Device).order_by(m.Device.id))],
        device_online_seconds=get_settings().device_online_seconds,
    )


class DashboardOut(BaseModel):
    product_count: int
    active_product_count: int
    location_count: int
    locations_free: int
    locations_by_status: dict[str, int]
    utilization_percent: float
    stock_units: int
    capacity_units: int
    orders_open: int
    orders_in_progress: int
    orders_completed: int
    orders_cancelled: int
    orders_by_status: dict[str, int]
    revenue_completed: float
    vehicles_busy: int
    vehicles_total: int
    devices: list[s.DeviceOut]
    esp32_online: bool
    packing_station: s.StationOut | None
    packing_station_current: str | None
    packing_station_waiting: int
    recent_orders: list[s.OrderOut]


@router.get("/dashboard", response_model=DashboardOut, summary="Kennzahlen für das Dashboard")
def dashboard(db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    by_status = dict(db.execute(select(m.Order.status, func.count()).group_by(m.Order.status)).all())
    loc_status = dict(db.execute(select(m.WarehouseLocation.status, func.count()).group_by(m.WarehouseLocation.status)).all())
    stock_units = db.scalar(select(func.coalesce(func.sum(m.Inventory.quantity), 0))) or 0
    capacity = db.scalar(select(func.coalesce(func.sum(m.WarehouseLocation.capacity), 0))) or 0
    loc_count = sum(loc_status.values())
    occupied_locs = loc_count - loc_status.get(m.LocationStatus.EMPTY, 0) - loc_status.get(m.LocationStatus.ERROR, 0)
    revenue = db.scalar(select(func.coalesce(func.sum(m.Order.total_amount), 0)).where(m.Order.status == m.OrderStatus.COMPLETED)) or 0
    devices = list(db.scalars(select(m.Device).order_by(m.Device.id)))
    station = db.scalars(select(m.Station).where(m.Station.type == m.StationType.PACKING).order_by(m.Station.id)).first()
    current = None
    waiting = 0
    if station:
        waiting_orders = list(
            db.scalars(
                select(m.Order)
                .where(m.Order.packing_station_id == station.id, m.Order.status.in_([m.OrderStatus.ARRIVED, m.OrderStatus.AWAITING_PACKING]))
                .order_by(m.Order.arrived_at, m.Order.id)
            )
        )
        waiting = len(waiting_orders)
        current = waiting_orders[0].order_number if waiting_orders else None
    vehicles = list(db.scalars(select(m.Vehicle)))
    recent = list(db.scalars(select(m.Order).order_by(m.Order.id.desc()).limit(8)))
    in_progress_statuses = [x for x in m.ACTIVE_ORDER_STATUSES if x != m.OrderStatus.RESERVED]
    return DashboardOut(
        product_count=db.scalar(select(func.count()).select_from(m.Product)) or 0,
        active_product_count=db.scalar(select(func.count()).select_from(m.Product).where(m.Product.is_active.is_(True))) or 0,
        location_count=loc_count,
        locations_free=loc_status.get(m.LocationStatus.EMPTY, 0),
        locations_by_status={str(k): v for k, v in loc_status.items()},
        utilization_percent=round(100 * occupied_locs / loc_count, 1) if loc_count else 0.0,
        stock_units=int(stock_units),
        capacity_units=int(capacity),
        orders_open=by_status.get(m.OrderStatus.RESERVED, 0),
        orders_in_progress=sum(by_status.get(x, 0) for x in in_progress_statuses),
        orders_completed=by_status.get(m.OrderStatus.COMPLETED, 0),
        orders_cancelled=by_status.get(m.OrderStatus.CANCELLED, 0),
        orders_by_status={str(k): v for k, v in by_status.items()},
        revenue_completed=float(revenue),
        vehicles_busy=sum(1 for v in vehicles if v.status == m.VehicleStatus.BUSY),
        vehicles_total=len(vehicles),
        devices=[device_out(d) for d in devices],
        esp32_online=any(device_online(d) for d in devices),
        packing_station=s.StationOut.model_validate(station) if station else None,
        packing_station_current=current,
        packing_station_waiting=waiting,
        recent_orders=[order_out(o) for o in recent],
    )


class ConfigOut(BaseModel):
    app_name: str
    environment: str
    virtual_confirm_enabled: bool
    device_online_seconds: int


@router.get("/config", response_model=ConfigOut, tags=["System"], summary="Öffentliche Client-Konfiguration")
def config():
    st = get_settings()
    return ConfigOut(
        app_name=st.app_name, environment=st.environment, virtual_confirm_enabled=st.virtual_confirm_enabled,
        device_online_seconds=st.device_online_seconds,
    )

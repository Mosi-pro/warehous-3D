from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..db import get_db
from ..services import orders as svc
from ..services.serializers import order_out
from .deps import current_user

router = APIRouter(prefix="/api/orders", tags=["Aufträge"])


@router.post(
    "",
    response_model=s.OrderOut,
    status_code=201,
    summary="Bestellung aufgeben",
    description="Prüft und reserviert den Bestand transaktionssicher. Der Header `Idempotency-Key` "
    "verhindert doppelte Bestellungen: Wiederholte Anfragen mit demselben Schlüssel liefern den bestehenden Auftrag (HTTP 200).",
)
def create_order(
    data: s.OrderCreate,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
    user: m.User = Depends(current_user),
):
    order, created = svc.create_order(db, user, data, idempotency_key)
    db.commit()
    if not created:
        response.status_code = 200
    return order_out(order)


@router.get("", response_model=list[s.OrderOut], summary="Aufträge auflisten")
def list_orders(
    scope: str = Query("all", pattern="^(all|mine|active)$"),
    status: str | None = None,
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
    user: m.User = Depends(current_user),
):
    q = select(m.Order).order_by(m.Order.id.desc()).limit(limit)
    if scope == "mine":
        q = q.where(m.Order.user_id == user.id)
    elif scope == "active":
        q = q.where(m.Order.status.in_(m.ACTIVE_ORDER_STATUSES))
    if status:
        q = q.where(m.Order.status.in_(status.split(",")))
    return [order_out(o) for o in db.scalars(q)]


@router.get("/{order_id}", response_model=s.OrderDetailOut, summary="Auftrag mit vollständiger Historie")
def get_order(order_id: int, db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    o = db.get(m.Order, order_id)
    if o is None:
        raise HTTPException(404, "Auftrag nicht gefunden")
    return order_out(o, detail=True)


@router.post("/{order_id}/cancel", response_model=s.OrderOut, summary="Auftrag stornieren")
def cancel(order_id: int, db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    o = svc.cancel_order(db, order_id, user)
    db.commit()
    return order_out(o)

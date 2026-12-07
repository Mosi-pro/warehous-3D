from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..db import get_db
from ..services import orders as svc
from ..services.serializers import order_out
from .deps import current_user

router = APIRouter(prefix="/api/checkout", tags=["Kasse & Versand"])


@router.get("/queue", response_model=list[s.OrderOut], summary="Aufträge an Kasse/Versand und auf dem Förderband")
def queue(db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    q = (
        select(m.Order)
        .where(m.Order.status.in_([m.OrderStatus.PACKING_CONFIRMED, m.OrderStatus.CONVEYING, m.OrderStatus.AT_CHECKOUT, m.OrderStatus.SHIPPING_PREPARED]))
        .order_by(m.Order.id)
    )
    return [order_out(o) for o in db.scalars(q)]


@router.get("/completed", response_model=list[s.OrderOut])
def completed(limit: int = 20, db: Session = Depends(get_db), _: m.User = Depends(current_user)):
    q = select(m.Order).where(m.Order.status == m.OrderStatus.COMPLETED).order_by(m.Order.completed_at.desc()).limit(min(limit, 100))
    return [order_out(o) for o in db.scalars(q)]


@router.post("/orders/{order_id}/action", response_model=s.OrderOut, summary="Verkauf, Abholung oder Versand buchen")
def action(order_id: int, data: s.CheckoutAction, db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    o = svc.checkout_action(db, order_id, data.action, user, data.note)
    db.commit()
    return order_out(o)

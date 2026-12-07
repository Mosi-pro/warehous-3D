from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.security import hash_password
from ..db import get_db
from .deps import require_admin

router = APIRouter(prefix="/api/users", tags=["Benutzer"], dependencies=[Depends(require_admin)])


@router.get("", response_model=list[s.UserOut])
def list_users(db: Session = Depends(get_db)):
    return list(db.scalars(select(m.User).order_by(m.User.id)))


@router.post("", response_model=s.UserOut, status_code=201)
def create_user(data: s.UserCreate, db: Session = Depends(get_db)):
    if db.scalars(select(m.User).where(m.User.email == data.email.lower())).first():
        raise HTTPException(409, "E-Mail ist bereits vergeben")
    u = m.User(email=data.email.lower(), name=data.name, role=data.role, password_hash=hash_password(data.password))
    db.add(u)
    db.commit()
    return u


@router.patch("/{user_id}", response_model=s.UserOut)
def update_user(user_id: int, data: s.UserUpdate, db: Session = Depends(get_db), admin: m.User = Depends(require_admin)):
    u = db.get(m.User, user_id)
    if u is None:
        raise HTTPException(404, "Benutzer nicht gefunden")
    demoting = (data.role == "employee" and u.role == "admin") or (data.is_active is False and u.role == "admin")
    if demoting:
        admins = db.scalar(select(func.count()).select_from(m.User).where(m.User.role == "admin", m.User.is_active.is_(True)))
        if admins <= 1:
            raise HTTPException(409, "Der letzte aktive Administrator kann nicht entfernt werden")
    if data.name is not None:
        u.name = data.name
    if data.password is not None:
        u.password_hash = hash_password(data.password)
    if data.role is not None:
        u.role = data.role
    if data.is_active is not None:
        u.is_active = data.is_active
    db.commit()
    return u

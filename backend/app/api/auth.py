import logging
import time
from collections import defaultdict, deque

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.security import create_access_token, hash_password, verify_password
from ..db import get_db
from .deps import client_ip, current_user

router = APIRouter(prefix="/api/auth", tags=["Auth"])
log = logging.getLogger("wareflow.auth")

# Einfache Brute-Force-Bremse: max. 10 Fehlversuche pro IP in 5 Minuten
_FAILS: dict[str, deque] = defaultdict(deque)
WINDOW, MAX_FAILS = 300, 10


def _limited(ip: str) -> bool:
    q = _FAILS[ip]
    now = time.monotonic()
    while q and now - q[0] > WINDOW:
        q.popleft()
    return len(q) >= MAX_FAILS


@router.post("/login", response_model=s.TokenOut, summary="Anmeldung mit E-Mail und Passwort")
def login(data: s.LoginIn, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request) or "unknown"
    if _limited(ip):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Zu viele Fehlversuche. Bitte später erneut versuchen.")
    user = db.scalars(select(m.User).where(m.User.email == data.email.lower())).one_or_none()
    if user is None or not user.is_active or not verify_password(data.password, user.password_hash):
        _FAILS[ip].append(time.monotonic())
        log.warning("Fehlgeschlagene Anmeldung für %s von %s", data.email, ip)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "E-Mail oder Passwort falsch")
    _FAILS.pop(ip, None)
    return s.TokenOut(access_token=create_access_token(user.id, user.role), user=s.UserOut.model_validate(user))


@router.get("/me", response_model=s.UserOut, summary="Aktueller Benutzer")
def me(user: m.User = Depends(current_user)):
    return user


@router.post("/password", status_code=204, summary="Eigenes Passwort ändern")
def change_password(data: s.PasswordChange, db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Aktuelles Passwort ist falsch")
    user.password_hash = hash_password(data.new_password)
    db.commit()

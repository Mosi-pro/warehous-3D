from __future__ import annotations

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWTError
from sqlalchemy.orm import Session

from .. import models as m
from ..core.security import decode_access_token
from ..db import get_db

bearer = HTTPBearer(auto_error=False)


def user_from_token(db: Session, token: str) -> m.User | None:
    try:
        payload = decode_access_token(token)
        uid = int(payload["sub"])
    except (PyJWTError, KeyError, ValueError):
        return None
    user = db.get(m.User, uid)
    if user is None or not user.is_active:
        return None
    return user


def current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)
) -> m.User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Nicht angemeldet", headers={"WWW-Authenticate": "Bearer"})
    user = user_from_token(db, creds.credentials)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sitzung ungültig oder abgelaufen", headers={"WWW-Authenticate": "Bearer"})
    return user


def require_admin(user: m.User = Depends(current_user)) -> m.User:
    if user.role != m.Role.ADMIN:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Administratorrechte erforderlich")
    return user


def client_ip(request: Request) -> str | None:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else None

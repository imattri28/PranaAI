"""FastAPI dependencies: authentication (users & integrations) and permission enforcement."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .errors import NotAuthenticated, PermissionDenied
from .rbac import PRIVILEGED_ROLES, Grant, Perm, Principal, Role
from .security import constant_time_equals, decode_jwt, parse_api_key, sha256_hex, utcnow

DB = Annotated[Session, Depends(get_db)]


def _bearer(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None
    return None


def load_user_principal(db: Session, user_id: uuid.UUID, *, mfa_verified: bool) -> Principal:
    from ..identity.models import User  # local import keeps core free of module imports at load time

    user = db.get(User, user_id)
    if user is None or user.status != "ACTIVE":
        raise NotAuthenticated("Account is not active")
    grants = [Grant(role=Role(a.role), hospital_id=a.hospital_id, district_id=a.district_id, state_code=a.state_code)
              for a in user.role_assignments]
    return Principal(user_id=user.id, grants=grants, display_name=user.full_name, mfa_verified=mfa_verified)


def _principal_from_token(request: Request, db: Session) -> Principal | None:
    token = _bearer(request)
    if not token or token.startswith("prk_"):
        return None
    claims = decode_jwt(token, "access")
    if claims is None:
        raise NotAuthenticated("Invalid or expired access token", code="TOKEN_INVALID")
    try:
        uid = uuid.UUID(claims["sub"])
    except (KeyError, ValueError):
        raise NotAuthenticated("Invalid access token", code="TOKEN_INVALID") from None
    return load_user_principal(db, uid, mfa_verified=bool(claims.get("mfa")))


def optional_principal(request: Request, db: DB) -> Principal | None:
    p = _principal_from_token(request, db)
    if p is not None:
        _enforce_mfa(request, p)
    return p


def _enforce_mfa(request: Request, p: Principal) -> None:
    if p.mfa_verified or not (p.roles & PRIVILEGED_ROLES):
        return
    s = get_settings()
    if not (s.mfa_required or (p.is_platform_admin() and s.platform_admin_require_mfa)):
        return
    # Allow only the endpoints needed to enrol MFA and to see who you are.
    allowed = ("/api/v1/auth/mfa/", "/api/v1/auth/logout", "/api/v1/me")
    if not request.url.path.startswith(allowed):
        raise PermissionDenied("Multi-factor authentication is required for this account",
                               code="MFA_REQUIRED")


def current_principal(principal: Annotated[Principal | None, Depends(optional_principal)]) -> Principal:
    if principal is None:
        raise NotAuthenticated("Authentication required")
    return principal


CurrentPrincipal = Annotated[Principal, Depends(current_principal)]
OptionalPrincipal = Annotated[Principal | None, Depends(optional_principal)]


def require(*perms: Perm) -> Callable[[Principal], Principal]:
    """Require at least one of ``perms`` somewhere in the principal's grants (scope is checked in services)."""

    def _dep(principal: CurrentPrincipal) -> Principal:
        if not any(principal.has(p) for p in perms):
            raise PermissionDenied("You do not have permission to perform this action")
        return principal

    return _dep


def integration_principal(
    request: Request, db: DB,
    x_api_key: Annotated[str | None, Header(alias="X-Api-Key")] = None,
) -> Principal:
    """Authenticate a hospital integration by its API key (``Authorization: Bearer prk_…`` or ``X-Api-Key``)."""
    from ..integrations.models import IntegrationClient

    raw = x_api_key or _bearer(request) or ""
    prefix = parse_api_key(raw)
    if prefix is None:
        raise NotAuthenticated("A valid integration API key is required", code="API_KEY_INVALID")
    client = db.execute(select(IntegrationClient).where(IntegrationClient.key_prefix == prefix)).scalar_one_or_none()
    if client is None or not constant_time_equals(client.key_hash, sha256_hex(raw)):
        raise NotAuthenticated("A valid integration API key is required", code="API_KEY_INVALID")
    now = utcnow()
    if client.status != "ACTIVE" or (client.expires_at and client.expires_at <= now):
        raise NotAuthenticated("This integration key has been revoked or has expired", code="API_KEY_REVOKED")
    from ..hospitals.models import Hospital

    hospital = db.get(Hospital, client.hospital_id)
    if hospital is None or hospital.verification_status in ("SUSPENDED", "REJECTED") or not hospital.is_active:
        raise PermissionDenied("This hospital is not currently allowed to submit data", code="HOSPITAL_NOT_ACTIVE")
    client.last_used_at = now
    return Principal(user_id=None, kind="INTEGRATION", display_name=client.name,
                     integration_client_id=client.id, integration_hospital_id=client.hospital_id,
                     integration_scopes=frozenset(client.scopes))


IntegrationPrincipal = Annotated[Principal, Depends(integration_principal)]


def require_scope(principal: Principal, scope: str) -> None:
    if scope not in principal.integration_scopes:
        raise PermissionDenied(f"This key lacks the '{scope}' scope", code="SCOPE_MISSING")

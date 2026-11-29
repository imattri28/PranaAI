"""Platform administration: user & role management for authorities/operators, audit log review."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, EmailStr, Field, model_validator
from sqlalchemy import func, or_, select

from ..audit import service as audit
from ..audit.models import AuditLog
from ..core.config import get_settings
from ..core.deps import DB, require
from ..core.errors import NotFound, ValidationFailed
from ..core.rbac import Perm, Principal, Role
from ..geo.models import District
from ..hospitals.models import Hospital
from . import service
from .models import RoleAssignment, User

router = APIRouter(tags=["platform admin"])
UsersAdmin = Annotated[Principal, Depends(require(Perm.PLATFORM_USERS_MANAGE))]
AuditReader = Annotated[Principal, Depends(require(Perm.PLATFORM_AUDIT_READ))]


class UserCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=160)
    role: Literal["DISTRICT_AUTHORITY", "STATE_AUTHORITY", "PLATFORM_ADMIN"]
    district_code: str | None = None
    state_code: str | None = None

    @model_validator(mode="after")
    def _scope(self):
        if self.role == "DISTRICT_AUTHORITY" and not self.district_code:
            raise ValueError("district_code is required for a district authority")
        if self.role == "STATE_AUTHORITY" and not self.state_code:
            raise ValueError("state_code is required for a state authority")
        return self


@router.get("/admin/users", summary="Search users and their roles")
def list_users(principal: UsersAdmin, db: DB, q: str | None = Query(None, max_length=100),
               role: str | None = None, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    stmt = select(User)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.full_name.ilike(like), User.email.ilike(like), User.phone.ilike(like)))
    if role:
        stmt = stmt.where(User.id.in_(select(RoleAssignment.user_id).where(RoleAssignment.role == role,
                                                                           RoleAssignment.revoked_at.is_(None))))
    total = db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one()
    users = db.execute(stmt.order_by(User.created_at.desc()).limit(limit).offset(offset)).scalars().all()
    hosp = {h.id: h.name for h in db.execute(select(Hospital)).scalars()} if users else {}
    dist = {d.id: d.name for d in db.execute(select(District)).scalars()} if users else {}
    return {"total": total, "items": [{
        "id": u.id, "full_name": u.full_name, "email": u.email, "phone": u.phone, "status": u.status,
        "mfa_enabled": u.mfa_enabled, "last_login_at": u.last_login_at, "created_at": u.created_at,
        "roles": [{"id": a.id, "role": a.role, "hospital": hosp.get(a.hospital_id), "district": dist.get(a.district_id),
                   "state_code": a.state_code} for a in u.role_assignments]} for u in users]}


@router.post("/admin/users", status_code=201, summary="Invite an authority or platform operator")
def create_user(body: UserCreate, principal: UsersAdmin, db: DB):
    district_id = None
    if body.role == "DISTRICT_AUTHORITY":
        d = db.execute(select(District).where(District.code == body.district_code)).scalar_one_or_none()
        if d is None:
            raise ValidationFailed("Unknown district", code="DISTRICT_UNKNOWN")
        district_id = d.id
    user, token = service.create_staff_user(db, actor=principal, email=str(body.email), full_name=body.full_name,
                                            role=Role(body.role), district_id=district_id,
                                            state_code=body.state_code if body.role == "STATE_AUTHORITY" else None)
    url = service.send_invite(user, token, get_settings().public_app_url)
    db.commit()
    return {"user_id": user.id, "status": user.status,
            "invite_url": url if get_settings().env in ("development", "test") else None}


@router.delete("/admin/role-assignments/{assignment_id}", status_code=204, summary="Revoke a role")
def revoke(assignment_id: uuid.UUID, principal: UsersAdmin, db: DB):
    ra = db.get(RoleAssignment, assignment_id)
    if ra is None:
        raise NotFound("Role assignment not found")
    if ra.user_id == principal.user_id and ra.role == Role.PLATFORM_ADMIN.value:
        raise ValidationFailed("You cannot revoke your own platform administrator role", code="SELF_REVOKE")
    service.revoke_role(db, principal, assignment_id)
    db.commit()
    return Response(status_code=204)


@router.post("/admin/users/{user_id}/status", summary="Disable or re-enable an account")
def set_status(user_id: uuid.UUID, principal: UsersAdmin, db: DB,
               status: Literal["ACTIVE", "DISABLED"] = Query(...)):
    u = db.get(User, user_id)
    if u is None:
        raise NotFound("User not found")
    if u.id == principal.user_id:
        raise ValidationFailed("You cannot change your own status", code="SELF_STATUS")
    before = u.status
    u.status = status
    if status == "DISABLED":
        from sqlalchemy import update

        from ..core.security import utcnow
        from .models import RefreshToken
        db.execute(update(RefreshToken).where(RefreshToken.user_id == u.id, RefreshToken.revoked_at.is_(None))
                   .values(revoked_at=utcnow()))
    audit.record(db, action="user.status_changed", entity_type="user", entity_id=u.id, principal=principal,
                 before={"status": before}, after={"status": status})
    db.commit()
    return {"id": u.id, "status": u.status}


@router.get("/admin/audit", summary="Audit log (append-only, hash-chained)")
def audit_log(principal: AuditReader, db: DB, action: str | None = Query(None, max_length=80),
              entity_type: str | None = Query(None, max_length=48), hospital_id: uuid.UUID | None = None,
              actor_id: str | None = Query(None, max_length=64), since: datetime | None = None,
              limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    stmt = select(AuditLog)
    if action:
        stmt = stmt.where(AuditLog.action.ilike(f"{action}%"))
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    if hospital_id:
        stmt = stmt.where(AuditLog.hospital_id == hospital_id)
    if actor_id:
        stmt = stmt.where(AuditLog.actor_id == actor_id)
    if since:
        stmt = stmt.where(AuditLog.occurred_at >= since)
    total = db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one()
    rows = db.execute(stmt.order_by(AuditLog.id.desc()).limit(limit).offset(offset)).scalars().all()
    return {"total": total, "items": [{
        "id": r.id, "occurred_at": r.occurred_at, "actor_type": r.actor_type, "actor_id": r.actor_id,
        "action": r.action, "entity_type": r.entity_type, "entity_id": r.entity_id, "hospital_id": r.hospital_id,
        "request_id": r.request_id, "ip": r.ip, "before": r.before, "after": r.after, "meta": r.meta,
        "hash": r.hash} for r in rows]}


@router.get("/admin/audit/verify", summary="Recompute the audit hash chain")
def audit_verify(principal: AuditReader, db: DB):
    ok, broken = audit.verify_chain(db)
    return {"ok": ok, "first_broken_id": broken}

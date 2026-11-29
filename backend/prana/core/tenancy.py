"""Tenant isolation helpers. Every hospital-owned operation goes through ``authorize_hospital``.

Unauthorised access to another tenant returns 404 (not 403) so tenant ids cannot be enumerated.
"""

from __future__ import annotations

import uuid

from sqlalchemy.orm import Session

from .errors import NotFound, PermissionDenied
from .rbac import Perm, Principal


def authorize_hospital(db: Session, principal: Principal, hospital_id: uuid.UUID, perm: Perm):
    from ..hospitals.models import Hospital

    hospital = db.get(Hospital, hospital_id)
    if hospital is None:
        raise NotFound("Hospital not found")
    if principal.kind == "INTEGRATION":
        if principal.integration_hospital_id != hospital_id:
            raise NotFound("Hospital not found")
        return hospital
    if principal.can_on_hospital(perm, hospital_id):
        return hospital
    if principal.has(perm) and perm == Perm.HOSPITAL_VIEW and principal.is_platform_admin():
        return hospital
    # Same-tenant users lacking the specific permission get a 403; everyone else a 404.
    if hospital_id in {g.hospital_id for g in principal.grants if g.hospital_id}:
        raise PermissionDenied("Your role does not allow this action")
    raise NotFound("Hospital not found")

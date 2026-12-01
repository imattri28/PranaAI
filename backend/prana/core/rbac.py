"""Role-based access control with scoped role assignments.

Roles are coarse; permissions are fine-grained. The matrix lives in code (reviewed, versioned, tested)
and role *assignments* (who holds which role, scoped to which hospital/district/state) live in the DB.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from enum import StrEnum


class Role(StrEnum):
    PATIENT = "PATIENT"
    HOSPITAL_ADMIN = "HOSPITAL_ADMIN"
    HOSPITAL_STAFF = "HOSPITAL_STAFF"
    DISTRICT_AUTHORITY = "DISTRICT_AUTHORITY"
    STATE_AUTHORITY = "STATE_AUTHORITY"
    PLATFORM_ADMIN = "PLATFORM_ADMIN"


PRIVILEGED_ROLES = {Role.HOSPITAL_ADMIN, Role.DISTRICT_AUTHORITY, Role.STATE_AUTHORITY, Role.PLATFORM_ADMIN}
HOSPITAL_SCOPED_ROLES = {Role.HOSPITAL_ADMIN, Role.HOSPITAL_STAFF}


class Perm(StrEnum):
    # patient self-service
    PATIENT_SELF = "patient.self"
    REFERRAL_CREATE = "referral.create"
    # hospital tenant
    HOSPITAL_VIEW = "hospital.view"
    HOSPITAL_PROFILE_MANAGE = "hospital.profile.manage"
    HOSPITAL_STAFF_MANAGE = "hospital.staff.manage"
    RESOURCES_UPDATE = "resources.update"
    RESOURCES_CONFIGURE = "resources.configure"
    SERVICES_MANAGE = "services.manage"
    DOCTORS_MANAGE = "doctors.manage"
    SCHEDULES_MANAGE = "schedules.manage"
    SCHEDULES_CONFIRM = "schedules.confirm"
    INTEGRATIONS_MANAGE = "integrations.manage"
    IMPORTS_RUN = "imports.run"
    REFERRALS_RESPOND = "referrals.respond"
    APPOINTMENTS_MANAGE = "appointments.manage"
    ANALYTICS_HOSPITAL = "analytics.hospital"
    # authorities
    ANALYTICS_DISTRICT = "analytics.district"
    ANALYTICS_STATE = "analytics.state"
    # platform
    PLATFORM_HOSPITALS_VERIFY = "platform.hospitals.verify"
    PLATFORM_HOSPITALS_CREATE = "platform.hospitals.create"
    PLATFORM_USERS_MANAGE = "platform.users.manage"
    PLATFORM_AUDIT_READ = "platform.audit.read"
    PLATFORM_INTEGRATIONS_VIEW = "platform.integrations.view"


_HOSPITAL_STAFF = {
    Perm.HOSPITAL_VIEW, Perm.RESOURCES_UPDATE, Perm.SCHEDULES_CONFIRM,
    Perm.REFERRALS_RESPOND, Perm.APPOINTMENTS_MANAGE, Perm.ANALYTICS_HOSPITAL,
}

ROLE_PERMISSIONS: dict[Role, frozenset[Perm]] = {
    Role.PATIENT: frozenset({Perm.PATIENT_SELF, Perm.REFERRAL_CREATE}),
    Role.HOSPITAL_STAFF: frozenset(_HOSPITAL_STAFF),
    Role.HOSPITAL_ADMIN: frozenset(_HOSPITAL_STAFF | {
        Perm.HOSPITAL_PROFILE_MANAGE, Perm.HOSPITAL_STAFF_MANAGE, Perm.RESOURCES_CONFIGURE,
        Perm.SERVICES_MANAGE, Perm.DOCTORS_MANAGE, Perm.SCHEDULES_MANAGE, Perm.INTEGRATIONS_MANAGE,
        Perm.IMPORTS_RUN,
    }),
    Role.DISTRICT_AUTHORITY: frozenset({Perm.ANALYTICS_DISTRICT}),
    Role.STATE_AUTHORITY: frozenset({Perm.ANALYTICS_DISTRICT, Perm.ANALYTICS_STATE}),
    Role.PLATFORM_ADMIN: frozenset({
        Perm.PLATFORM_HOSPITALS_VERIFY, Perm.PLATFORM_HOSPITALS_CREATE, Perm.PLATFORM_USERS_MANAGE,
        Perm.PLATFORM_AUDIT_READ, Perm.PLATFORM_INTEGRATIONS_VIEW, Perm.ANALYTICS_DISTRICT,
        Perm.ANALYTICS_STATE, Perm.HOSPITAL_VIEW,
    }),
}


@dataclass(frozen=True)
class Grant:
    role: Role
    hospital_id: uuid.UUID | None = None
    district_id: uuid.UUID | None = None
    state_code: str | None = None


@dataclass
class Principal:
    """The authenticated caller. ``kind`` is USER or INTEGRATION."""

    user_id: uuid.UUID | None
    grants: list[Grant] = field(default_factory=list)
    kind: str = "USER"
    display_name: str = ""
    integration_client_id: uuid.UUID | None = None
    integration_hospital_id: uuid.UUID | None = None
    integration_scopes: frozenset[str] = frozenset()
    mfa_verified: bool = False

    @property
    def roles(self) -> set[Role]:
        return {g.role for g in self.grants}

    def has(self, perm: Perm) -> bool:
        return any(perm in ROLE_PERMISSIONS[g.role] for g in self.grants)

    def is_platform_admin(self) -> bool:
        return Role.PLATFORM_ADMIN in self.roles

    def hospital_ids_with(self, perm: Perm) -> set[uuid.UUID]:
        """Hospitals in which this principal holds ``perm`` through a hospital-scoped role."""
        return {g.hospital_id for g in self.grants
                if g.hospital_id and g.role in HOSPITAL_SCOPED_ROLES and perm in ROLE_PERMISSIONS[g.role]}

    def can_on_hospital(self, perm: Perm, hospital_id: uuid.UUID) -> bool:
        return hospital_id in self.hospital_ids_with(perm)

    def district_ids(self) -> set[uuid.UUID]:
        return {g.district_id for g in self.grants if g.role == Role.DISTRICT_AUTHORITY and g.district_id}

    def state_codes(self) -> set[str]:
        return {g.state_code for g in self.grants if g.role == Role.STATE_AUTHORITY and g.state_code}

    @property
    def actor_label(self) -> str:
        if self.kind == "SYSTEM":
            return "system"
        return f"integration:{self.integration_client_id}" if self.kind == "INTEGRATION" else f"user:{self.user_id}"

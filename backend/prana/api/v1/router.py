"""Aggregates every module router under /api/v1."""

from __future__ import annotations

from fastapi import APIRouter

from ...analytics.router import router as analytics_router
from ...appointments.router import router as appointments_router
from ...doctors.router import router as doctors_router
from ...hospitals.router import router as hospitals_router
from ...identity.admin_router import router as admin_router
from ...identity.router import router as identity_router
from ...integrations.router import router as integrations_router
from ...notifications.router import router as notifications_router
from ...patients.router import router as patients_router
from ...public.router import router as public_router
from ...realtime.router import router as realtime_router
from ...referrals.router import router as referrals_router
from ...resources.router import router as resources_router
from ...triage.router import router as triage_router
from ...triage.speech import router as speech_router
from .health import router as health_router

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health_router)
api_router.include_router(identity_router)
api_router.include_router(hospitals_router)
api_router.include_router(public_router)
api_router.include_router(resources_router)
api_router.include_router(doctors_router)
api_router.include_router(integrations_router)
api_router.include_router(realtime_router)
api_router.include_router(patients_router)
api_router.include_router(triage_router)
api_router.include_router(speech_router)
api_router.include_router(referrals_router)
api_router.include_router(appointments_router)
api_router.include_router(notifications_router)
api_router.include_router(analytics_router)
api_router.include_router(admin_router)

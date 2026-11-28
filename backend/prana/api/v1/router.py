"""Aggregates every module router under /api/v1."""

from __future__ import annotations

from fastapi import APIRouter

from ...hospitals.router import router as hospitals_router
from ...identity.router import router as identity_router
from ...resources.router import router as resources_router
from .health import router as health_router

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health_router)
api_router.include_router(identity_router)
api_router.include_router(hospitals_router)
api_router.include_router(resources_router)

"""Aggregates every module router under /api/v1."""

from __future__ import annotations

from fastapi import APIRouter

from ...identity.router import router as identity_router
from .health import router as health_router

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health_router)
api_router.include_router(identity_router)

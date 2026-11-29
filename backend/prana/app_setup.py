"""Mounts the v1 platform onto the FastAPI application created in ``backend/main.py``."""

from __future__ import annotations

from fastapi import FastAPI

from . import models  # noqa: F401  (register all mappers before first query)
from .api.v1.router import api_router
from .core.config import get_settings
from .core.context import RequestContextMiddleware
from .core.errors import install_error_handlers
from .core.events import inline_dispatcher
from .core.logging import configure_logging


def install_platform(app: FastAPI) -> None:
    settings = get_settings()
    settings.validate_for_environment()
    configure_logging(settings.log_level, settings.log_json)
    install_error_handlers(app)
    app.add_middleware(RequestContextMiddleware)
    app.include_router(api_router)
    # Without Redis there is no separate worker fan-out, so the API process publishes its own outbox.
    inline = settings.inline_dispatch if settings.inline_dispatch is not None else (
        settings.redis_url is None and settings.env != "test")
    if inline:
        inline_dispatcher.start()

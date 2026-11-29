"""Uniform error envelope: {"error": {"code", "message", "details", "request_id"}}."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError

from .context import current_request_id

log = logging.getLogger("prana.errors")


class AppError(Exception):
    status_code = 400
    code = "BAD_REQUEST"

    def __init__(self, message: str, *, code: str | None = None, status_code: int | None = None,
                 details: dict[str, Any] | None = None, headers: dict[str, str] | None = None):
        super().__init__(message)
        self.message = message
        if code:
            self.code = code
        if status_code:
            self.status_code = status_code
        self.details = details or {}
        self.headers = headers


class NotAuthenticated(AppError):
    status_code, code = 401, "NOT_AUTHENTICATED"


class PermissionDenied(AppError):
    status_code, code = 403, "PERMISSION_DENIED"


class NotFound(AppError):
    status_code, code = 404, "NOT_FOUND"


class Conflict(AppError):
    status_code, code = 409, "CONFLICT"


class ValidationFailed(AppError):
    status_code, code = 422, "VALIDATION_ERROR"


class RateLimited(AppError):
    status_code, code = 429, "RATE_LIMITED"


def error_body(code: str, message: str, details: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "details": details or {},
                      "request_id": current_request_id()}}


def _is_v1(request: Request) -> bool:
    return request.url.path.startswith("/api/v1")


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(error_body(exc.code, exc.message, exc.details),
                            status_code=exc.status_code, headers=exc.headers)

    @app.exception_handler(IntegrityError)
    async def _integrity(request: Request, exc: IntegrityError) -> JSONResponse:
        # Constraint violations that slipped past service validation are client conflicts, not 500s.
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
        log.warning("integrity_error", extra={"constraint": constraint, "path": request.url.path})
        return JSONResponse(error_body("CONSTRAINT_VIOLATION", "The request conflicts with existing data",
                                       {"constraint": constraint}), status_code=409)


def v1_validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse | None:
    """Envelope for request validation errors on /api/v1 (legacy keeps its own handler)."""
    if not _is_v1(request):
        return None
    errors = [{"loc": list(e.get("loc", [])), "msg": e.get("msg"), "type": e.get("type")}
              for e in exc.errors()[:20]]
    return JSONResponse(error_body("VALIDATION_ERROR", "Request validation failed", {"errors": errors}),
                        status_code=422)

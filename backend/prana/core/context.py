"""Per-request context (request id, client ip) propagated via contextvars, plus the middleware."""

from __future__ import annotations

import logging
import re
import time
import uuid
from contextvars import ContextVar

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .metrics import HTTP_LATENCY, HTTP_REQUESTS

_request_id: ContextVar[str | None] = ContextVar("prana_request_id", default=None)
_client_ip: ContextVar[str | None] = ContextVar("prana_client_ip", default=None)
_SAFE_ID = re.compile(r"^[A-Za-z0-9._-]{8,64}$")

log = logging.getLogger("prana.http")


def current_request_id() -> str | None:
    return _request_id.get()


def current_client_ip() -> str | None:
    return _client_ip.get()


class RequestContextMiddleware:
    """Pure-ASGI middleware (does not buffer streaming responses such as SSE)."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        headers = {k.decode().lower(): v.decode() for k, v in scope.get("headers", [])}
        incoming = headers.get("x-request-id", "")
        rid = incoming if _SAFE_ID.match(incoming) else uuid.uuid4().hex
        # Trust X-Forwarded-For only from the reverse proxy hop (first entry is the client).
        fwd = headers.get("x-forwarded-for", "").split(",")[0].strip()
        client = scope.get("client")
        ip = fwd or (client[0] if client else "unknown")
        t_rid, t_ip = _request_id.set(rid), _client_ip.set(ip)
        start = time.perf_counter()
        status_holder = {"status": 0}

        async def _send(message: Message) -> None:
            if message["type"] == "http.response.start":
                status_holder["status"] = message["status"]
                message.setdefault("headers", [])
                message["headers"] = list(message["headers"]) + [(b"x-request-id", rid.encode())]
            await send(message)

        try:
            await self.app(scope, receive, _send)
        finally:
            if scope["type"] == "http" and scope.get("path", "").startswith("/api"):
                route = getattr(scope.get("route"), "path", "unmatched")  # template, e.g. /api/v1/hospitals/{id}
                elapsed = time.perf_counter() - start
                HTTP_REQUESTS.labels(scope.get("method"), route, str(status_holder["status"])).inc()
                HTTP_LATENCY.labels(scope.get("method"), route).observe(elapsed)
            if scope["type"] == "http" and scope.get("path", "").startswith("/api/v1"):
                log.info("request", extra={
                    "method": scope.get("method"), "path": scope.get("path"),
                    "status": status_holder["status"],
                    "duration_ms": round((time.perf_counter() - start) * 1000, 1),
                })
            _request_id.reset(t_rid)
            _client_ip.reset(t_ip)

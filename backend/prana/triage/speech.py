"""Speech-to-text through the self-hosted Whisper service (``speech/``). Audio is forwarded, never stored."""

from __future__ import annotations

import logging
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, Query, Request

from ..core import ratelimit
from ..core.config import get_settings
from ..core.deps import current_principal
from ..core.errors import AppError, ValidationFailed
from ..core.rbac import Principal

log = logging.getLogger("prana.speech")
router = APIRouter(tags=["symptom intake"])
User = Annotated[Principal, Depends(current_principal)]

MAX_BYTES = 3 * 1024 * 1024  # ~3 minutes of Opus audio; the browser stops recording at 60 s
ALLOWED_TYPES = ("audio/webm", "audio/ogg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/mpeg", "audio/aac")


@router.get("/speech/status", summary="Whether server speech-to-text is available")
def speech_status():
    url = get_settings().speech_url
    if not url:
        return {"available": False, "reason": "Speech service not configured"}
    try:
        r = httpx.get(f"{url.rstrip('/')}/health", timeout=3)
        body = r.json()
        return {"available": r.status_code == 200 and body.get("ready", False), "model": body.get("model"),
                "reason": None if body.get("ready") else "The speech model is still loading"}
    except (httpx.HTTPError, ValueError):
        return {"available": False, "reason": "Speech service unreachable"}


@router.post("/speech/transcribe", summary="Transcribe a short voice recording (local Whisper; audio not stored)")
async def transcribe(request: Request, principal: User,
                     language: str | None = Query(None, pattern=r"^(en|hi|ur)$")):
    ratelimit.hit(f"speech:user:{principal.user_id}", 40, 3600)
    s = get_settings()
    if not s.speech_url:
        raise AppError("Speech input is not available on this server. Please type instead.",
                       code="SPEECH_UNAVAILABLE", status_code=503)
    ctype = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
    if ctype not in ALLOWED_TYPES:
        raise ValidationFailed("Unsupported audio format", code="AUDIO_FORMAT", details={"allowed": ALLOWED_TYPES})
    body = await request.body()
    if not body:
        raise ValidationFailed("No audio received", code="AUDIO_EMPTY")
    if len(body) > MAX_BYTES:
        raise ValidationFailed("The recording is too long. Keep it under a minute.", code="AUDIO_TOO_LARGE")
    try:
        async with httpx.AsyncClient(timeout=s.speech_timeout_seconds) as client:
            r = await client.post(f"{s.speech_url.rstrip('/')}/transcribe", content=body,
                                  headers={"content-type": ctype}, params={"language": language} if language else {})
    except httpx.HTTPError as exc:
        log.warning("speech_failed", extra={"error": str(exc)[:200]})
        raise AppError("Speech recognition is not responding. Please type instead.", code="SPEECH_UNAVAILABLE",
                       status_code=503) from exc
    if r.status_code == 503:
        raise AppError("The speech model is still loading. Try again in a minute, or type.",
                       code="SPEECH_LOADING", status_code=503)
    if r.status_code != 200:
        raise AppError("We could not understand that recording. Please try again or type.", code="SPEECH_FAILED",
                       status_code=422)
    data = r.json()
    return {"text": data.get("text", ""), "text_en": data.get("text_en"), "language": data.get("language"),
            "duration_seconds": data.get("duration"), "engine": data.get("model")}

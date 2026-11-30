"""Speech through the self-hosted ``speech`` service: speech-to-text (Whisper; audio forwarded, never stored) and
text-to-speech for Find Care's pre-written replies (MMS-TTS; see ``voice_reply``)."""

from __future__ import annotations

import logging
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field, field_validator

from ..core import ratelimit
from ..core.config import get_settings
from ..core.deps import current_principal
from ..core.errors import AppError, ValidationFailed
from ..core.rbac import Principal

log = logging.getLogger("prana.speech")
router = APIRouter(tags=["symptom intake"])
User = Annotated[Principal, Depends(current_principal)]

MAX_BYTES = 3 * 1024 * 1024  # ~3 minutes of Opus audio; the browser stops recording at 60 s
TTS_LANGUAGES = ("en", "hi", "ur", "pa")
ALLOWED_TYPES = ("audio/webm", "audio/ogg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/mpeg", "audio/aac")


_NO_TTS = {"available": False, "engine": None, "languages": {}}


def _tts_status(body: dict) -> dict:
    t = body.get("tts") or {}
    langs = {k: v for k, v in (t.get("languages") or {}).items() if k in TTS_LANGUAGES}
    return {"available": any(v == "ready" for v in langs.values()), "engine": t.get("engine"),
            "license": t.get("license"), "languages": langs}


@router.get("/speech/status", summary="Whether server speech-to-text and spoken replies are available")
def speech_status():
    """``available`` = speech-to-text. ``tts.languages`` = per-language voice state (ready / loading / ...)."""
    url = get_settings().speech_url
    if not url:
        return {"available": False, "reason": "Speech service not configured", "tts": _NO_TTS}
    try:
        r = httpx.get(f"{url.rstrip('/')}/health", timeout=3)
        body = r.json()
        return {"available": r.status_code == 200 and body.get("ready", False), "model": body.get("model"),
                "device": body.get("device"),
                "reason": None if body.get("ready") else "The speech model is still loading",
                "tts": _tts_status(body) if r.status_code == 200 else _NO_TTS}
    except (httpx.HTTPError, ValueError):
        return {"available": False, "reason": "Speech service unreachable", "tts": _NO_TTS}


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


class SpeakIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    language: Literal[TTS_LANGUAGES]  # type: ignore[valid-type]

    @field_validator("text")
    @classmethod
    def _length(cls, v: str) -> str:
        v = v.strip()
        limit = get_settings().tts_max_chars
        if not v:
            raise ValueError("Text is empty")
        if len(v) > limit:
            raise ValueError(f"Text is longer than {limit} characters")
        return v


@router.post("/speech/tts", response_class=Response, summary="Read a short reply aloud (local voice; audio/wav)",
             responses={200: {"content": {"audio/wav": {}}}})
async def speak(body: SpeakIn, principal: User):
    """For Find Care's pre-written replies (``assessment.reply``). Nothing is stored. 503 while the voice for the
    language is loading or the service is down: the client then uses the browser's own voice if it has one."""
    ratelimit.hit(f"tts:user:{principal.user_id}", 120, 3600)
    s = get_settings()
    if not s.speech_url:
        raise AppError("Spoken replies are not available on this server.", code="TTS_UNAVAILABLE", status_code=503)
    try:
        async with httpx.AsyncClient(timeout=s.tts_timeout_seconds) as client:
            r = await client.post(f"{s.speech_url.rstrip('/')}/tts",
                                  json={"text": body.text, "language": body.language})
    except httpx.HTTPError as exc:
        log.warning("tts_failed", extra={"error": str(exc)[:200]})
        raise AppError("The voice service is not responding.", code="TTS_UNAVAILABLE", status_code=503) from exc
    if r.status_code == 503:
        raise AppError("The voice for this language is still loading. Try again in a minute.", code="TTS_LOADING",
                       status_code=503)
    if r.status_code != 200 or not r.headers.get("content-type", "").startswith("audio/wav"):
        log.warning("tts_failed", extra={"status": r.status_code})
        raise AppError("We could not read this reply aloud.", code="TTS_FAILED", status_code=502)
    return Response(content=r.content, media_type="audio/wav", headers={"Cache-Control": "private, max-age=3600"})

"""Prana AI local speech-to-text: faster-whisper behind a tiny HTTP API (internal network only).

POST /transcribe?language=hi|en|ur   body: raw audio (webm/ogg/wav/mp4)   ->  {text, text_en, language, duration}
GET  /health                                                            ->  {ready, model}

Audio is decoded in memory and discarded; nothing is written to disk except the model files.
"""

from __future__ import annotations

import io
import logging
import os
import threading
import time

from fastapi import FastAPI, HTTPException, Query, Request

MODEL_NAME = os.getenv("WHISPER_MODEL", "small")
THREADS = int(os.getenv("WHISPER_THREADS", "4"))
MAX_BYTES = 3 * 1024 * 1024

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("prana.speech")
app = FastAPI(title="Prana AI speech", docs_url=None, redoc_url=None, openapi_url=None)
_state: dict = {"model": None, "error": None}
_lock = threading.Lock()  # one transcription at a time per process keeps memory predictable


def _load() -> None:
    try:
        from faster_whisper import WhisperModel

        t0 = time.monotonic()
        _state["model"] = WhisperModel(MODEL_NAME, device="cpu", compute_type="int8", download_root="/models",
                                       cpu_threads=THREADS)
        log.info("model %s ready in %.1fs", MODEL_NAME, time.monotonic() - t0)
    except Exception as exc:  # surfaced by /health
        _state["error"] = str(exc)[:300]
        log.exception("model load failed")


threading.Thread(target=_load, daemon=True).start()


@app.get("/health")
def health():
    return {"ready": _state["model"] is not None, "model": f"faster-whisper-{MODEL_NAME}", "error": _state["error"]}


def _run(model, audio: bytes, language: str | None, task: str):
    segments, info = model.transcribe(io.BytesIO(audio), language=language, task=task, beam_size=5,
                                      vad_filter=True, condition_on_previous_text=False,
                                      initial_prompt="Patient describing symptoms to a hospital." if task == "transcribe"
                                      and language in (None, "en") else None)
    return " ".join(s.text.strip() for s in segments).strip(), info


@app.post("/transcribe")
async def transcribe(request: Request, language: str | None = Query(None, pattern=r"^(en|hi|ur)$")):
    model = _state["model"]
    if model is None:
        raise HTTPException(503, "model loading")
    audio = await request.body()
    if not audio or len(audio) > MAX_BYTES:
        raise HTTPException(413 if audio else 400, "bad audio size")
    t0 = time.monotonic()
    try:
        with _lock:
            text, info = _run(model, audio, language, "transcribe")
            lang = info.language
            text_en = None
            if text and lang != "en":
                text_en, _ = _run(model, audio, lang, "translate")
    except Exception as exc:
        log.warning("transcription failed: %s", str(exc)[:200])
        raise HTTPException(422, "could not decode audio") from exc
    log.info("transcribed %.1fs audio (%s) in %.1fs", info.duration, lang, time.monotonic() - t0)
    return {"text": text, "text_en": text_en, "language": lang, "duration": round(info.duration, 1),
            "model": f"faster-whisper-{MODEL_NAME}"}

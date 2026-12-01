"""Prana AI local speech service: faster-whisper speech-to-text and MMS-TTS text-to-speech (internal network only).

POST /transcribe?language=hi|en|ur|pa   body: raw audio (webm/ogg/wav/mp4) ->  {text, text_en, language, duration}
POST /tts                    JSON {text, language: en|hi|ur|pa}          ->  audio/wav (16 kHz mono)
GET  /health                                                            ->  {ready, model, tts{engine, languages}}

Audio is decoded in memory and discarded; nothing is written to disk except the model files.
"""

from __future__ import annotations

import io
import logging
import os
import threading
import time

import tts
from fastapi import FastAPI, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

MODEL_NAME = os.getenv("WHISPER_MODEL", "small")
THREADS = int(os.getenv("WHISPER_THREADS", "4"))
# auto = the NVIDIA GPU when the container can see one (docker-compose.gpu.yml), else CPU. cpu = never use the GPU;
# cuda = try the GPU even if none is detected. A GPU that fails at start-up always falls back to CPU.
DEVICE = os.getenv("WHISPER_DEVICE", "auto").strip().lower()
# Empty = int8_float16 on the GPU (about half the VRAM of float16, same accuracy in practice), int8 on CPU.
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "").strip()
MAX_BYTES = 3 * 1024 * 1024

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("prana.speech")
app = FastAPI(title="Prana AI speech", docs_url=None, redoc_url=None, openapi_url=None)
_state: dict = {"model": None, "error": None, "device": None, "compute_type": None}
_lock = threading.Lock()  # one transcription at a time per process keeps memory predictable


def _devices() -> list[str]:
    if DEVICE in ("cuda", "cpu"):
        return [DEVICE] if DEVICE == "cpu" else ["cuda", "cpu"]
    try:
        import ctranslate2

        return ["cuda", "cpu"] if ctranslate2.get_cuda_device_count() > 0 else ["cpu"]
    except Exception:
        return ["cpu"]


def _load() -> None:
    try:
        from faster_whisper import WhisperModel
    except Exception as exc:  # surfaced by /health; spoken replies can still work
        _state["error"] = str(exc)[:300]
        log.exception("faster-whisper unavailable")
        WhisperModel = None
    for device in _devices() if WhisperModel else []:
        compute = COMPUTE_TYPE or ("int8_float16" if device == "cuda" else "int8")
        try:
            t0 = time.monotonic()
            model = WhisperModel(MODEL_NAME, device=device, compute_type=compute, download_root="/models",
                                 cpu_threads=THREADS)
            if device == "cuda":  # missing CUDA libraries only show up on first use: find out now, not on a patient
                import numpy as np

                list(model.transcribe(np.zeros(16000, dtype=np.float32), language="en")[0])
            _state.update(model=model, device=device, compute_type=compute, error=None)
            log.info("model %s ready on %s (%s) in %.1fs", MODEL_NAME, device, compute, time.monotonic() - t0)
            break
        except Exception as exc:  # GPU unusable: fall back to CPU; a CPU failure is surfaced by /health
            _state["error"] = str(exc)[:300]
            log.warning("whisper on %s failed (%s)%s", device, str(exc)[:200],
                        "; falling back to CPU" if device == "cuda" else "")
    if tts.PRELOAD:  # after Whisper, so speech input is available first
        tts.engine.preload()


threading.Thread(target=_load, daemon=True).start()


@app.get("/health")
def health():
    return {"ready": _state["model"] is not None, "model": f"faster-whisper-{MODEL_NAME}", "error": _state["error"],
            "device": _state["device"], "compute_type": _state["compute_type"], "tts": tts.engine.status()}


def _run(model, audio: bytes, language: str | None, task: str):
    segments, info = model.transcribe(io.BytesIO(audio), language=language, task=task, beam_size=5,
                                      vad_filter=True, condition_on_previous_text=False,
                                      initial_prompt="Patient describing symptoms to a hospital." if task == "transcribe"
                                      and language in (None, "en") else None)
    return " ".join(s.text.strip() for s in segments).strip(), info


@app.post("/transcribe")
async def transcribe(request: Request, language: str | None = Query(None, pattern=r"^(en|hi|ur|pa)$")):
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


class SpeakIn(BaseModel):
    text: str = Field(min_length=1, max_length=tts.MAX_CHARS)
    language: str = Field(pattern=r"^(en|hi|ur|pa)$")


@app.post("/tts")
def speak(body: SpeakIn):
    """Synthesise a short reply. 503 while the language's model is (down)loading; the caller falls back."""
    try:
        audio = tts.engine.synthesize(body.text.strip(), body.language)
    except tts.NotReady as exc:
        raise HTTPException(503, "voice model loading") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        log.warning("tts failed: %s", str(exc)[:200])
        raise HTTPException(500, "speech synthesis failed") from exc
    return Response(audio, media_type="audio/wav", headers={"X-TTS-Engine": tts.engine.name})

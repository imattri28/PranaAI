"""Find Care's spoken reply through the API: the reply on assessments and the text-to-speech proxy."""

from __future__ import annotations

import httpx
import pytest

from prana.core.config import get_settings
from prana.triage import engines
from prana.triage import speech as speech_api
from prana.triage import voice_reply as vr

from .test_intake_and_holds import FakeEngine


@pytest.fixture
def rules_only():
    engines.set_engine_for_tests(FakeEngine(status="UNAVAILABLE"))
    yield
    engines.set_engine_for_tests(None)


def _assess(client, patient, **body):
    r = client.post("/api/v1/triage/assessments", headers=patient.headers, json=body)
    assert r.status_code == 201, r.text
    return r.json()


# ------------------------------------------------------------------ reply on the assessment
def test_typed_hindi_gets_a_hindi_emergency_reply(client, factory, rules_only):
    a = _assess(client, factory.patient(), symptoms_text="मुझे सीने में दर्द है")
    assert a["decision"]["urgency"] == "EMERGENCY"
    reply = a["reply"]
    assert reply["language"] == "hi" and reply["source"] == "template"
    assert "112" in reply["text"] and "108" in reply["text"]
    assert reply["text"].endswith(vr.SENTENCES["hi"]["not_diagnosis"])
    assert reply["translation_status"] == "PENDING_NATIVE_REVIEW"
    # Existing fields are unchanged.
    assert {"reported", "rules", "model", "decision", "disclaimer"} <= set(a)


def test_spoken_urdu_uses_the_detected_language(client, factory, rules_only):
    a = _assess(client, factory.patient(), symptoms_text="سینے میں درد ہے", input_mode="SPEECH", language="ur",
                translation_en="I have chest pain")
    assert a["reply"]["language"] == "ur"
    assert a["reply"]["text"].startswith(vr.FLAG_MESSAGES["ur"]["CHEST_PAIN"])


def test_typed_english_and_hinglish(client, factory, rules_only):
    p = factory.patient()
    en = _assess(client, p, symptoms_text="fever and cough for two days", language="hi-IN")
    assert en["reply"]["language"] == "en"  # typed text: the selected speech language does not decide
    assert en["reply"]["text"].endswith("This is not a diagnosis.")
    hi = _assess(client, p, symptoms_text="do din se bukhar aur khansi hai")
    assert hi["reply"]["language"] == "hi"


def test_typed_urdu_without_translation_gets_no_reassurance(client, factory, rules_only):
    a = _assess(client, factory.patient(), symptoms_text="مجھے دو دن سے بخار ہے")
    assert a["decision"]["urgency"] == "ROUTINE"
    assert vr.SENTENCES["ur"]["partial_check"] in a["reply"]["text"]
    assert vr.SENTENCES["ur"]["routine"] not in a["reply"]["text"]


def test_reply_is_the_same_when_read_back(client, factory, rules_only):
    p = factory.patient()
    a = _assess(client, p, symptoms_text="ਮੈਨੂੰ ਬੁਖ਼ਾਰ ਹੈ")
    again = client.get(f"/api/v1/triage/assessments/{a['id']}", headers=p.headers).json()
    assert again["reply"] == a["reply"] and a["reply"]["language"] == "pa"


# ------------------------------------------------------------------ text-to-speech proxy
def _mock_speech(monkeypatch, handler):
    real = httpx.AsyncClient
    monkeypatch.setattr(get_settings(), "speech_url", "http://speech.invalid:9000")
    monkeypatch.setattr(speech_api.httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(handler), **kw))


def test_tts_requires_sign_in_and_validates(client, factory, monkeypatch):
    body = {"text": "This is not a diagnosis.", "language": "en"}
    assert client.post("/api/v1/speech/tts", json=body).status_code == 401
    p = factory.patient()
    r = client.post("/api/v1/speech/tts", headers=p.headers, json={**body, "language": "fr"})
    assert r.status_code == 422
    r = client.post("/api/v1/speech/tts", headers=p.headers, json={**body, "text": "x" * 601})
    assert r.status_code == 422
    r = client.post("/api/v1/speech/tts", headers=p.headers, json={**body, "text": "   "})
    assert r.status_code == 422
    monkeypatch.setattr(get_settings(), "speech_url", None)
    r = client.post("/api/v1/speech/tts", headers=p.headers, json=body)
    assert r.status_code == 503 and r.json()["error"]["code"] == "TTS_UNAVAILABLE"
    monkeypatch.setattr(get_settings(), "speech_url", "http://127.0.0.1:9")  # nothing listens here
    r = client.post("/api/v1/speech/tts", headers=p.headers, json=body)
    assert r.status_code == 503 and r.json()["error"]["code"] == "TTS_UNAVAILABLE"


def test_tts_proxies_audio_and_reports_loading(client, factory, monkeypatch):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if b'"ur"' in request.content:
            return httpx.Response(503, json={"detail": "voice model loading"})
        return httpx.Response(200, content=b"RIFF0000WAVEfmt ", headers={"content-type": "audio/wav"})

    _mock_speech(monkeypatch, handler)
    p = factory.patient()
    hi = {"text": "यह डॉक्टर का निदान नहीं है।", "language": "hi"}
    r = client.post("/api/v1/speech/tts", headers=p.headers, json=hi)
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav" and r.content.startswith(b"RIFF")
    assert seen[0].url.path == "/tts"
    ur = {"text": "یہ ڈاکٹر کی تشخیص نہیں ہے۔", "language": "ur"}
    r = client.post("/api/v1/speech/tts", headers=p.headers, json=ur)
    assert r.status_code == 503 and r.json()["error"]["code"] == "TTS_LOADING"


def test_tts_is_rate_limited(client, factory, monkeypatch):
    _mock_speech(monkeypatch, lambda req: httpx.Response(200, content=b"RIFF", headers={"content-type": "audio/wav"}))
    p = factory.patient()
    codes = [client.post("/api/v1/speech/tts", headers=p.headers, json={"text": "Listen", "language": "en"}).status_code
             for _ in range(121)]
    assert codes[:120] == [200] * 120 and codes[120] == 429


def test_speech_status_reports_tts_per_language(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "speech_url", "http://127.0.0.1:9")
    s = client.get("/api/v1/speech/status").json()
    assert s["available"] is False and s["tts"] == {"available": False, "engine": None, "languages": {}}
    monkeypatch.setattr(speech_api.httpx, "get", lambda *a, **kw: httpx.Response(200, json={
        "ready": True, "model": "faster-whisper-small", "device": "cuda",
        "tts": {"engine": "mms-tts", "license": "CC-BY-NC-4.0",
                "languages": {"en": "ready", "hi": "ready", "ur": "loading", "pa": "error", "xx": "ready"}}}))
    s = client.get("/api/v1/speech/status").json()
    assert s["available"] is True and s["device"] == "cuda"
    assert s["tts"]["available"] is True
    assert s["tts"]["languages"] == {"en": "ready", "hi": "ready", "ur": "loading", "pa": "error"}

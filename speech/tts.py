"""Local text-to-speech for Prana AI's short, pre-written replies (CPU, nothing leaves the server).

Engine ``mms`` (default): Meta MMS-TTS, one VITS model per language through Hugging Face ``transformers``
(~36 M parameters each, 16 kHz mono). Models: facebook/mms-tts-eng, -hin, -urd-script_arabic, -pan.
Their tokenizers read the native script directly (``is_uroman`` is false for all four), so no romanisation step.
LICENCE: the MMS-TTS weights are CC-BY-NC-4.0 (non-commercial). Fine for a pilot/demo; a commercial deployment
must swap the engine (see docs/ACCESS_AND_INTAKE.md, "Spoken replies").

Swapping the engine: implement the three methods of ``MmsEngine`` (``languages``, ``status()``, ``synthesize()``)
in another class and select it with TTS_ENGINE. ``TTS_ENGINE=none`` turns server speech off (the browser's own
speechSynthesis is then used where it has a matching voice).
"""

from __future__ import annotations

import io
import logging
import os
import re
import threading
import time
import unicodedata
import wave
from collections import OrderedDict

log = logging.getLogger("prana.speech.tts")

MMS_MODELS = {
    "en": "facebook/mms-tts-eng",
    "hi": "facebook/mms-tts-hin",
    "ur": "facebook/mms-tts-urd-script_arabic",
    "pa": "facebook/mms-tts-pan",
}
ENGINE = os.getenv("TTS_ENGINE", "mms").strip().lower()
LANGUAGES = tuple(c for c in (x.strip() for x in os.getenv("TTS_LANGUAGES", "en,hi,ur,pa").split(","))
                  if c in MMS_MODELS)
THREADS = int(os.getenv("TTS_THREADS", "4"))
MAX_CHARS = int(os.getenv("TTS_MAX_CHARS", "600"))
SPEAKING_RATE = float(os.getenv("TTS_SPEAKING_RATE", "0.95"))  # slightly slower than the model default
PRELOAD = os.getenv("TTS_PRELOAD", "true").strip().lower() in ("1", "true", "yes")
# Replies are templates: most clauses ("Call 112 or 108 now", "This is not a diagnosis") recur in every reply, so
# audio is cached per clause and usually only the first sentence of a new reply has to be synthesised.
CACHE_ITEMS = 400  # clauses (~3 s of 16 kHz float32 each: ~80 MB at most)

# The models were trained on text without numerals, so phone numbers are read digit by digit, in words.
DIGIT_WORDS = {
    "en": ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"],
    "hi": ["शून्य", "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ"],
    "ur": ["صفر", "ایک", "دو", "تین", "چار", "پانچ", "چھ", "سات", "آٹھ", "نو"],
    "pa": ["ਸਿਫ਼ਰ", "ਇੱਕ", "ਦੋ", "ਤਿੰਨ", "ਚਾਰ", "ਪੰਜ", "ਛੇ", "ਸੱਤ", "ਅੱਠ", "ਨੌਂ"],
}
# English letters are read one by one by a character model only when spelled out; expand the few abbreviations
# the reply templates use.
EN_ABBREVIATIONS = {r"\bICU\b": "intensive care unit", r"\bOPD\b": "outpatient department",
                    r"\bTele-MANAS\b": "Tele Manas"}
# Arabic-script letters that look the same but are different code points from the Urdu ones the model knows.
URDU_FOLD = str.maketrans({"ي": "ی", "ى": "ی", "ك": "ک", "ه": "ہ", "ۓ": "ئے"})

_SENTENCE = re.compile(r"[.!?।॥۔؟\n]+")
_CLAUSE = re.compile(r"[,;:،؛()\[\]]+")
_DIGITS = re.compile(r"\d+")
SENTENCE_PAUSE_S, CLAUSE_PAUSE_S = 0.35, 0.15


def prepare(text: str, lang: str) -> str:
    """Normalise text for a character-level model: NFC (keeps nukta letters as base + nukta, which the
    vocabularies contain), numbers in words, known abbreviations expanded, look-alike Arabic letters folded."""
    t = unicodedata.normalize("NFC", text)
    if lang == "en":
        for pat, rep in EN_ABBREVIATIONS.items():
            t = re.sub(pat, rep, t)
    if lang == "ur":
        t = t.translate(URDU_FOLD)
    t = t.replace("/", " or " if lang == "en" else " ")  # "cold/hot" must not become one word
    words = DIGIT_WORDS.get(lang, DIGIT_WORDS["en"])
    t = _DIGITS.sub(lambda m: " " + " ".join(words[unicodedata.digit(ch)] for ch in m.group()) + " ", t)
    return re.sub(r"[ \t]+", " ", t).strip()


def segments(text: str) -> list[tuple[str, float]]:
    """Split into clauses with the pause that should follow each (VITS ignores punctuation, so pauses are
    inserted as silence between separately synthesised pieces)."""
    out: list[tuple[str, float]] = []
    for sentence in _SENTENCE.split(text):
        clauses = [c.strip() for c in _CLAUSE.split(sentence) if c.strip()]
        out += [(c, CLAUSE_PAUSE_S if i < len(clauses) - 1 else SENTENCE_PAUSE_S) for i, c in enumerate(clauses)]
    return out


def _wav(samples, rate: int) -> bytes:
    import numpy as np

    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    return buf.getvalue()


class NotReady(Exception):
    """The model for this language is not loaded (yet)."""


class MmsEngine:
    name = "mms-tts"
    license = "CC-BY-NC-4.0"

    def __init__(self, languages: tuple[str, ...]):
        self.languages = languages
        self._models: dict[str, tuple] = {}  # lang -> (model, tokenizer, vocab)
        self._state: dict[str, str] = {lang: "not_loaded" for lang in languages}
        self._errors: dict[str, str] = {}
        self._load_lock = threading.Lock()
        self._synth_lock = threading.Lock()  # one synthesis at a time keeps CPU use predictable
        self._cache: OrderedDict[tuple[str, str], object] = OrderedDict()  # (lang, clause) -> float32 samples

    # -- loading -------------------------------------------------------------------------------------------
    def _load(self, lang: str) -> None:
        with self._load_lock:
            if lang in self._models:
                return
            self._state[lang] = "loading"
            try:
                import torch
                from transformers import AutoTokenizer, VitsModel

                torch.set_num_threads(THREADS)
                t0 = time.monotonic()
                name = MMS_MODELS[lang]
                tok = AutoTokenizer.from_pretrained(name)
                if getattr(tok, "is_uroman", False):  # a swapped-in model that needs romanised input
                    raise RuntimeError(f"{name} expects uroman-romanised text, which this engine does not do")
                model = VitsModel.from_pretrained(name).eval()
                model.speaking_rate = SPEAKING_RATE
                self._models[lang] = (model, tok, set(tok.get_vocab()))
                self._state[lang] = "ready"
                log.info("tts %s (%s) ready in %.1fs", lang, name, time.monotonic() - t0)
            except Exception as exc:  # surfaced by /health
                self._state[lang] = "error"
                self._errors[lang] = str(exc)[:200]
                log.exception("tts model load failed for %s", lang)

    def preload(self) -> None:
        for lang in self.languages:
            self._load(lang)

    def status(self) -> dict:
        return {"engine": self.name, "license": self.license,
                "languages": {lang: self._state[lang] for lang in self.languages},
                "errors": self._errors or None}

    # -- synthesis -----------------------------------------------------------------------------------------
    def synthesize(self, text: str, lang: str) -> bytes:
        if lang not in self.languages:
            raise ValueError("language not supported")
        if lang not in self._models:
            if self._state[lang] in ("not_loaded", "error"):  # load in the background; caller retries later
                threading.Thread(target=self._load, args=(lang,), daemon=True).start()
            raise NotReady(lang)
        import numpy as np
        import torch

        model, tok, vocab = self._models[lang]
        rate = model.config.sampling_rate
        pieces, dropped, synthesised = [], set(), 0
        t0 = time.monotonic()
        with self._synth_lock, torch.inference_mode():
            for seg, pause in segments(prepare(text, lang)):
                low = seg.lower()
                dropped |= {ch for ch in low if ch not in vocab and not ch.isspace()}
                if not any(ch in vocab and not ch.isspace() for ch in low):
                    continue
                wav = self._cache.get((lang, seg))
                if wav is None:
                    torch.manual_seed(0)  # VITS samples noise; a fixed seed makes the same text sound the same
                    wav = model(**tok(seg, return_tensors="pt")).waveform[0].float().numpy()
                    self._cache[(lang, seg)] = wav
                    synthesised += 1
                    if len(self._cache) > CACHE_ITEMS:
                        self._cache.popitem(last=False)
                else:
                    self._cache.move_to_end((lang, seg))
                pieces += [wav, np.zeros(int(pause * rate), dtype=np.float32)]
        if not pieces:
            raise ValueError("nothing speakable in the text")
        if dropped:
            log.warning("tts %s: characters not in the model's alphabet were skipped: %s", lang,
                        " ".join(sorted(f"U+{ord(c):04X}" for c in dropped)))
        audio = _wav(np.concatenate(pieces[:-1]), rate)
        log.info("tts %s: %d chars -> %.1fs audio in %.2fs (%d of %d clauses synthesised, rest cached)", lang,
                 len(text), (len(audio) - 44) / 2 / rate, time.monotonic() - t0, synthesised, len(pieces) // 2)
        return audio


class DisabledEngine:
    name = "none"
    license = None
    languages: tuple[str, ...] = ()

    def preload(self) -> None:
        pass

    def status(self) -> dict:
        return {"engine": self.name, "license": None, "languages": {}, "errors": None}

    def synthesize(self, text: str, lang: str) -> bytes:
        raise ValueError("text-to-speech is disabled")


engine = MmsEngine(LANGUAGES) if ENGINE == "mms" else DisabledEngine()

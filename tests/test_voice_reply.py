"""Find Care's spoken reply: language detection and the pre-written templates (no database needed).

Safety properties:
* every reply says it is not a diagnosis, in the reply's language;
* every EMERGENCY reply says to call 112 or 108;
* replies are built only from fixed templates (no model text), 2-4 sentences;
* when the rules could not read the description, a routine reply gives no reassurance.
"""

from __future__ import annotations

import re
from types import SimpleNamespace

import pytest

from prana.matching import rules
from prana.triage import voice_reply as vr

NOT_DIAGNOSIS = {lang: vr.SENTENCES[lang]["not_diagnosis"] for lang in vr.LANGUAGES}
SENTENCE_END = re.compile(r"[.!?।۔]")


def _sentences(text: str) -> int:
    return len([s for s in SENTENCE_END.split(text) if s.strip()])


# ------------------------------------------------------------------ language detection
@pytest.mark.parametrize("text, lang", [
    ("chest pain since morning", "en"),
    ("My mother has a high fever and cough", "en"),
    ("I fell from the stairs, the knee hurts", "en"),
    ("मुझे सीने में दर्द है", "hi"),
    ("سینے میں درد ہے", "ur"),
    ("ਮੈਨੂੰ ਬੁਖ਼ਾਰ ਹੈ", "pa"),
    ("mujhe bukhar hai", "hi"),
    ("pet me bahut dard ho raha hai", "hi"),
    ("bukhar", "hi"),
    ("sir dard aur ulti", "hi"),
    ("", "en"),
    ("12345 !!!", "en"),
])
def test_detects_the_language_of_typed_text(text, lang):
    assert vr.detect_text_language(text) == lang


def test_romanised_hindi_needs_more_than_one_ambiguous_word():
    # "kal", "se", "ka" alone also occur in English text or are too short to trust.
    assert vr.is_romanised_hindi("pain since kal") is False
    assert vr.is_romanised_hindi("I have the flu") is False
    assert vr.is_romanised_hindi("kal se bukhar hai") is True


def test_mixed_script_uses_the_dominant_script():
    assert vr.detect_text_language("BP high hai, सीने में दर्द और घबराहट") == "hi"
    assert vr.detect_text_language("ICU چاہیے، سانس لینے میں دشواری") == "ur"


def test_kashmiri_and_dogri_are_not_guessed():
    # Kashmiri in Perso-Arabic script gets the Urdu reply, Dogri in Devanagari the Hindi reply (both "planned").
    assert vr.detect_text_language("مےٚ چھُ دٲد") == "ur"
    assert vr.detect_text_language("मिगी बुखार ऐ") == "hi"
    assert "ks" not in vr.LANGUAGES and "doi" not in vr.LANGUAGES


@pytest.mark.parametrize("mode, language, text, expected", [
    ("SPEECH", "hi", "chest pain", "hi"),       # speech: the language the speech service detected wins
    ("SPEECH", "ur-IN", "سینے میں درد", "ur"),
    ("SPEECH", "pa", "ਛਾਤੀ ਵਿੱਚ ਦਰਦ", "pa"),
    ("SPEECH", "fr", "douleur", "en"),           # unsupported spoken language: fall back to the text
    ("SPEECH", None, "mujhe bukhar hai", "hi"),
    ("TEXT", "hi-IN", "I have a fever", "en"),   # typed: the selected speech language is ignored
    ("TEXT", "en-IN", "मुझे बुखार है", "hi"),
])
def test_reply_language(mode, language, text, expected):
    assert vr.reply_language(mode, language, text) == expected


# ------------------------------------------------------------------ templates
def test_every_need_and_red_flag_has_every_translation():
    for lang in vr.LANGUAGES:
        assert set(vr.NEED_LABELS[lang]) == set(rules.NEEDS), lang
        assert set(vr.FLAG_MESSAGES[lang]) == {f.code for f in rules.RED_FLAGS}, lang
        assert set(vr.SENTENCES[lang]) == set(vr.SENTENCES["en"]), lang


def test_english_red_flag_messages_are_the_rules_own():
    assert vr.FLAG_MESSAGES["en"] == {f.code: f.message for f in rules.RED_FLAGS}


SCRIPTS = {"hi": r"[ऀ-ॿ]", "ur": r"[؀-ۿ]", "pa": r"[਀-੿]"}


@pytest.mark.parametrize("lang", ["hi", "ur", "pa"])
def test_translations_are_in_the_right_script_with_no_latin_letters(lang):
    texts = [*vr.NEED_LABELS[lang].values(), *vr.FLAG_MESSAGES[lang].values(),
             *(t.replace("{need}", "") for t in vr.SENTENCES[lang].values())]
    for t in texts:
        assert re.search(SCRIPTS[lang], t), t
        assert not re.search(r"[A-Za-z]", t), t  # no untranslated English left behind


@pytest.mark.parametrize("lang", vr.LANGUAGES)
@pytest.mark.parametrize("code", [f.code for f in rules.RED_FLAGS])
def test_emergency_replies_say_call_112_or_108_and_not_a_diagnosis(lang, code):
    r = vr.build_reply(language=lang, urgency="EMERGENCY", need_code=rules.NEEDS[
        next(f.need for f in rules.RED_FLAGS if f.code == code)].code, red_flags=[code])
    assert r["language"] == lang
    assert "112" in r["text"] and "108" in r["text"]
    assert r["text"].endswith(NOT_DIAGNOSIS[lang])
    assert r["text"].startswith(vr.FLAG_MESSAGES[lang][code])
    assert 2 <= _sentences(r["text"]) <= 4


@pytest.mark.parametrize("lang", vr.LANGUAGES)
@pytest.mark.parametrize("urgency", ["ROUTINE", "URGENT"])
@pytest.mark.parametrize("need", list(rules.NEEDS))
@pytest.mark.parametrize("read_fully", [True, False])
def test_every_reply_is_short_and_not_a_diagnosis(lang, urgency, need, read_fully):
    r = vr.build_reply(language=lang, urgency=urgency, need_code=need, red_flags=[], rules_read_fully=read_fully)
    assert r["text"].endswith(NOT_DIAGNOSIS[lang])
    assert vr.NEED_LABELS[lang][need] in r["text"]
    assert 2 <= _sentences(r["text"]) <= 4
    assert "{" not in r["text"]
    assert r["source"] == "template" and r["template_version"] == vr.TEMPLATE_VERSION
    assert r["translation_status"] == ("SOURCE" if lang == "en" else "PENDING_NATIVE_REVIEW")


def test_emergency_without_a_red_flag_still_says_call_now():
    r = vr.build_reply(language="hi", urgency="EMERGENCY", need_code="EMERGENCY_CARE", red_flags=[])
    assert r["text"].startswith(vr.SENTENCES["hi"]["may_be_emergency"]) and "112" in r["text"]


def test_routine_reply_is_not_reassuring_when_the_rules_could_not_read_the_text():
    read = vr.build_reply(language="ur", urgency="ROUTINE", need_code="GENERAL_CONSULTATION", red_flags=[])
    unread = vr.build_reply(language="ur", urgency="ROUTINE", need_code="GENERAL_CONSULTATION", red_flags=[],
                            rules_read_fully=False)
    assert vr.SENTENCES["ur"]["routine"] in read["text"]
    assert vr.SENTENCES["ur"]["routine"] not in unread["text"]
    assert vr.SENTENCES["ur"]["partial_check"] in unread["text"] and "112" in unread["text"]


def test_model_flagged_emergency_tells_the_patient_to_call_if_worried():
    r = vr.build_reply(language="en", urgency="URGENT", need_code="GENERAL_CONSULTATION", red_flags=[],
                       model_flagged_emergency=True)
    assert vr.SENTENCES["en"]["urgent_model_flagged"] in r["text"]


def test_unknown_language_falls_back_to_english():
    assert vr.build_reply(language="fr", urgency="ROUTINE", need_code=None, red_flags=[])["language"] == "en"


def test_rules_coverage():
    assert vr.rules_read_fully("chest pain", None) is True
    assert vr.rules_read_fully("mujhe bukhar hai", None) is True
    assert vr.rules_read_fully("سینے میں درد", None, "ur") is False
    assert vr.rules_read_fully("سینے میں درد", "chest pain", "ur") is True   # Whisper translation for Urdu
    assert vr.rules_read_fully("ਛਾਤੀ ਵਿੱਚ ਦਰਦ", "chest pain", "pa") is False  # Punjabi translation not trusted


def test_reply_for_a_stored_assessment_is_deterministic():
    a = SimpleNamespace(input_mode="SPEECH", language="ur-IN", symptoms_text="سینے میں درد ہے",
                        symptoms_text_en="I have chest pain", urgency="EMERGENCY", need_code="CARDIAC_EMERGENCY",
                        red_flags=["CHEST_PAIN"], extraction={})
    first, second = vr.reply_for(a), vr.reply_for(a)
    assert first == second
    assert first["language"] == "ur" and first["text"].startswith(vr.FLAG_MESSAGES["ur"]["CHEST_PAIN"])

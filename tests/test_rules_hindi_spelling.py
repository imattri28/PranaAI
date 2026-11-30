"""Red-flag rules recognise common alternative Hindi spellings (no database needed)."""

from prana.matching import rules


def test_breathing_flag_matches_both_spellings_of_saans():
    for text in ("अचानक सांस लेने में बहुत तकलीफ़ है", "अचानक साँस लेने में बहुत तकलीफ़ है"):
        codes = [f.code for f in rules.detect_red_flags(text)]
        assert "BREATHING" in codes, text


def test_chest_pain_phrasings_from_speech_translation_and_transcripts():
    for text in ("Papa has a pain in his chest and is sweating.", "pain in the chest since an hour",
                 "chest discomfort and sweating", "पापा को सीने में दरद हो रहा है", "छाती में दर्द है"):
        assert "CHEST_PAIN" in [f.code for f in rules.detect_red_flags(text)], text


def test_breathing_with_in():
    for text in ("difficulty in breathing since morning", "problem in breathing"):
        assert "BREATHING" in [f.code for f in rules.detect_red_flags(text)], text


def test_no_false_alarm_for_ordinary_text():
    for text in ("mild fever and cough since two days", "knee pain while climbing stairs"):
        assert not rules.detect_red_flags(text), text

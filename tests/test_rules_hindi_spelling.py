"""Red-flag rules recognise common alternative Hindi spellings (no database needed)."""

from prana.matching import rules


def test_breathing_flag_matches_both_spellings_of_saans():
    for text in ("अचानक सांस लेने में बहुत तकलीफ़ है", "अचानक साँस लेने में बहुत तकलीफ़ है"):
        codes = [f.code for f in rules.detect_red_flags(text)]
        assert "BREATHING" in codes, text

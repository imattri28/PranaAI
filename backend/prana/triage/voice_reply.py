"""A short reply to the patient, in the language they used: pre-written templates only, never model text.

The reply is built from the decision the safety rules (and capped model) already made: urgency, type of care
(``rules.NEEDS``) and red flags (``rules.RED_FLAGS``). Every reply says it is not a diagnosis; every EMERGENCY
reply says to call 112 or 108 now. Two to four short sentences, so it can be read aloud
(``POST /speech/tts``, or the browser's own voices).

Languages: en, hi (Devanagari), ur (Urdu, Perso-Arabic script), pa (Punjabi, Gurmukhi). A language is offered only
when speech recognition, a local voice and reliable templates all exist for it. Kashmiri and Dogri are planned
and are NOT guessed: Perso-Arabic text gets the Urdu reply, Devanagari text the Hindi reply
(docs/ACCESS_AND_INTAKE.md §7.1).

TRANSLATION STATUS: the hi/ur/pa templates below are drafts awaiting native-speaker clinical review, like the
rules themselves (``rules.CLINICAL_REVIEW_STATUS``). Tests check that every need and red flag has a translation.
"""

from __future__ import annotations

import re
import unicodedata

from ..matching import rules

TEMPLATE_VERSION = "2026.11-draft"
LANGUAGES = ("en", "hi", "ur", "pa")
REVIEW_STATUS = {"en": "SOURCE", "hi": "PENDING_NATIVE_REVIEW", "ur": "PENDING_NATIVE_REVIEW",
                 "pa": "PENDING_NATIVE_REVIEW"}

# ---------------------------------------------------------------------------------------------- detection
# Romanised Hindi/Urdu ("Hinglish") words that are not also common English words. Two hits, or one hit in a very
# short text, means the patient wrote Hindi in Latin letters, and the reply is in Hindi.
_ROMAN_HINDI_WORDS = """
hai hain mujhe mujhko mera meri mere hamara hamari humko hume nahi nahin nhi bahut bohot bahot dard bukhar bukhaar
khansi khaansi jukam zukam sardi ulti dast chakkar kamzori ghabrahat saans sans takleef taklif pareshani dawai dawa
seene seena sina haddi khoon behosh sirdard kal parso raha rahi rahe gaya gayi gaye hua hui hue
aur abhi kuch kya kyun kaise tha thi the kafi kaafi bhi wala wali ko se ka ki ke hoon hun ho jab tak lag lagta
lagti hota hoti din raat subah shaam bacche bachche bachcha baccha bachi beta beti maa papa ji
"""
ROMAN_HINDI = frozenset(_ROMAN_HINDI_WORDS.split())
# Words above that are also English words or too short to count on their own.
_WEAK = frozenset({"ho", "ko", "se", "ka", "ki", "ke", "the", "tak", "lag", "din", "jab", "ji", "maa", "papa", "beta",
                   "hun", "kal"})
_WORD = re.compile(r"[a-z]+")
_ARABIC_BLOCKS = ((0x0600, 0x06FF), (0x0750, 0x077F), (0xFB50, 0xFDFF), (0xFE70, 0xFEFF))


def _script_counts(text: str) -> dict[str, int]:
    counts = {"latin": 0, "devanagari": 0, "arabic": 0, "gurmukhi": 0}
    for ch in text:
        o = ord(ch)
        if ("a" <= ch <= "z") or ("A" <= ch <= "Z"):
            counts["latin"] += 1
        elif 0x0900 <= o <= 0x097F or 0xA8E0 <= o <= 0xA8FF:
            counts["devanagari"] += 1
        elif 0x0A00 <= o <= 0x0A7F:
            counts["gurmukhi"] += 1
        elif any(a <= o <= b for a, b in _ARABIC_BLOCKS) and unicodedata.category(ch).startswith("L"):
            counts["arabic"] += 1
    return counts


def is_romanised_hindi(text: str) -> bool:
    words = _WORD.findall((text or "").lower())
    if not words:
        return False
    strong = sum(1 for w in words if w in ROMAN_HINDI and w not in _WEAK)
    weak = sum(1 for w in words if w in _WEAK)
    if strong >= 2 or (strong == 1 and weak >= 1):
        return True
    return strong == 1 and len(words) <= 3


def detect_text_language(text: str) -> str:
    """The language a typed description was written in: by script, then romanised Hindi, else English.

    Perso-Arabic script → ur (this also covers Kashmiri written in that script, until Kashmiri templates are
    reviewed); Devanagari → hi (also covers Dogri); Gurmukhi → pa.
    """
    counts = _script_counts(text or "")
    script = max(counts, key=lambda k: counts[k])
    if counts[script] == 0:
        return "en"
    if script == "devanagari":
        return "hi"
    if script == "arabic":
        return "ur"
    if script == "gurmukhi":
        return "pa"
    return "hi" if is_romanised_hindi(text) else "en"


def reply_language(input_mode: str | None, language: str | None, symptoms_text: str) -> str:
    """Spoken intake: the language the speech service detected (sent by the client). Typed: from the text."""
    if input_mode == "SPEECH" and language:
        base = language.split("-")[0].lower()
        if base in LANGUAGES:
            return base
    return detect_text_language(symptoms_text)


# Speech languages whose machine translation to English is good enough for the rules to rely on. Whisper "small"
# often writes Punjabi in Devanagari and mistranslates it (measured 2026-11-30), so Punjabi is not trusted.
TRANSLATION_TRUSTED = ("en", "hi", "ur")


def rules_read_fully(symptoms_text: str, symptoms_text_en: str | None, language: str = "en") -> bool:
    """Whether the red-flag rules could read the description: they match English and romanised Hindi well, and
    only a handful of Devanagari phrases (no Urdu or Gurmukhi script). Text with no Latin letters and no trusted
    English translation gets an extra 'call 112/108 if…' sentence instead of reassurance."""
    translation = symptoms_text_en if language in TRANSLATION_TRUSTED else None
    return _script_counts(f"{symptoms_text}\n{translation or ''}")["latin"] > 0


# ---------------------------------------------------------------------------------------------- templates
# Type of care, phrased to complete "We are looking for hospitals for: …".
NEED_LABELS: dict[str, dict[str, str]] = {
    "en": {
        "CARDIAC_EMERGENCY": "chest pain or a heart emergency",
        "STROKE": "stroke symptoms",
        "BREATHING_DIFFICULTY": "severe breathing difficulty",
        "MAJOR_TRAUMA": "an accident or major injury",
        "OBSTETRIC_EMERGENCY": "a pregnancy emergency or labour",
        "NEWBORN_CARE": "a sick newborn",
        "CHILD_EMERGENCY": "a seriously ill child",
        "BURNS": "burns",
        "POISONING": "poisoning, overdose or snake bite",
        "CRITICAL_CARE": "intensive care",
        "VENTILATOR_SUPPORT": "ventilator support",
        "DIALYSIS": "dialysis",
        "FRACTURE": "a fracture or bone injury",
        "CHILD_ILLNESS": "a child's illness that is not an emergency",
        "PREGNANCY_CARE": "a pregnancy check-up",
        "GENERAL_CONSULTATION": "fever, infection or general illness",
        "EMERGENCY_CARE": "emergency care",
    },
    "hi": {
        "CARDIAC_EMERGENCY": "सीने में दर्द या दिल की इमरजेंसी",
        "STROKE": "लकवे या स्ट्रोक के लक्षण",
        "BREATHING_DIFFICULTY": "साँस लेने में गंभीर तकलीफ़",
        "MAJOR_TRAUMA": "दुर्घटना या गंभीर चोट",
        "OBSTETRIC_EMERGENCY": "गर्भावस्था की इमरजेंसी या प्रसव",
        "NEWBORN_CARE": "बीमार नवजात शिशु",
        "CHILD_EMERGENCY": "गंभीर रूप से बीमार बच्चा",
        "BURNS": "जलने की चोट",
        "POISONING": "ज़हर, दवा की ज़्यादा खुराक या साँप का काटना",
        "CRITICAL_CARE": "आईसीयू में इलाज",
        "VENTILATOR_SUPPORT": "वेंटिलेटर की ज़रूरत",
        "DIALYSIS": "डायलिसिस",
        "FRACTURE": "हड्डी टूटना या हड्डी की चोट",
        "CHILD_ILLNESS": "बच्चे की सामान्य बीमारी",
        "PREGNANCY_CARE": "गर्भावस्था की जाँच",
        "GENERAL_CONSULTATION": "बुखार, संक्रमण या सामान्य बीमारी",
        "EMERGENCY_CARE": "इमरजेंसी इलाज",
    },
    "ur": {
        "CARDIAC_EMERGENCY": "سینے میں درد یا دل کی ایمرجنسی",
        "STROKE": "فالج یا اسٹروک کی علامات",
        "BREATHING_DIFFICULTY": "سانس لینے میں شدید دشواری",
        "MAJOR_TRAUMA": "حادثہ یا شدید چوٹ",
        "OBSTETRIC_EMERGENCY": "حمل کی ایمرجنسی یا زچگی",
        "NEWBORN_CARE": "بیمار نوزائیدہ بچہ",
        "CHILD_EMERGENCY": "شدید بیمار بچہ",
        "BURNS": "جلنے کے زخم",
        "POISONING": "زہر، دوا کی زیادہ خوراک یا سانپ کا کاٹنا",
        "CRITICAL_CARE": "آئی سی یو میں علاج",
        "VENTILATOR_SUPPORT": "وینٹی لیٹر کی ضرورت",
        "DIALYSIS": "ڈائیلاسس",
        "FRACTURE": "ہڈی ٹوٹنا یا ہڈی کی چوٹ",
        "CHILD_ILLNESS": "بچے کی عام بیماری",
        "PREGNANCY_CARE": "حمل کا معائنہ",
        "GENERAL_CONSULTATION": "بخار، انفیکشن یا عام بیماری",
        "EMERGENCY_CARE": "ایمرجنسی علاج",
    },
    "pa": {
        "CARDIAC_EMERGENCY": "ਛਾਤੀ ਵਿੱਚ ਦਰਦ ਜਾਂ ਦਿਲ ਦੀ ਐਮਰਜੈਂਸੀ",
        "STROKE": "ਅਧਰੰਗ ਜਾਂ ਸਟ੍ਰੋਕ ਦੇ ਲੱਛਣ",
        "BREATHING_DIFFICULTY": "ਸਾਹ ਲੈਣ ਵਿੱਚ ਗੰਭੀਰ ਤਕਲੀਫ਼",
        "MAJOR_TRAUMA": "ਹਾਦਸਾ ਜਾਂ ਗੰਭੀਰ ਸੱਟ",
        "OBSTETRIC_EMERGENCY": "ਗਰਭ ਦੀ ਐਮਰਜੈਂਸੀ ਜਾਂ ਜਣੇਪਾ",
        "NEWBORN_CARE": "ਬਿਮਾਰ ਨਵਜੰਮਿਆ ਬੱਚਾ",
        "CHILD_EMERGENCY": "ਗੰਭੀਰ ਬਿਮਾਰ ਬੱਚਾ",
        "BURNS": "ਸੜਨ ਦੇ ਜ਼ਖ਼ਮ",
        "POISONING": "ਜ਼ਹਿਰ, ਦਵਾਈ ਦੀ ਵੱਧ ਖ਼ੁਰਾਕ ਜਾਂ ਸੱਪ ਦਾ ਡੰਗ",
        "CRITICAL_CARE": "ਆਈਸੀਯੂ ਵਿੱਚ ਇਲਾਜ",
        "VENTILATOR_SUPPORT": "ਵੈਂਟੀਲੇਟਰ ਦੀ ਲੋੜ",
        "DIALYSIS": "ਡਾਇਲਸਿਸ",
        "FRACTURE": "ਹੱਡੀ ਟੁੱਟਣਾ ਜਾਂ ਹੱਡੀ ਦੀ ਸੱਟ",
        "CHILD_ILLNESS": "ਬੱਚੇ ਦੀ ਆਮ ਬਿਮਾਰੀ",
        "PREGNANCY_CARE": "ਗਰਭ ਦੀ ਜਾਂਚ",
        "GENERAL_CONSULTATION": "ਬੁਖ਼ਾਰ, ਲਾਗ ਜਾਂ ਆਮ ਬਿਮਾਰੀ",
        "EMERGENCY_CARE": "ਐਮਰਜੈਂਸੀ ਇਲਾਜ",
    },
}

# One sentence per red flag. English is the rules' own message (kept in sync by reading it from rules.RED_FLAGS).
FLAG_MESSAGES: dict[str, dict[str, str]] = {
    "en": {f.code: f.message for f in rules.RED_FLAGS},
    "hi": {
        "CHEST_PAIN": "सीने में दर्द दिल का दौरा हो सकता है।",
        "STROKE_SIGNS": "चेहरा टेढ़ा होना, बाँह में कमज़ोरी या बोलने में लड़खड़ाहट लकवे या स्ट्रोक का संकेत "
                        "हो सकता है।",
        "BREATHING": "साँस लेने में गंभीर तकलीफ़ हो तो तुरंत इमरजेंसी इलाज ज़रूरी है।",
        "UNCONSCIOUS": "बेहोश होना या कुछ जवाब न देना इमरजेंसी है।",
        "SEIZURE": "दौरा पड़ने पर तुरंत इलाज ज़रूरी है।",
        "SEVERE_BLEEDING": "ऐसा तेज़ खून बहना जो रुक न रहा हो, इमरजेंसी है।",
        "MAJOR_TRAUMA": "गंभीर दुर्घटना या सिर की चोट में तुरंत इमरजेंसी इलाज ज़रूरी है।",
        "PREGNANCY_DANGER": "गर्भावस्था में खून आना, तेज़ दर्द या दौरा पड़ना इमरजेंसी है।",
        "POISONING": "ज़हर, दवा की ज़्यादा खुराक या साँप के काटने पर तुरंत इमरजेंसी इलाज ज़रूरी है।",
        "SEVERE_BURNS": "शरीर का बड़ा हिस्सा या गहराई तक जल जाने पर तुरंत इमरजेंसी इलाज ज़रूरी है।",
        "NEWBORN_DANGER": "जो नवजात शिशु दूध नहीं पी रहा, बहुत ठंडा या गरम है, या तेज़ साँस ले रहा है, उसे तुरंत "
                          "इलाज चाहिए।",
        "SUICIDE_RISK": "अगर कोई ख़ुद को नुकसान पहुँचा सकता है, तो अभी मदद लें। टेली-मानस: 14416।",
    },
    "ur": {
        "CHEST_PAIN": "سینے میں درد دل کا دورہ ہو سکتا ہے۔",
        "STROKE_SIGNS": "چہرہ ٹیڑھا ہونا، بازو میں کمزوری یا زبان لڑکھڑانا فالج کی علامت ہو سکتی ہے۔",
        "BREATHING": "سانس لینے میں شدید دشواری ہو تو فوری ایمرجنسی علاج ضروری ہے۔",
        "UNCONSCIOUS": "بے ہوش ہونا یا کوئی جواب نہ دینا ایمرجنسی ہے۔",
        "SEIZURE": "دورہ پڑنے پر فوری علاج ضروری ہے۔",
        "SEVERE_BLEEDING": "ایسا تیز خون بہنا جو رک نہ رہا ہو، ایمرجنسی ہے۔",
        "MAJOR_TRAUMA": "شدید حادثے یا سر کی چوٹ میں فوری ایمرجنسی علاج ضروری ہے۔",
        "PREGNANCY_DANGER": "حمل کے دوران خون آنا، شدید درد یا دورہ پڑنا ایمرجنسی ہے۔",
        "POISONING": "زہر، دوا کی زیادہ خوراک یا سانپ کے کاٹنے پر فوری ایمرجنسی علاج ضروری ہے۔",
        "SEVERE_BURNS": "جسم کا بڑا حصہ یا گہرائی تک جل جانے پر فوری ایمرجنسی علاج ضروری ہے۔",
        "NEWBORN_DANGER": "جو نوزائیدہ بچہ دودھ نہیں پی رہا، بہت ٹھنڈا یا گرم ہے، یا تیز سانس لے رہا ہے، اسے "
                          "فوری علاج چاہیے۔",
        "SUICIDE_RISK": "اگر کوئی خود کو نقصان پہنچا سکتا ہے تو ابھی مدد لیں۔ ٹیلی مانس: 14416۔",
    },
    "pa": {
        "CHEST_PAIN": "ਛਾਤੀ ਵਿੱਚ ਦਰਦ ਦਿਲ ਦਾ ਦੌਰਾ ਹੋ ਸਕਦਾ ਹੈ।",
        "STROKE_SIGNS": "ਚਿਹਰਾ ਟੇਢਾ ਹੋਣਾ, ਬਾਂਹ ਵਿੱਚ ਕਮਜ਼ੋਰੀ ਜਾਂ ਬੋਲਣ ਵਿੱਚ ਦਿੱਕਤ ਅਧਰੰਗ ਜਾਂ ਸਟ੍ਰੋਕ ਦੀ ਨਿਸ਼ਾਨੀ ਹੋ ਸਕਦੀ ਹੈ।",
        "BREATHING": "ਸਾਹ ਲੈਣ ਵਿੱਚ ਗੰਭੀਰ ਤਕਲੀਫ਼ ਹੋਵੇ ਤਾਂ ਤੁਰੰਤ ਐਮਰਜੈਂਸੀ ਇਲਾਜ ਜ਼ਰੂਰੀ ਹੈ।",
        "UNCONSCIOUS": "ਬੇਹੋਸ਼ ਹੋਣਾ ਜਾਂ ਕੋਈ ਜਵਾਬ ਨਾ ਦੇਣਾ ਐਮਰਜੈਂਸੀ ਹੈ।",
        "SEIZURE": "ਦੌਰਾ ਪੈਣ 'ਤੇ ਤੁਰੰਤ ਇਲਾਜ ਜ਼ਰੂਰੀ ਹੈ।",
        "SEVERE_BLEEDING": "ਬਹੁਤ ਜ਼ਿਆਦਾ ਖ਼ੂਨ ਵਗਣਾ, ਜੋ ਰੁਕ ਨਾ ਰਿਹਾ ਹੋਵੇ, ਐਮਰਜੈਂਸੀ ਹੈ।",
        "MAJOR_TRAUMA": "ਗੰਭੀਰ ਹਾਦਸੇ ਜਾਂ ਸਿਰ ਦੀ ਸੱਟ ਵਿੱਚ ਤੁਰੰਤ ਐਮਰਜੈਂਸੀ ਇਲਾਜ ਜ਼ਰੂਰੀ ਹੈ।",
        "PREGNANCY_DANGER": "ਗਰਭ ਦੌਰਾਨ ਖ਼ੂਨ ਆਉਣਾ, ਤੇਜ਼ ਦਰਦ ਜਾਂ ਦੌਰਾ ਪੈਣਾ ਐਮਰਜੈਂਸੀ ਹੈ।",
        "POISONING": "ਜ਼ਹਿਰ, ਦਵਾਈ ਦੀ ਵੱਧ ਖ਼ੁਰਾਕ ਜਾਂ ਸੱਪ ਦੇ ਡੰਗਣ 'ਤੇ ਤੁਰੰਤ ਐਮਰਜੈਂਸੀ ਇਲਾਜ ਜ਼ਰੂਰੀ ਹੈ।",
        "SEVERE_BURNS": "ਸਰੀਰ ਦਾ ਵੱਡਾ ਹਿੱਸਾ ਜਾਂ ਡੂੰਘਾਈ ਤੱਕ ਸੜ ਜਾਣ 'ਤੇ ਤੁਰੰਤ ਐਮਰਜੈਂਸੀ ਇਲਾਜ ਜ਼ਰੂਰੀ ਹੈ।",
        "NEWBORN_DANGER": "ਜੋ ਨਵਜੰਮਿਆ ਬੱਚਾ ਦੁੱਧ ਨਹੀਂ ਪੀ ਰਿਹਾ, ਬਹੁਤ ਠੰਢਾ ਜਾਂ ਗਰਮ ਹੈ, ਜਾਂ ਤੇਜ਼ ਸਾਹ ਲੈ ਰਿਹਾ ਹੈ, ਉਸ ਨੂੰ ਤੁਰੰਤ ਇਲਾਜ ਚਾਹੀਦਾ ਹੈ।",
        "SUICIDE_RISK": "ਜੇ ਕੋਈ ਆਪਣੇ ਆਪ ਨੂੰ ਨੁਕਸਾਨ ਪਹੁੰਚਾ ਸਕਦਾ ਹੈ, ਤਾਂ ਹੁਣੇ ਮਦਦ ਲਓ। ਟੈਲੀ-ਮਾਨਸ: 14416।",
    },
}

# Sentences. {need} is a NEED_LABELS entry.
SENTENCES: dict[str, dict[str, str]] = {
    "en": {
        "may_be_emergency": "This may be an emergency.",
        "call_now": "Call 112 or 108 now, and do not wait for a hospital to reply.",
        "looking_for": "We are looking for hospitals for: {need}.",
        "urgent": "Please see a doctor today, and if it gets worse, call 112 or 108.",
        "urgent_model_flagged": "Please see a doctor today, and if you are worried it is an emergency, call 112 or "
                                "108 now.",
        "routine": "A regular outpatient visit should be suitable, but if it gets worse, see a doctor quickly.",
        "partial_check": "Our automatic check may miss warning signs in your words, so if there is chest pain, "
                         "difficulty breathing, heavy bleeding or fainting, call 112 or 108 now.",
        "not_diagnosis": "This is not a diagnosis.",
    },
    "hi": {
        "may_be_emergency": "यह इमरजेंसी हो सकती है।",
        "call_now": "अभी 112 या 108 पर कॉल करें, अस्पताल के जवाब का इंतज़ार न करें।",
        "looking_for": "हम इसके लिए अस्पताल ढूँढ रहे हैं: {need}।",
        "urgent": "आज ही डॉक्टर को दिखाएँ, और तबीयत बिगड़े तो 112 या 108 पर कॉल करें।",
        "urgent_model_flagged": "आज ही डॉक्टर को दिखाएँ, और अगर आपको लगे कि यह इमरजेंसी है, तो अभी 112 या 108 पर कॉल करें।",
        "routine": "सामान्य ओपीडी में दिखाना ठीक रहेगा, पर तबीयत बिगड़े तो जल्दी डॉक्टर को दिखाएँ।",
        "partial_check": "हमारी स्वचालित जाँच आपके शब्दों में खतरे के कुछ संकेत चूक सकती है, इसलिए अगर सीने में दर्द, "
                         "साँस लेने में तकलीफ़, बहुत खून बहना या बेहोशी हो, तो अभी 112 या 108 पर कॉल करें।",
        "not_diagnosis": "यह डॉक्टर का निदान नहीं है।",
    },
    "ur": {
        "may_be_emergency": "یہ ایمرجنسی ہو سکتی ہے۔",
        "call_now": "ابھی 112 یا 108 پر کال کریں، اسپتال کے جواب کا انتظار نہ کریں۔",
        "looking_for": "ہم اس کے لیے اسپتال تلاش کر رہے ہیں: {need}۔",
        "urgent": "آج ہی ڈاکٹر کو دکھائیں، اور طبیعت بگڑے تو 112 یا 108 پر کال کریں۔",
        "urgent_model_flagged": "آج ہی ڈاکٹر کو دکھائیں، اور اگر آپ کو لگے کہ یہ ایمرجنسی ہے تو ابھی 112 یا 108 "
                                "پر کال کریں۔",
        "routine": "عام او پی ڈی میں دکھانا ٹھیک رہے گا، لیکن طبیعت بگڑے تو جلدی ڈاکٹر کو دکھائیں۔",
        "partial_check": "ہماری خودکار جانچ آپ کے الفاظ میں خطرے کی کچھ علامات نظر انداز کر سکتی ہے، اس لیے "
                         "اگر سینے میں درد، سانس لینے میں دشواری، بہت زیادہ خون بہنا یا بے ہوشی ہو تو ابھی 112 یا 108 "
                         "پر کال کریں۔",
        "not_diagnosis": "یہ ڈاکٹر کی تشخیص نہیں ہے۔",
    },
    "pa": {
        "may_be_emergency": "ਇਹ ਐਮਰਜੈਂਸੀ ਹੋ ਸਕਦੀ ਹੈ।",
        "call_now": "ਹੁਣੇ 112 ਜਾਂ 108 'ਤੇ ਫ਼ੋਨ ਕਰੋ, ਹਸਪਤਾਲ ਦੇ ਜਵਾਬ ਦੀ ਉਡੀਕ ਨਾ ਕਰੋ।",
        "looking_for": "ਅਸੀਂ ਇਸ ਲਈ ਹਸਪਤਾਲ ਲੱਭ ਰਹੇ ਹਾਂ: {need}।",
        "urgent": "ਅੱਜ ਹੀ ਡਾਕਟਰ ਨੂੰ ਦਿਖਾਓ, ਅਤੇ ਹਾਲਤ ਵਿਗੜੇ ਤਾਂ 112 ਜਾਂ 108 'ਤੇ ਫ਼ੋਨ ਕਰੋ।",
        "urgent_model_flagged": "ਅੱਜ ਹੀ ਡਾਕਟਰ ਨੂੰ ਦਿਖਾਓ, ਅਤੇ ਜੇ ਤੁਹਾਨੂੰ ਲੱਗੇ ਕਿ ਇਹ ਐਮਰਜੈਂਸੀ ਹੈ, ਤਾਂ ਹੁਣੇ 112 ਜਾਂ 108 'ਤੇ ਫ਼ੋਨ ਕਰੋ।",
        "routine": "ਆਮ ਓਪੀਡੀ ਵਿੱਚ ਦਿਖਾਉਣਾ ਠੀਕ ਰਹੇਗਾ, ਪਰ ਹਾਲਤ ਵਿਗੜੇ ਤਾਂ ਜਲਦੀ ਡਾਕਟਰ ਨੂੰ ਦਿਖਾਓ।",
        "partial_check": "ਸਾਡੀ ਸਵੈਚਾਲਿਤ ਜਾਂਚ ਤੁਹਾਡੇ ਸ਼ਬਦਾਂ ਵਿੱਚ ਖ਼ਤਰੇ ਦੀਆਂ ਕੁਝ ਨਿਸ਼ਾਨੀਆਂ ਖੁੰਝਾ ਸਕਦੀ ਹੈ, ਇਸ ਲਈ ਜੇ ਛਾਤੀ "
                         "ਵਿੱਚ ਦਰਦ, ਸਾਹ ਲੈਣ ਵਿੱਚ ਤਕਲੀਫ਼, ਬਹੁਤ ਖ਼ੂਨ ਵਗਣਾ ਜਾਂ ਬੇਹੋਸ਼ੀ ਹੋਵੇ, ਤਾਂ ਹੁਣੇ 112 ਜਾਂ 108 'ਤੇ ਫ਼ੋਨ ਕਰੋ।",
        "not_diagnosis": "ਇਹ ਡਾਕਟਰੀ ਨਿਦਾਨ ਨਹੀਂ ਹੈ।",
    },
}


def build_reply(*, language: str, urgency: str, need_code: str | None, red_flags: list[str],
                model_flagged_emergency: bool = False, rules_read_fully: bool = True) -> dict:
    """The patient-facing reply for a decided assessment. Deterministic: same inputs, same words."""
    lang = language if language in LANGUAGES else "en"
    s = SENTENCES[lang]
    parts: list[str] = []
    if urgency == "EMERGENCY":
        flag = next((c for c in red_flags if c in FLAG_MESSAGES[lang]), None)
        parts.append(FLAG_MESSAGES[lang][flag] if flag else s["may_be_emergency"])
        parts.append(s["call_now"])
    else:
        need = NEED_LABELS[lang].get(need_code or "GENERAL_CONSULTATION", NEED_LABELS[lang]["GENERAL_CONSULTATION"])
        parts.append(s["looking_for"].format(need=need))
        if urgency == "URGENT":
            parts.append(s["urgent_model_flagged"] if model_flagged_emergency else s["urgent"])
        elif rules_read_fully:
            parts.append(s["routine"])
        # The rules could not read (all of) the description: no reassurance, say which signs mean "call now".
        if not rules_read_fully:
            parts.append(s["partial_check"])
    parts.append(s["not_diagnosis"])
    return {"language": lang, "text": " ".join(parts), "source": "template", "template_version": TEMPLATE_VERSION,
            "translation_status": REVIEW_STATUS[lang]}


def reply_for(a) -> dict:
    """Reply for a stored ``SymptomAssessment`` (computed on read, so no schema change and no stored copy)."""
    lang = reply_language(a.input_mode, a.language, a.symptoms_text)
    return build_reply(
        language=lang, urgency=a.urgency, need_code=a.need_code, red_flags=list(a.red_flags or []),
        model_flagged_emergency=bool((a.extraction or {}).get("model_flagged_emergency")),
        rules_read_fully=rules_read_fully(a.symptoms_text, a.symptoms_text_en, lang))

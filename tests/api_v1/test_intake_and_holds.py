"""Find Care intake: symptom assessments (rules + model), referrals carrying intake, hospital bed holds,
separate sign-in portals and honest OTP delivery reporting."""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import text

from prana.core.rbac import Role
from prana.referrals import service as referrals
from prana.triage import engines


class FakeEngine:
    provider, model = "fake", "fake-model-1"

    def __init__(self, status="OK", data=None):
        self.status, self.data, self.prompts = status, data or {}, []

    def extract(self, prompt):
        self.prompts.append(prompt)
        if self.status != "OK":
            return engines.EngineResult(self.provider, self.model, self.status, 5, error="The model could not be reached")
        data = engines.validate_output(self.data)
        if data is None:
            return engines.EngineResult(self.provider, self.model, "INVALID_OUTPUT", 5)
        return engines.EngineResult(self.provider, self.model, "OK", 5, data)


@pytest.fixture
def model():
    holder = {}

    def use(**kw):
        holder["e"] = FakeEngine(**kw)
        engines.set_engine_for_tests(holder["e"])
        return holder["e"]

    yield use
    engines.set_engine_for_tests(None)


def _assess(client, patient, text_in, **extra):
    r = client.post("/api/v1/triage/assessments", headers=patient.headers, json={"symptoms_text": text_in, **extra})
    assert r.status_code == 201, r.text
    return r.json()


# ------------------------------------------------------------------ assessments
def test_red_flag_rules_override_a_model_that_says_routine(client, factory, model):
    m = model(data={"symptoms": [{"name": "chest pain"}], "need_code": "GENERAL_CONSULTATION",
                    "urgency": "ROUTINE", "summary_en": "Chest pain."})
    a = _assess(client, factory.patient(), "severe chest pain and sweating since 20 minutes", severity=9)
    assert a["decision"]["urgency"] == "EMERGENCY"
    assert a["decision"]["need"]["code"] == "CARDIAC_EMERGENCY"  # a red flag's need always wins
    assert [f["code"] for f in a["rules"]["red_flags"]] == ["CHEST_PAIN"]
    assert a["model"]["status"] == "OK" and a["model"]["extraction"]["symptoms"][0]["name"] == "chest pain"
    assert "severe chest pain" in m.prompts[0]


def test_model_can_raise_but_not_lower_urgency(client, factory, model):
    model(data={"symptoms": [{"name": "fever"}], "need_code": "CRITICAL_CARE", "urgency": "URGENT",
                "summary_en": "High fever, confused."})
    a = _assess(client, factory.patient(), "high fever and confused since morning")
    # Urgency is raised; the type of care stays with the rules' keyword match ("fever"), not the model's guess.
    assert a["decision"]["urgency"] == "URGENT" and a["decision"]["need"]["code"] == "GENERAL_CONSULTATION"
    assert any("more urgent" in b for b in a["decision"]["basis"])


def test_high_patient_severity_raises_routine_to_urgent(client, factory, model):
    model(status="UNAVAILABLE")
    a = _assess(client, factory.patient(), "bad stomach pain", severity=9)
    assert a["decision"]["urgency"] == "URGENT"


def test_model_unavailable_falls_back_to_rules_and_says_so(client, factory, model):
    model(status="UNAVAILABLE")
    a = _assess(client, factory.patient(), "fever and cough for two days", duration="1_3D", input_mode="SPEECH",
                language="hi-IN")
    assert a["model"]["status"] == "UNAVAILABLE" and a["model"]["extraction"] is None
    assert a["model"]["error"]
    assert a["decision"]["need"]["code"] == "GENERAL_CONSULTATION" and a["decision"]["urgency"] == "ROUTINE"
    assert a["reported"]["input_mode"] == "SPEECH" and a["reported"]["duration"] == "1_3D"


def test_invalid_model_values_are_dropped_not_guessed(client, factory, model):
    model(data={"symptoms": [{"name": "rash"}], "need_code": "MAKE_ME_A_DIAGNOSIS", "urgency": "ROUTINE",
                "summary_en": "Rash."})
    a = _assess(client, factory.patient(), "itchy rash on arm")
    assert a["model"]["status"] == "OK" and a["model"]["extraction"]["need_code"] is None
    model(data={"urgency": "WHENEVER", "need_code": "FRACTURE", "symptoms": [], "summary_en": "x"})
    b = _assess(client, factory.patient(), "itchy rash on arm")
    assert b["model"]["status"] == "INVALID_OUTPUT"


def test_rules_engine_is_used_when_no_model_is_configured(client, factory):
    engines.set_engine_for_tests(engines.RulesEngine())
    try:
        a = _assess(client, factory.patient(), "he can't breathe")
        assert a["model"]["provider"] == "rules" and a["model"]["status"] == "DISABLED"
        assert a["decision"]["urgency"] == "EMERGENCY"
        assert client.get("/api/v1/triage/status").json()["model_configured"] is False
    finally:
        engines.set_engine_for_tests(None)


def test_assessments_are_private_to_their_patient(client, factory, model):
    model(status="UNAVAILABLE")
    a = _assess(client, factory.patient(), "headache")
    other = factory.patient()
    assert client.get(f"/api/v1/triage/assessments/{a['id']}", headers=other.headers).status_code == 404
    staff = factory.user(Role.HOSPITAL_ADMIN, hospital=factory.hospital())
    assert client.post("/api/v1/triage/assessments", headers=staff.headers,
                       json={"symptoms_text": "headache"}).status_code == 403
    assert client.post("/api/v1/triage/assessments", json={"symptoms_text": "headache"}).status_code == 401


# ------------------------------------------------------------------ referrals with intake + bed holds
def _hospital_with_icu(client, factory, *, total=4, occupied=2, name=None):
    h = factory.hospital(name=name)
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    r = client.put(f"/api/v1/hospitals/{h.id}/resources/ICU_BED", headers=admin.headers,
                   json={"total_capacity": total, "occupied": occupied})
    assert r.status_code in (200, 201), r.text
    return h, admin


def _icu(client, h, admin):
    rows = client.get(f"/api/v1/hospitals/{h.id}/resources", headers=admin.headers).json()
    rows = rows["items"] if isinstance(rows, dict) else rows
    return next(x for x in rows if x["resource_code"] == "ICU_BED")


def test_referral_carries_intake_to_the_hospital_and_is_idempotent(client, factory, model):
    model(data={"symptoms": [{"name": "breathlessness"}], "need_code": "BREATHING_DIFFICULTY",
                "urgency": "EMERGENCY", "summary_en": "Breathless since yesterday.",
                "follow_up_questions": ["Are your lips blue?"]})
    h, admin = _hospital_with_icu(client, factory)
    patient = factory.patient(name="Ravi Kumar")
    a = _assess(client, patient, "difficulty breathing since yesterday", severity=7, allergies="penicillin")
    key = uuid.uuid4().hex
    body = {"hospital_id": str(h.id), "assessment_id": a["id"], "urgency": "ROUTINE", "share_consent": True,
            "bed_hold_requested": True, "client_request_id": key}
    r1 = client.post("/api/v1/referrals", headers=patient.headers, json=body)
    assert r1.status_code == 201, r1.text
    r2 = client.post("/api/v1/referrals", headers=patient.headers, json=body)  # network retry
    assert r2.status_code == 201 and r2.json()["id"] == r1.json()["id"]
    ref = r1.json()
    assert ref["urgency"] == "EMERGENCY"  # never less urgent than the assessment
    assert ref["bed_hold"]["requested"] is True and ref["bed_hold"]["active"] is False

    inbox = client.get(f"/api/v1/hospitals/{h.id}/referrals", headers=admin.headers).json()["items"]
    assert len(inbox) == 1
    seen = inbox[0]
    assert seen["patient"]["full_name"] == "Ravi Kumar" and seen["patient"]["phone_verified"] is True
    assert seen["assessment"]["reported"]["allergies"] == "penicillin"
    assert seen["assessment"]["model"]["extraction"]["summary_en"] == "Breathless since yesterday."
    assert [f["code"] for f in seen["assessment"]["rules"]["red_flags"]] == ["BREATHING"]

    # Another hospital never sees it.
    h2, admin2 = _hospital_with_icu(client, factory)
    assert client.get(f"/api/v1/hospitals/{h2.id}/referrals", headers=admin2.headers).json()["items"] == []
    assert client.get(f"/api/v1/hospitals/{h.id}/referrals", headers=admin2.headers).status_code == 404


def test_someone_elses_assessment_cannot_be_attached(client, factory, model):
    model(status="UNAVAILABLE")
    h, _ = _hospital_with_icu(client, factory)
    a = _assess(client, factory.patient(), "headache")
    r = client.post("/api/v1/referrals", headers=factory.patient().headers,
                    json={"hospital_id": str(h.id), "assessment_id": a["id"], "share_consent": True})
    assert r.status_code == 404


def test_confirm_with_bed_hold_reserves_and_release_returns_the_bed(client, factory, model, db):
    model(status="UNAVAILABLE")
    h, admin = _hospital_with_icu(client, factory, total=4, occupied=2)
    patient = factory.patient()
    ref = client.post("/api/v1/referrals", headers=patient.headers, json={
        "hospital_id": str(h.id), "need_code": "CRITICAL_CARE", "share_consent": True,
        "bed_hold_requested": True}).json()
    opts = client.get(f"/api/v1/hospitals/{h.id}/referrals/bed-options", headers=admin.headers).json()["items"]
    assert opts == [opts[0]] and opts[0]["code"] == "ICU_BED" and opts[0]["available"] == 2

    r = client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/respond", headers=admin.headers,
                    json={"decision": "CONFIRMED", "hold_resource_code": "ICU_BED", "note": "Gate 2"})
    assert r.status_code == 200, r.text
    assert r.json()["bed_hold"]["active"] is True and r.json()["is_bed_reserved"] is True
    icu = _icu(client, h, admin)
    assert icu["reserved"] == 1 and icu["available"] == 1

    mine = client.get(f"/api/v1/referrals/{ref['id']}", headers=patient.headers).json()
    assert mine["bed_hold"]["active"] is True and mine["bed_hold"]["resource_name"] == "ICU bed"
    note = client.get("/api/v1/notifications", headers=patient.headers).json()["items"][0]
    assert "holding a icu bed" in note["body"].lower()

    rel = client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/release-hold", headers=admin.headers,
                      json={"reason": "NO_SHOW"})
    assert rel.status_code == 200 and rel.json()["bed_hold"]["release_reason"] == "NO_SHOW"
    icu = _icu(client, h, admin)
    assert icu["reserved"] == 0 and icu["available"] == 2
    again = client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/release-hold", headers=admin.headers,
                        json={"reason": "RELEASED"})
    assert again.status_code == 409


def test_bed_hold_is_refused_when_none_is_available(client, factory, model):
    h, admin = _hospital_with_icu(client, factory, total=2, occupied=2)
    patient = factory.patient()
    ref = client.post("/api/v1/referrals", headers=patient.headers,
                      json={"hospital_id": str(h.id), "share_consent": True, "bed_hold_requested": True}).json()
    r = client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/respond", headers=admin.headers,
                    json={"decision": "CONFIRMED", "hold_resource_code": "ICU_BED"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "NO_BED_AVAILABLE"
    # Nothing was half-applied: still open, no reservation.
    assert client.get(f"/api/v1/referrals/{ref['id']}", headers=patient.headers).json()["status"] == "SUBMITTED"
    assert _icu(client, h, admin)["reserved"] == 0
    bad = client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/respond", headers=admin.headers,
                      json={"decision": "CONFIRMED", "hold_resource_code": "VENTILATOR"})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "HOLD_RESOURCE_INVALID"


def test_expired_bed_holds_are_released_by_the_worker(client, factory, db):
    h, admin = _hospital_with_icu(client, factory, total=3, occupied=0)
    patient = factory.patient()
    ref = client.post("/api/v1/referrals", headers=patient.headers,
                      json={"hospital_id": str(h.id), "share_consent": True}).json()
    client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/respond", headers=admin.headers,
                json={"decision": "CONFIRMED", "hold_resource_code": "ICU_BED"})
    assert _icu(client, h, admin)["reserved"] == 1
    db.execute(text("UPDATE referral_requests SET bed_hold_expires_at = now() - interval '1 minute', "
                    "bed_held_at = now() - interval '2 hours' WHERE id = :i"), {"i": ref["id"]})
    db.commit()
    assert referrals.expire_holds(db) == 1
    assert _icu(client, h, admin)["reserved"] == 0
    got = client.get(f"/api/v1/referrals/{ref['id']}", headers=patient.headers).json()
    assert got["bed_hold"]["release_reason"] == "EXPIRED" and got["status"] == "CONFIRMED"
    assert referrals.expire_holds(db) == 0


def test_hospital_contact_and_info_request_actions(client, factory):
    h, admin = _hospital_with_icu(client, factory)
    patient = factory.patient()
    ref = client.post("/api/v1/referrals", headers=patient.headers,
                      json={"hospital_id": str(h.id), "share_consent": True}).json()
    url = f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/actions"
    assert client.post(url, headers=admin.headers, json={"kind": "INFO_REQUESTED"}).status_code == 422
    r = client.post(url, headers=admin.headers, json={"kind": "INFO_REQUESTED", "note": "Is the patient diabetic?"})
    assert r.status_code == 200 and r.json()["status"] == "SUBMITTED"
    assert r.json()["timeline"][-1]["kind"] == "INFO_REQUESTED"
    client.post(url, headers=admin.headers, json={"kind": "CONTACTED"})
    client.post(url, headers=admin.headers, json={"kind": "NOTE", "note": "internal: bed 4 being cleaned"})
    mine = client.get(f"/api/v1/referrals/{ref['id']}", headers=patient.headers).json()
    assert all(e["kind"] != "NOTE" for e in mine["timeline"])  # internal notes stay internal
    theirs = client.get(f"/api/v1/hospitals/{h.id}/referrals", headers=admin.headers).json()["items"][0]
    assert theirs["timeline"][-1]["kind"] == "NOTE"
    titles = [n["title"] for n in client.get("/api/v1/notifications", headers=patient.headers).json()["items"]]
    assert any("needs more information" in t for t in titles) and any("contacted you" in t for t in titles)
    staff_elsewhere = factory.user(Role.HOSPITAL_STAFF, hospital=factory.hospital())
    assert client.post(url, headers=staff_elsewhere.headers, json={"kind": "CONTACTED"}).status_code == 404


# ------------------------------------------------------------------ portals, MFA, OTP honesty
def test_platform_and_organisation_sign_in_are_separate(client, factory):
    from .conftest import PASSWORD

    op = factory.user(Role.PLATFORM_ADMIN, login=False)
    staff = factory.user(Role.HOSPITAL_ADMIN, hospital=factory.hospital(), login=False)
    r = client.post("/api/v1/auth/login", json={"email": op.email, "password": PASSWORD, "portal": "organisation"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "USE_PLATFORM_SIGN_IN"
    r = client.post("/api/v1/auth/login", json={"email": staff.email, "password": PASSWORD, "portal": "platform"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "USE_ORGANISATION_SIGN_IN"
    assert client.post("/api/v1/auth/login", json={"email": op.email, "password": PASSWORD,
                                                   "portal": "platform"}).status_code == 200
    assert client.post("/api/v1/auth/login", json={"email": staff.email, "password": PASSWORD,
                                                   "portal": "organisation"}).status_code == 200
    # A wrong password is still just "incorrect" on either page (no account probing).
    r = client.post("/api/v1/auth/login", json={"email": op.email, "password": "wrong", "portal": "organisation"})
    assert r.status_code == 401


def test_platform_operators_need_mfa_even_in_development(client, factory, monkeypatch):
    from prana.core.config import get_settings

    monkeypatch.setattr(get_settings(), "platform_admin_require_mfa", True)
    monkeypatch.setattr(get_settings(), "require_mfa", False)
    op = factory.user(Role.PLATFORM_ADMIN)
    r = client.get("/api/v1/admin/users", headers=op.headers)
    assert r.status_code == 403 and r.json()["error"]["code"] == "MFA_REQUIRED"
    staff = factory.user(Role.HOSPITAL_ADMIN, hospital=factory.hospital())
    assert client.post("/api/v1/realtime/ticket", headers=staff.headers).status_code == 200


def test_otp_response_reports_real_delivery_only(client, monkeypatch):
    from prana.core.config import get_settings
    from prana.notifications import providers

    providers.set_providers_for_tests(sms=providers.ConsoleSmsProvider())
    try:
        r = client.post("/api/v1/auth/otp/request", json={"phone": "9876500001"})
        assert r.status_code == 200
        assert r.json()["sent"] is False and r.json()["delivery"] == "development_log"
        assert "dev_code" not in r.json()  # PRANA_ENV=test: never echoed
        monkeypatch.setattr(get_settings(), "otp_dev_echo", True)
        monkeypatch.setattr(get_settings(), "env", "development")
        r = client.post("/api/v1/auth/otp/request", json={"phone": "9876500002"})
        code = r.json()["dev_code"]
        ok = client.post("/api/v1/auth/otp/verify", json={"phone": "9876500002", "code": code,
                                                         "full_name": "Dev Tester", "accept_terms": True})
        assert ok.status_code == 200, ok.text
    finally:
        providers.set_providers_for_tests(None)


def test_unsafe_settings_are_refused_in_production(monkeypatch):
    from prana.core.config import Settings

    s = Settings(PRANA_ENV="production", JWT_SECRET="x" * 40, FIELD_ENCRYPTION_KEY="k", OTP_PROVIDER="msg91",
                 SMS_PROVIDER="msg91", EMAIL_PROVIDER="smtp", COOKIE_SECURE=True, CORS_ORIGINS="https://a.example",
                 OTP_DEV_ECHO=True, PLATFORM_ADMIN_REQUIRE_MFA=False)
    with pytest.raises(RuntimeError) as exc:
        s.validate_for_environment()
    assert "OTP_DEV_ECHO" in str(exc.value) and "PLATFORM_ADMIN_REQUIRE_MFA" in str(exc.value)


def test_abha_status_is_honest_when_not_configured(client, factory):
    r = client.get("/api/v1/patients/me/abha", headers=factory.patient().headers)
    assert r.status_code == 200 and r.json()["available"] is False


def test_hold_window_setting(client, factory, monkeypatch):
    from prana.core.config import get_settings

    monkeypatch.setattr(get_settings(), "bed_hold_minutes", 15)
    h, admin = _hospital_with_icu(client, factory)
    patient = factory.patient()
    ref = client.post("/api/v1/referrals", headers=patient.headers,
                      json={"hospital_id": str(h.id), "share_consent": True}).json()
    r = client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/respond", headers=admin.headers,
                    json={"decision": "CONFIRMED", "hold_resource_code": "ICU_BED"}).json()
    from datetime import datetime

    held = datetime.fromisoformat(r["bed_hold"]["held_at"])
    exp = datetime.fromisoformat(r["bed_hold"]["expires_at"])
    assert exp - held == timedelta(minutes=15)


def test_env_comment_values_are_ignored(monkeypatch):
    from prana.core.config import Settings

    monkeypatch.setenv("PRANA_REQUIRE_MFA", "# empty = enforced in staging/production")
    monkeypatch.setenv("GEMINI_API_KEY", "# optional conversational triage")
    monkeypatch.setenv("OTP_DEV_ECHO", "")
    s = Settings()
    assert s.require_mfa is None and s.gemini_api_key is None and s.otp_dev_echo is False
    monkeypatch.setenv("PRANA_REQUIRE_MFA", "")
    assert Settings().require_mfa is None


def test_cli_reset_access_clears_mfa_and_sessions(client, factory, db):
    from prana import cli
    from prana.identity.models import RefreshToken

    from .conftest import PASSWORD

    op = factory.user(Role.PLATFORM_ADMIN, mfa=True)  # signed in once: has a live refresh token
    r = client.post("/api/v1/auth/login", json={"email": op.email, "password": PASSWORD})
    assert r.json().get("mfa_required") is True
    cli.reset_access(op.email, set_password=False)
    db.expire_all()
    assert db.query(RefreshToken).filter(RefreshToken.user_id == op.user_id, RefreshToken.revoked_at.is_(None)).count() == 0
    r = client.post("/api/v1/auth/login", json={"email": op.email, "password": PASSWORD})
    assert r.status_code == 200 and "access_token" in r.json()  # no TOTP now: must enrol again
    assert db.execute(text("SELECT count(*) FROM audit_logs WHERE action = 'user.access_reset'")).scalar() == 1

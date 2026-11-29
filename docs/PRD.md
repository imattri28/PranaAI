# Prana AI — Product Requirements Document

| | |
|---|---|
| **Product** | Prana AI — real-time healthcare resource intelligence & hospital coordination platform |
| **Initial geography** | Jammu & Kashmir, India (pilot: one district cluster — Jammu / Reasi / Udhampur) |
| **Expansion target** | All Indian states (state/district model is data-driven, not hard-coded) |
| **Document status** | v1.0, 2026-11-29. Living document — update alongside the code. |

> **Core principle:** every hospital connected, every resource visible, every patient closer to appropriate care.

---

## 1. Problem

In hill districts of J&K, patients and families lose critical time travelling to facilities that turn out to have
no free ICU bed, no ventilator, no CT scanner or no specialist on duty ("hospital hopping"). Hospitals already
know their capacity — in an HMIS, a spreadsheet or a ward register — but that knowledge does not reach patients,
referring doctors or district/state health authorities in time.

## 2. Vision

A permissioned, source-labelled, freshness-aware **resource availability layer** that:

1. lets hospitals publish beds, equipment, services and doctor duty status through the channel they already use
   (portal, REST API, CSV, or an authorised HMIS connector);
2. lets patients find a facility that *appears capable* of the care they need, with honest freshness labels;
3. lets hospitals confirm or decline patient requests — the hospital always makes the final admission decision;
4. gives district and state authorities an aggregated, near-real-time view of capacity and reporting health.

## 3. What already exists (Prana AI v0, retained)

Prana AI began as an emergency-triage prototype. These features are working and are **kept** as the
"Emergency & Clinic" modules, served on the legacy `/api/*` surface while being migrated:

| Feature | Module | Status |
|---|---|---|
| Rule-based multilingual emergency triage (ESI) with optional LLM escalation-only | `backend/main.py`, `gemini_triage.py` | Working |
| Mountain-aware hospital ranking (gradient-adjusted travel) | `main.py`, `osrm_router.py` | Working |
| 15-minute ER bed soft-lock + ER dashboard WebSocket | `main.py` | Working |
| ICU bed forecast (XGBoost on synthetic data, heuristic fallback) | `ml_predictor.py` | Working (synthetic) |
| OPD booking, check-in, encounter, billing (OpenEMR-modelled) | `clinic.py` | Working |
| Patient email/phone auth with sessions, rate limiting | `patient_auth.py`, `auth_*.py` | Working |
| Ambulance tracking, family emergency circle | `ambulance.py`, `family_circle.py` | Working (demo) |

## 4. Users & roles

| Role | Scope | Key needs | Can never |
|---|---|---|---|
| **Patient / caregiver** | Self | Find suitable care nearby; see freshness; request confirmation; manage consent | See other patients; see internal hospital notes |
| **Hospital administrator** | One hospital (tenant) | Manage profile, departments, doctors, rosters, resources, integrations, staff; respond to requests | Touch another hospital's data |
| **Hospital staff** | One hospital | Update assigned resources & doctor availability; respond to requests | Manage integrations or staff |
| **District authority** | One district | Aggregated district capacity, reporting health, shortages, reports | See patient-level data by default |
| **State authority** | One state | Statewide aggregates, district comparison, trends | See patient-level data by default |
| **Platform super administrator** | Platform | Verify hospitals, onboard, manage users/integrations, audit, platform health | Silently change hospital resource data (all corrections audited) |

All permissions are enforced **in the backend**. The UI hides what a role cannot do, but never relies on that.

## 5. MVP scope & acceptance criteria

| # | Area | Requirement | Acceptance criteria |
|---|---|---|---|
| 1 | Hospital registry | Profile, type, ownership, address, district, coordinates, contacts, operating hours, verification | Only `VERIFIED` hospitals carry the verified label; unverified are hidden from patient search by default |
| 2 | Resource inventory | Beds & equipment with total / out-of-service / occupied / reserved; operational & available **derived** | DB rejects `occupied + reserved + out_of_service > total`; available is never client-supplied |
| 3 | Services & departments | Capability catalogue per hospital, distinct from current availability | Search filters on capability; availability shown separately |
| 4 | Doctors & rosters | Registry, assignments, duty shifts (on duty / on call / emergency / leave / unavailable) | A shift is *scheduled* until staff *confirm* it; UI labels the difference |
| 5 | Integration gateway | Portal, REST (scoped API keys), CSV preview→commit, connector contract | Every source maps to the canonical event; duplicates (same event id) are no-ops; history kept |
| 6 | Freshness | Per-resource-type thresholds, overridable per hospital | Stale records display **STALE**, are never shown as live, and are penalised in ranking |
| 7 | Real-time | Changes pushed to dashboards via SSE | Hospital/command-centre views update without reload |
| 8 | Discovery & matching | Location + need → hard filters → explainable ranking | Each result lists *why* it matched and its data age; emergency red flags show 112/108 guidance immediately |
| 9 | Referral / confirmation | Patient request → hospital acknowledges / confirms / declines; expiry | A request never reserves a bed; "confirmed" only after a hospital user responds |
| 10 | Command centre | State → district → hospital aggregates, shortages, reporting health, map | No patient identifiers in any aggregate response |
| 11 | Security & audit | RBAC, tenant isolation, MFA for privileged roles, append-only audit log | Cross-tenant tests pass; every sensitive mutation writes an audit row |
| 12 | Notifications | In-app + SMS + email via provider abstraction | Referral status changes notify the patient |

## 6. Non-goals (MVP)

Autonomous diagnosis; automatic admission or bed allocation; replacing HMIS/EMR; exchanging patient health records
(ABDM HIE-CM) by default; insurance/claims; paid placement in ranking (never for emergency ranking).

## 7. Non-functional requirements

| Quality | Target |
|---|---|
| Availability | 99.5 % monthly for the pilot |
| Latency | p95 < 500 ms for common read APIs at pilot load |
| Freshness | Configurable per resource type and hospital; exact "last updated" always shown |
| Security | TLS, encryption at rest, MFA for privileged users, tenant isolation, scoped integration keys |
| Recovery | Daily backups + tested restore; RPO ≤ 24 h, RTO ≤ 4 h for pilot (to be confirmed) |
| Accessibility | Mobile-first, low-bandwidth friendly, WCAG 2.1 AA-informed; never colour-only status |
| Audit | Append-only, hash-chained audit trail for sensitive operations |
| Localisation | English first; Hindi next; Urdu/Dogri after user research |

## 8. Success metrics

Data freshness (share of resources updated within window) · sampled accuracy vs hospital confirmation ·
facility activation (verified + first valid update) · request confirmation time · search usefulness
(≥1 capability match) · integration reliability (applied / expected events) · safety incidents (target: zero).

## 9. Safety, legal & honesty constraints

- Prana AI is **decision support, not a medical device**. It does not diagnose.
- Emergency red-flag rules and the specialty taxonomy **require sign-off by a clinical advisor** before a live pilot.
- "Reported available" ≠ "confirmed". Only a hospital response confirms anything.
- Prana AI is **not** ABDM certified or integrated. ABDM/HFR/HPR/UHI adapters are designed but not claimed until
  sandbox onboarding, testing and authorisation are complete.
- DPDP Act 2023, state rules and ABDM policies need legal review; technical controls alone do not equal compliance.
- All seeded hospitals, doctors and patients are **synthetic** and flagged `is_synthetic = true`; the seed script
  refuses to run when `PRANA_ENV=production`.
- No real hospital integration is claimed until a hospital has authorised and tested it under a data-sharing agreement.

## 10. Open questions

1. Pilot hospitals and data-sharing agreements (prerequisite, not a technical task).
2. Clinical advisor for red-flag wording and capability taxonomy.
3. SMS provider (MSG91 adapter exists; DLT template registration needed in India).
4. Hosting region & managed PostgreSQL provider (data localisation).

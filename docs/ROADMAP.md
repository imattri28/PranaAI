# Prana AI — Development Roadmap & Risk Register

Each phase ends with a working application, green tests, and updated docs.

| Phase | Scope | Exit criteria |
|---|---|---|
| **0. Stabilise v0** | Fix audited legacy defects (OTP verify, reset lockout, ambulance WS, orphan tokens); keep reference docs & scratch files out of git | Legacy suite green with regression tests |
| **1. Foundation** | PostgreSQL/PostGIS + Redis in Compose; `backend/prana` core (settings, DB, errors, JSON logs, request IDs, metrics); Alembic; identity (OTP, password + TOTP MFA, JWT + rotating refresh); RBAC + tenant scope; audit log; frontend TS + router + design system | Auth, RBAC & tenant-isolation tests pass against real PostgreSQL |
| **2. Hospital management** | Registry, verification workflow, districts, departments, services; resource catalogue & inventory; doctors, assignments, duty shifts + confirmation; hospital portal screens | Admin can onboard → verify → manage resources and rosters; constraint tests pass |
| **3. Integration** | Scoped API keys; canonical event ingestion with idempotency & dedupe; CSV preview → commit; outbox worker; Redis pub/sub; SSE; stale detection; sync health; reference connector agent | Duplicate/concurrent/stale tests pass; dashboard updates live |
| **4. Patient platform** | Patient profile & consent; PostGIS discovery; red-flag rules; explainable matching; referral workflow with expiry; notifications | Patient finds, requests, and sees hospital confirmation end-to-end |
| **5. Command centre** | District/state aggregates, shortages, reporting health, map, trends (hourly snapshots), reports export | Aggregates contain no patient identifiers (tested) |
| **6. Security & deployment** | Threat model, CI (lint, tests, dependency audit), backups & restore script, production config validation, deployment guide | CI green; restore drill documented |
| **7. Advanced** | ABDM sandbox (HFR/HPR/ABHA), FHIR adapters, HMIS connectors, Hindi/Urdu, validated AI features | Only after authorisation & clinical/legal review |

## Status (2026-11-29)

| Phase | Status |
|---|---|
| 0–5 | **Built and tested** — legacy fixes, platform foundation, hospital management, integration gateway (API, CSV, reference agent, SSE), patient platform, command centre, all five web interfaces |
| 6 | **Largely done** — CI workflow, threat model, metrics + alerts, backup/restore drill, production config guard. Open: CI has not yet run on GitHub (branch not pushed); MSG91/SMTP need live credentials; PostgreSQL RLS; MFA recovery flow |
| 7 | Not started — requires authorisation, clinical and legal review |

### Update (2026-11-29, Find Care intake)

Done: separate Hospital & authority and platform-operator sign-in (server-enforced), operator MFA always on,
`reset-access` recovery command; Find Care behind patient OTP with prefilled details, speech input, red-flag
rules + optional model (Gemini/Ollama) stored as assessments; requests carry the intake; hospital-placed bed holds
with expiry; inbox actions (contacted / request info / internal note); overview capacity chart; honest OTP
delivery reporting; env/compose fixes (MSG91 settings reached no container; comment text was read as values).

Blocked on external services: real SMS (MSG91 account + DLT templates), a valid Gemini key (or a local Ollama
model) for model-based extraction, ABDM sandbox onboarding for ABHA. Not yet ported from the legacy web app:
OPD booking, patient records, family circle, low-bandwidth SMS/USSD mode (they run on the legacy in-memory
hospital set, not on verified v1 hospitals). Field-level publishing controls per hospital are not built; what is
published today is fixed and listed on the hospital overview.

### Update (2026-11-30, maps, local AI, merged Find Care)

Done: emergency merged into Find Care (one entry point; call buttons need no sign-in); offline J&K basemap and OSRM
road routing from OpenStreetMap (`scripts/prepare_maps.sh`); urgency-specific ranking weights; 337 real J&K
hospitals listed from OpenStreetMap (no availability claimed); local Whisper speech-to-text with Hindi/Urdu
translation; local `qwen2.5:3b` symptom model (GPU optional) with one-level urgency cap; `scripts/eval_triage.py`.

Still open: OPD booking, patient records, family circle and low-bandwidth SMS/USSD from the legacy web app; field-level
publishing controls; real SMS (MSG91 + DLT); ABDM sandbox; few OpenStreetMap hospitals have phone numbers — a
verified directory (e.g. NHA Health Facility Registry, once integrated) should replace or enrich it.

### Update (2026-11-30, browser tests, claims, OPD)

Done: Playwright suite (21 tests) run in CI against the Compose stack; hospitals can claim their OpenStreetMap
listing; per-hospital publication controls enforced server-side; OPD visit requests with tokens; My records;
family contacts with patient-initiated SMS. Still open: low-bandwidth SMS/USSD (needs gateway + short code),
real SMS/email credentials, ABDM sandbox, clinical sign-off of the red-flag rules, HTTPS deployment.

Next engineering priorities: browser end-to-end tests (Playwright) for the main journeys, Hindi localisation,
retention jobs (DATABASE.md §5) after legal review, migrating the remaining legacy `/api/*` endpoints.

## Technical risk register

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 | Hospitals report infrequently → stale data mistaken for live | Patient harm | Read-time freshness status, STALE label, ranking penalty, reminders to hospitals |
| R2 | Red-flag rules incomplete / wrong wording | Patient harm | Rules are conservative (over-trigger), versioned, flagged "pending clinical review"; 112/108 always visible |
| R3 | Cross-tenant data leak (IDOR) | Privacy breach | Scope check in every service; tenant-isolation test suite; RLS as later defence in depth |
| R4 | Duplicate / out-of-order HMIS events | Wrong counts | Unique event ids, source timestamps, reject older-than-current, optimistic versions |
| R5 | Concurrent updates to one resource | Lost update | `SELECT … FOR UPDATE` + version check; concurrency test |
| R6 | OTP abuse / SMS cost attacks | Cost, lockout | Per-phone & per-IP rate limits, resend cooldown, attempt caps, CAPTCHA hook |
| R7 | Legacy v0 endpoints with weak auth (open lock release, phone-keyed records) | Privacy | Documented in SECURITY.md; migrate to v1 auth; restrict in production profile |
| R8 | ABDM/UHI requirements change | Rework | Adapters behind interfaces; no coupling of core model to ABDM payloads |
| R9 | Single PostgreSQL = SPOF | Downtime | Managed HA Postgres, backups, restore drills; read model/Redis cache degrade gracefully |
| R10 | Synthetic demo data leaks into production | Misinformation | `is_synthetic` flag, seed refuses in production, UI "Demo data" badge |

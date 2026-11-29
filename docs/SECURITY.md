# Prana AI — Security Architecture & Threat Model

This document describes the security controls as they exist in the code today, and it lists the known gaps.
Each control names the file that implements it.
**Residual risks are labelled ⚠.** They are not mitigated, or only partly mitigated, and must be addressed before any real deployment with patient or hospital data.

Scope: the v1 platform (`backend/prana/**`, `/api/v1`), the worker, the nginx web tier, the reference integration agent and the legacy `/api/*` surface (section 9).

---

## 1. Assets

| Asset | Examples | Sensitivity |
|---|---|---|
| Patient identity and contact | name, mobile number, year of birth, gender, emergency contact | Personal data |
| Patient requests | referral notes, need or specialty, urgency, consent ledger | Sensitive personal (health-related) data |
| Credentials and secrets | Argon2id password hashes, TOTP secrets, refresh-token hashes, API-key hashes, `JWT_SECRET`, `FIELD_ENCRYPTION_KEY`, provider keys | Critical |
| Hospital operational data | bed and equipment counts, services, rosters, doctor registration numbers | Integrity-critical: wrong data can misdirect patients |
| Authority analytics | district and state aggregates, shortage lists | Operational, aggregate only |
| Audit trail | `audit_logs` (hash-chained) | Integrity-critical evidence |
| Availability of the service | discovery and referrals during emergencies | Safety-relevant |

## 2. Trust boundaries

```text
 Browser / PWA ──HTTPS──▶ [TLS terminator, provided by the host] ──▶ nginx (SPA + reverse proxy, security headers)
                                                                     │  /api/*, /api/v1/realtime/stream (SSE), /ws/*
                                                                     ▼
 Hospital system / agent ──HTTPS, X-Api-Key──────────────────────▶ API (FastAPI, uvicorn) ──▶ PostgreSQL/PostGIS
                                                                     │                    └─▶ Redis (rate limits, pub/sub)
                                                 Worker (outbox, expiry, stale alerts, snapshots) ──▶ PostgreSQL, Redis
                                                                     │
                                                                     └─▶ MSG91 (SMS/OTP), SMTP (email): outbound only
```

| Boundary | Trust assumption |
|---|---|
| Browser ↔ nginx | Untrusted client. All input is validated server-side. Tokens are bearer credentials |
| nginx ↔ API | Same private network. nginx sets `X-Forwarded-For` and `X-Forwarded-Proto`. The API port is bound to loopback in Compose |
| API ↔ PostgreSQL | One application role. There is **no row-level security** (⚠ R-05). Isolation is enforced in application code |
| API / worker ↔ Redis | Trusted, private network, no authentication configured in Compose. It holds rate-limit counters and event fan-out only, no primary data |
| API ↔ MSG91 / SMTP | Outbound HTTPS or SMTP with credentials from the environment. The OTP code is sent in the provider payload |
| Hospital ↔ API | Untrusted network, authenticated by a scoped API key. Outbound from the hospital only; Prana never connects into hospital networks |

## 3. Authentication

| Control | Implementation | Location |
|---|---|---|
| Password hashing | Argon2id (argon2-cffi defaults, rehashed on login when parameters change). A dummy hash equalises timing for unknown accounts | `core/security.py` |
| Password policy | 10–128 characters, at least 3 of 4 character classes | `core/security.py::validate_password_strength` |
| Lockout | 5 consecutive failures → account locked for 15 min (`ACCOUNT_LOCKED`). The lock is audited (`user.locked`) | `identity/service.py::password_login`, `core/config.py` |
| Patient OTP | 6 random digits, stored as HMAC-SHA256 (keyed), valid 5 min, 5 attempts, 60 s resend cooldown. Older codes are invalidated on resend. Constant-time compare | `identity/service.py::request_otp/verify_otp` |
| OTP is patient-only | Privileged accounts are refused on the OTP path (`STAFF_LOGIN_REQUIRED`) | `identity/service.py::verify_otp` |
| TOTP MFA | RFC 6238 with ±1 step. The secret is encrypted with Fernet. Activation revokes all earlier sessions. The challenge token lives 5 min | `identity/service.py`, `core/security.py` |
| MFA enforcement | Privileged roles get `403 MFA_REQUIRED` everywhere except MFA enrolment, `/me` and logout, when `PRANA_REQUIRE_MFA=true` or the environment is staging or production | `core/deps.py::_enforce_mfa` |
| Access tokens | HS256 JWT, 15 min, with issuer, audience and `typ` checked, and `exp`, `sub`, `typ` required | `core/security.py` |
| Refresh tokens | Opaque, 32 random bytes, stored as SHA-256, 14 days, rotated on each use. **Reuse of a rotated token revokes the whole family** and is audited | `identity/service.py::refresh` |
| Session cookies | `prana_rt`: HttpOnly, `SameSite=Strict`, `Path=/api/v1/auth`, `Secure` (required in production). CSRF double-submit through the `prana_csrf` cookie and the `X-Prana-CSRF` header on refresh and logout | `identity/router.py` |
| Immediate revocation | The principal is reloaded from the DB on every request. Disabled users and revoked roles are rejected even with a valid JWT. Password change, role revocation and account disable revoke refresh tokens | `core/deps.py::load_user_principal`, `identity/*` |
| Invitations | JWT valid 72 h. Single use, because the token embeds a fingerprint of the password hash at issue time. Links are emailed; the API echoes them back only in development and test | `identity/service.py` |
| API keys | `prk_<lookup>_<secret>` (256-bit secret). Only the SHA-256 hash and the prefix are stored. Constant-time compare. Expiry (≤ 730 days), rotation, revocation | `core/security.py`, `core/deps.py::integration_principal` |
| SSE tickets | 60 s JWT, `typ=stream`, so long-lived tokens never appear in URLs | `identity/router.py::stream_ticket` |

## 4. Authorisation

### 4.1 RBAC matrix (`core/rbac.py`)

| Permission | PATIENT | HOSPITAL_STAFF | HOSPITAL_ADMIN | DISTRICT_AUTH | STATE_AUTH | PLATFORM_ADMIN |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `patient.self`, `referral.create` | ✔ | | | | | |
| `hospital.view` | | ✔ | ✔ | | | ✔ |
| `resources.update`, `schedules.confirm`, `referrals.respond`, `analytics.hospital` | | ✔ | ✔ | | | |
| `hospital.profile.manage`, `hospital.staff.manage`, `resources.configure`, `services.manage`, `doctors.manage`, `schedules.manage`, `integrations.manage`, `imports.run` | | | ✔ | | | |
| `analytics.district` | | | | ✔ | ✔ | ✔ |
| `analytics.state` | | | | | ✔ | ✔ |
| `platform.hospitals.verify`, `platform.hospitals.create`, `platform.users.manage`, `platform.audit.read`, `platform.integrations.view` | | | | | | ✔ |

Assignments are scoped. Hospital roles are bound to one `hospital_id`, district authorities to a `district_id`, and state authorities to a `state_code`. A database CHECK constraint enforces that each role has the right kind of scope.
A platform admin gets **read-only** `hospital.view` on tenants and cannot edit hospital data.

Integration scopes: `resources:write`, `resources:read`, `services:write`. Keys stop working while their hospital is SUSPENDED or REJECTED.

### 4.2 Tenant isolation

* `core/tenancy.py::authorize_hospital` is called by every hospital-owned route.
  * A caller with no relationship to the hospital gets **404 Not Found**, not 403, so hospital ids cannot be enumerated.
  * A same-tenant user who lacks the specific permission gets 403.
* Child objects (imports, integrations, shifts, referrals) are checked again against `hospital_id` in the services. Such checks return 404.
* An API key is bound to **one** hospital. A different `hospital_id` in a payload is rejected (`HOSPITAL_MISMATCH`).
* District analytics return 404 for districts outside the caller's grants. State analytics need a state grant.
* SSE events are filtered per caller (`realtime/router.py::allowed`). Patients receive only events addressed to them. Authorities receive only operational topics.

## 5. Input validation and data integrity

* Every v1 body and query is validated by Pydantic: types, lengths, regular expressions, enumerations, the India coordinate box, timezone-aware datetimes and bounded list sizes. Errors use the standard envelope (`core/errors.py`).
* Resource counts are validated twice: in the service (`validate_counts`) and in database CHECK constraints. `available` is a generated column.
* Concurrency: row locks (`SELECT … FOR UPDATE`) on inventory, referrals and imports. Optimistic versions with `If-Match`.
* Ingestion is idempotent: `event_id` deduplication (unique index) and `Idempotency-Key` records.
* CSV files are parsed in memory with these limits: 2 MB, 5000 rows, UTF-8, no NUL bytes. Only parsed values are stored.
  ⚠ Files are not malware-scanned. The risk is limited because the file is never stored, served or executed.
* Raw SQL appears only in fixed statements (advisory lock, health check). All queries go through the SQLAlchemy ORM with bound parameters.
* Hospital and doctor records begin as `PENDING`. Only `VERIFIED` hospitals appear in public views and discovery, and verification decisions are audited.

## 6. Rate limiting and abuse controls

Fixed-window limits (`core/ratelimit.py`), with the values in `API_SPECIFICATION.md` §1.3:
* OTP: 5 per hour per phone. OTP verify: 10 per 5 min per phone.
* Login: 10 per 5 min per email.
* Registration: 5 per hour per IP. Discovery: 60 per minute per IP. Referrals: 10 per hour per user.
* Ingestion: 600 per minute per key.

There are also domain limits: at most 5 open referrals per patient, one open referral per hospital, and batches of at most 500 events.
Counters live in Redis and fall back to process memory if Redis is unavailable, so authentication keeps working during an outage.

✅ **R-01 (fixed) Client IP spoofing.** `core/context.py` ignores `X-Forwarded-For` unless `PRANA_TRUST_PROXY=true`,
and then uses only the **right-most** hop (the one appended by our nginx); client-supplied entries are ignored.
Compose sets it for the backend because the API is reached through nginx. Tested in `test_identity.py`.

## 7. Audit and logging

| Control | Implementation |
|---|---|
| Coverage | Logins, lockouts, MFA enrolment, password changes, role grants and revocations, status changes, refresh-token reuse, hospital verification, profile, service and resource changes, freshness overrides, imports, integration create, rotate and revoke, referral transitions, consent withdrawal. Each row records actor, IP, request id, before and after |
| Append-only | The `prana_audit_immutable()` trigger blocks UPDATE, DELETE and TRUNCATE on `audit_logs` (migration 0001) |
| Hash chain | Each row stores the SHA-256 of its canonical body plus `prev_hash`. Appends are serialised by an advisory lock (`audit/service.py`) |
| Verification | `python -m prana.cli verify-audit`, or `GET /api/v1/admin/audit/verify` → `{ok, first_broken_id}` |
| Secret hygiene | Fields named `password_hash`, `mfa_secret_enc`, `key_hash`, `token_hash` and `code_hash` are stripped from audit snapshots |
| Structured logs | JSON logs with a request id. The keys `password`, `otp`, `code`, `token`, `secret`, `api_key`, `authorization` and `refresh_token` are redacted (`core/logging.py`) |

⚠ **R-02** The chain is not keyed and is not anchored outside the database. A database superuser could drop the trigger and recompute the whole chain. Mitigation: export the latest hash to external, write-once storage on a schedule.

## 8. Privacy and data protection

* **Minimum data.** A patient account needs a mobile number and a name. Year of birth, gender and emergency contact are optional. Analytics read only referral **counts**; no identifiers leave `analytics/service.py`.
* **Consent ledger.** `consent_records` stores purpose, policy version, grant and withdrawal times.
  * A referral requires an explicit `share_consent`, which records a per-hospital `SHARE_WITH_HOSPITAL` consent.
  * Notification SMS are sent only with `SMS_NOTIFICATIONS`.
  * Withdrawing hospital-sharing consent cancels open referrals to that hospital.
* **Public data** is limited to verified hospitals' profiles, reported availability (labelled as such) and rosters without doctor contact details.
* **Field encryption.** TOTP secrets are encrypted with Fernet (AES-128-CBC with HMAC-SHA256) using `FIELD_ENCRYPTION_KEY`, which is required in production. In development the key is derived from `JWT_SECRET`.
* **Secrets** are kept as hashes (passwords, OTPs, refresh tokens, API keys) or encrypted (TOTP). Nothing secret is returned after creation.
* ⚠ **R-03** Names, phone numbers and referral notes are stored as plaintext columns. Encryption at rest depends on the hosting provider's disk or volume encryption.
* ⚠ **R-04** After consent withdrawal, earlier referral records, including the patient's name and contact phone, stay visible to that hospital in its referral history. Retention and purge jobs (DATABASE.md §5) are **proposed, not implemented**.
* **Not claimed:** compliance with the DPDP Act 2023, ABDM/NDHM or any other framework. All of these require legal review. ABHA linking is not implemented.

## 9. Legacy `/api/*` surface: known weaker controls

These were checked in `backend/main.py` and its flat modules. The legacy modules use their own HMAC session tokens, in-memory state and SQLite storage.
⚠ **R-06** Until they are migrated or removed, **do not expose the legacy surface publicly with real data.**

| Endpoint | Issue |
|---|---|
| `POST /api/sos/dispatch` | Unauthenticated. Anyone can create ER bed soft-locks, which reduce the displayed free ICU beds |
| `POST /api/locks/{lock_id}/release` | ✅ Fixed: requires ER staff, the owning signed-in patient, or the per-lock `X-Lock-Release-Token` returned at dispatch |
| `GET /api/locks/active` | ✅ Fixed: ER staff only |
| `WS /ws/hospital/{hospital_id}` | ✅ Fixed: a valid staff token is mandatory (SOS payloads include ABHA summaries) |
| `GET /api/clinic/records/{phone}` | No login. Returns demographics, appointments and bills for any phone number |
| `GET /api/clinic/appointments` | No authentication. The day sheet includes patient names and phone numbers |
| `POST /api/clinic/appointments`, `POST /api/opd/book` | Unauthenticated writes (patient registration and booking, OPD queue tokens) |
| `/api/circle/*`, `WS /ws/circle/{id}` | Authorised by a phone number passed as a query parameter, with no proof of possession. `GET /api/circle/{id}`, `/by-phone/{phone}` and `/{id}/sos` are unauthenticated |
| `POST /api/ambulance/{unit_id}/location`; `GET /api/ambulance*` | Unauthenticated location writes and fleet reads. Ambulance register, dispatch, complete and cancel do require a staff session |
| `GET /api/abha/{abha_id}` | Unauthenticated mock FHIR bundle (synthetic data) |
| Legacy tokens | Accepted in the `?token=` query string, where they can leak into logs and history |
| Legacy secrets | The compose file supplies demo defaults (`AUTH_SECRET`, `PATIENT_SECRET`, `CIRCLE_SECRET`). The legacy staff password defaults to `prana123` (`hospital_data.py`). `validate_for_environment` does **not** check these |

## 10. Transport, headers and deployment

* **nginx** (`frontend/nginx/default.conf`):
  * sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin` and a restrictive `Permissions-Policy`;
  * sets a CSP: `default-src 'self'`, `connect-src 'self'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`;
  * turns off `server_tokens`, limits request bodies to 3 MB and serves SSE unbuffered.
* The web app and the API share one origin, so cookies, CSRF protection and SSE work without third-party cookies.
* CORS uses an explicit origin list (never `*`) with credentials (`backend/main.py`).
* ⚠ **R-07** nginx listens on plain HTTP; TLS must be terminated at the hosting edge. nginx now sends
  `Strict-Transport-Security` (browsers honour it once served over HTTPS).
* ⚠ **R-08** The CSP allows `'unsafe-inline'` styles and scripts from `https://unpkg.com`, both for the legacy map screens. Remove these when the legacy screens are retired.
* ✅ **R-09 (fixed)** nginx returns 404 for `/api/v1/metrics`; Prometheus scrapes the backend on the internal
  network. `/docs`, `/redoc` and `/openapi.json` are disabled when `PRANA_ENV` is staging or production.
* Containers: the backend image runs as a non-root user (`USER prana`) with a health check. Database and Redis ports are bound to `127.0.0.1` in Compose.
* **Production configuration guard.** `Settings.validate_for_environment` (`core/config.py`) **refuses to start** in staging or production if any of these is true:
  * `JWT_SECRET` is the development default or shorter than 32 characters;
  * `FIELD_ENCRYPTION_KEY` is missing;
  * the OTP, SMS or email provider is `console`;
  * `COOKIE_SECURE` is not true;
  * `CORS_ORIGINS` is empty.

  The CLI refuses `seed-demo` (synthetic data) in staging and production.
* ⚠ **R-10** The MSG91 and SMTP providers are implemented (`notifications/providers.py`) but **have not been tested against the live services** without credentials. In development, the console providers write OTP codes and invitation links to the application log.

## 11. Dependency and CI scanning (`.github/workflows/ci.yml`)

CI runs `ruff`, the backend tests, frontend typecheck, tests and build, image builds, `pip-audit` and `npm audit --omit=dev --audit-level=high`.
⚠ **R-11** Both audits are **non-blocking**: they produce warnings and do not fail the build. CI has no container image scan, no SAST and no secret scanning.

## 12. STRIDE threat table

| # | Threat (STRIDE) | Mitigation implemented | Code location | Residual |
|---|---|---|---|---|
| S1 | **Spoofing**: credential stuffing against staff | Argon2id; lockout after 5 failures for 15 min; per-email and per-IP limits; MFA for privileged roles | `identity/service.py`, `core/deps.py` | Lockout lets an attacker deny access to a known staff email; `ACCOUNT_LOCKED` reveals that the account exists; per-IP limits can be bypassed (R-01) |
| S2 | Spoofing: OTP brute force or SMS pumping | 5 attempts per code, 5 min TTL, 60 s cooldown, 5 sends per hour per phone, keyed hash | `identity/service.py`, `identity/router.py` | No CAPTCHA. Per-IP limit can be bypassed (R-01) |
| S3 | Spoofing: stolen refresh token | HttpOnly, SameSite=Strict, rotation, family revocation on reuse | `identity/router.py`, `identity/service.py` | A thief who uses the token before the victim does keeps access until the victim's next refresh |
| S4 | Spoofing: leaked integration key | Only the hash is stored; scopes; one hospital per key; expiry; rotation; revocation; sync-health anomalies | `core/deps.py`, `integrations/service.py` | No IP allow-listing or mTLS. Hospital suspension does not revoke keys |
| S5 | Spoofing: TOTP replay | ±1 step window; the last accepted time-step is stored (`users.mfa_last_step`) and older or equal steps are rejected | `core/security.py::verify_totp` | ⚠ No recovery codes or MFA-reset flow yet |
| T1 | **Tampering**: inconsistent or forged counts | Schema validation, `validate_counts`, DB CHECKs, generated `available`, row locks, versions, audit | `resources/service.py`, migrations | A valid key can still report false but consistent numbers. Data is labelled self-reported |
| T2 | Tampering: replay or out-of-order events | `event_id` deduplication, `Idempotency-Key`, OUTDATED ordering, 5 min future-skew limit | `resources/service.py`, `integrations/service.py` | — |
| T3 | Tampering: audit log | Append-only trigger, hash chain, verify command | migration 0001, `audit/service.py` | R-02 |
| T4 | Tampering: CSRF on cookie endpoints | SameSite=Strict plus double-submit header. Data endpoints use bearer tokens, not cookies | `identity/router.py` | — |
| R1 | **Repudiation**: "I didn't change that" | Actor, IP, request id, before and after on every state change; integration actor recorded | `audit/service.py` | Audit IPs can be forged (R-01) |
| I1 | **Information disclosure**: cross-tenant reads | `authorize_hospital` with 404 semantics; per-object hospital checks; scoped SSE | `core/tenancy.py`, `realtime/router.py` | ⚠ R-05: no PostgreSQL RLS, so one missed check exposes data |
| I2 | Disclosure: patient data reaching authorities | Analytics use aggregates and referral counts only; SSE operational topics only | `analytics/service.py`, `realtime/router.py` | — |
| I3 | Disclosure: secrets in logs or audit | Log-key redaction; audit field stripping; keys shown once | `core/logging.py`, `audit/service.py` | Redaction works on key names only; free-text messages are not scanned |
| I4 | Disclosure: legacy endpoints | — | `backend/main.py` | ⚠ R-06 (section 9) |
| I5 | Disclosure: database or backup theft | Hashed credentials; Fernet-encrypted TOTP secrets | `core/security.py` | ⚠ R-03: PII is plaintext; relies on provider encryption at rest |
| I6 | Disclosure: SSE ticket in URL | 60 s lifetime, `typ=stream` only | `identity/router.py` | The ticket is reusable within 60 s and may appear in proxy access logs |
| D1 | **Denial of service**: request floods | Rate limits; batch and file caps; nginx body limit; SSE queue drops oldest events for slow consumers | `core/ratelimit.py`, `core/events.py` | Limits are per process without Redis; no WAF or edge DDoS protection |
| D2 | DoS: Redis outage | Rate limiter falls back to memory; outbox keeps events in PostgreSQL until they are published | `core/ratelimit.py`, `core/events.py` | — |
| E1 | **Elevation of privilege**: role escalation | Permission matrix in code; scope CHECK constraint; only admins grant roles; self-revoke and last-admin protections | `core/rbac.py`, `identity/*`, `hospitals/service.py` | — |
| E2 | EoP: unsafe production configuration | `validate_for_environment` refuses to start; demo seed refused | `core/config.py`, `cli.py` | Legacy secrets are not covered (section 9) |
| E3 | EoP: clinical over-reliance (safety) | Deterministic and explainable ranking; red-flag guidance to call 112 or 108; "not a booking" disclaimers; `is_bed_reserved: false` | `matching/*`, `referrals/service.py` | ⚠ R-12: the red-flag rules and weights are `PENDING_CLINICAL_REVIEW` (ruleset `2026.11-draft`) |

## 13. Residual risk register

| Id | Risk | Recommended action |
|---|---|---|
| R-01 | ✅ Fixed — XFF honoured only behind a trusted proxy, right-most hop only | Keep `PRANA_TRUST_PROXY=false` wherever the API is directly reachable |
| R-02 | Unkeyed audit chain with no external anchor | Periodically export the head hash to write-once storage |
| R-03 | PII stored as plaintext | Volume encryption at the host; consider column encryption for phone numbers and notes |
| R-04 | No retention jobs; history remains after consent withdrawal | Implement DATABASE.md §5 after legal review |
| R-05 | No PostgreSQL row-level security | Add RLS policies on `hospital_id` as defence in depth |
| R-06 | Legacy `/api/*` weaknesses (section 9) | Migrate to v1 or block at the proxy in production |
| R-07 | No TLS in the nginx image (HSTS header now sent) | Terminate TLS at the edge |
| R-08 | Permissive CSP for legacy screens | Remove `unsafe-inline` and unpkg after migration |
| R-09 | ✅ Fixed — metrics blocked at the proxy; API docs disabled in staging/production | — |
| R-10 | MSG91 and SMTP untested | Integration test with sandbox credentials before launch |
| R-11 | Non-blocking dependency audits; no image, SAST or secret scanning | Make the audits blocking; add image, SAST and secret scanners |
| R-12 | Clinical rules not reviewed | Clinical governance sign-off before patient use |
| R-13 | No MFA recovery flow (TOTP replay fixed) | Define an audited admin MFA reset and recovery codes |
| R-14 | CSV files not malware-scanned | Acceptable while files are only parsed; revisit if files are ever stored |

## 14. Responsible disclosure

There is no fixed contact address in this repository. Each deployment **must configure a `SECURITY_CONTACT`**, a monitored mailbox or form, and publish it, for example in `/.well-known/security.txt`.
Reporters should:
* include the affected URL or endpoint, steps to reproduce and the impact;
* avoid accessing, changing or keeping other people's data, and avoid degrading the service;
* allow reasonable time for a fix before public disclosure.

The deployment operator should acknowledge a report within 3 working days, give regular updates, and credit the reporter if they wish.
Testing against a production deployment needs the operator's written permission. Use a development stack seeded with synthetic data (`seed-demo`) instead.

## 15. Incident response checklist

1. **Triage.** Record the time, reporter, affected component and data classes. Assign an incident lead. Use the `X-Request-ID` and the audit log (`/admin/audit`) to scope the incident.
2. **Contain.**
   * Leaked API key → revoke it (`…/integrations/{id}/revoke`).
   * Compromised account → `POST /admin/users/{id}/status?status=DISABLED`. This revokes the account's sessions.
   * Bad role grant → `DELETE /admin/role-assignments/{id}`.
   * Hospital publishing bad data → suspend the hospital (its keys are refused while suspended); revoke the keys if compromised.
   * Platform-wide token compromise → rotate `JWT_SECRET`. This invalidates all access tokens, MFA challenges, invitations and pending OTPs. Then revoke refresh tokens in the database.
3. **Preserve evidence.** Run `python -m prana.cli verify-audit` and record the result. Snapshot the database and logs before you change anything.
4. **Eradicate.** Patch the cause. Rotate the affected secrets (`FIELD_ENCRYPTION_KEY` needs re-encryption of TOTP secrets; provider keys). Redeploy.
5. **Recover.** Restore correct resource state with fresh reports from the hospitals. Watch sync health and the `resource-events` rejection rates.
6. **Notify.** Follow the deployment's legal obligations (for example the DPDP Act 2023 and CERT-In directions) and contractual ones (data-sharing agreements). Notify affected hospitals and authorities. Legal counsel decides on notifying individuals.
7. **Review.** Hold a blameless post-incident review within 10 working days. Update this document's risk register.

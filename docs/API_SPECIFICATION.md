# Prana AI — API Specification (v1)

This document describes the HTTP API in `backend/prana/**`, mounted at `/api/v1` by `backend/main.py`.
Everything here comes from the code. If this document and the code disagree, the code is correct. Report the difference so the document can be fixed.

* **Interactive reference:** `GET /docs` (Swagger UI) and `GET /openapi.json` on the API process
  (`http://localhost:8000/docs` in Docker Compose). The nginx web proxy does not forward `/docs`.
* **Legacy surface:** see [section 6](#6-legacy-api-surface).

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1` (the routes in [section 4](#4-endpoint-catalogue) are relative to it) |
| Format | JSON request and response bodies (`Content-Type: application/json`). Exceptions: CSV upload (`multipart/form-data`), CSV downloads (`text/csv`), SSE (`text/event-stream`) |
| Time | ISO-8601 with a UTC offset, e.g. `2026-11-29T08:15:00+00:00`. Inputs that carry a source time (`updated_at`, `starts_at`, `ends_at`, shift windows) **must include an offset**. A naive timestamp is rejected |
| Identifiers | UUIDs for every entity. Catalogue entries use stable upper-case codes (`ICU_BED`, `EMERGENCY_DEPARTMENT`, `JK-SGR`) |
| Request id | Each response has an `X-Request-ID` header. A client value matching `^[A-Za-z0-9._-]{8,64}$` is echoed back; any other value is replaced with a new id. The same id is used in error bodies, logs and audit rows |
| Enumerations | Upper-case strings (`VERIFIED`, `APPLIED`, `CONFIRMED` …) |
| Phone numbers | Indian mobiles, normalised to E.164 `+91XXXXXXXXXX` (first digit 6–9). Invalid → `PHONE_INVALID` |
| Coordinates | `lat` 6.0–37.6, `lon` 68.0–97.5 (India bounding box) |

### 1.1 Error envelope

Every `/api/v1` error uses the same envelope (`core/errors.py`):

```json
{"error": {"code": "VERSION_CONFLICT",
           "message": "The resource was changed by someone else. Reload and try again.",
           "details": {"current_version": 8, "expected_version": 7},
           "request_id": "3f2a9c0e7b6d4e1f9a8b7c6d5e4f3a2b"}}
```

A request validation failure returns `422 VALIDATION_ERROR` with `details.errors[]` (`loc`, `msg`, `type`), up to 20 entries.
A database constraint the service layer did not catch returns `409 CONSTRAINT_VIOLATION` with `details.constraint`.

Common error codes:

| HTTP | Codes |
|---|---|
| 401 | `NOT_AUTHENTICATED`, `TOKEN_INVALID`, `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED`, `ACCOUNT_DISABLED`, `MFA_CHALLENGE_INVALID`, `MFA_CODE_INVALID`, `REFRESH_INVALID`, `REFRESH_REUSED`, `REFRESH_EXPIRED`, `API_KEY_INVALID`, `API_KEY_REVOKED`, `TICKET_INVALID` |
| 403 | `PERMISSION_DENIED`, `MFA_REQUIRED`, `CSRF_FAILED`, `SCOPE_MISSING`, `STAFF_LOGIN_REQUIRED` |
| 404 | `NOT_FOUND`. This is also the response for another tenant's resources (see SECURITY.md §4.2) |
| 409 | `CONFLICT`, `VERSION_CONFLICT`, `INVALID_TRANSITION`, `IDEMPOTENCY_MISMATCH`, `IMPORT_HAS_ERRORS`, `IMPORT_NOT_PENDING`, `REFERRAL_STATE`, `REFERRAL_EXPIRED`, `REFERRAL_OPEN_EXISTS`, `REFERRAL_LIMIT`, `SHIFT_OVERLAP`, `DOCTOR_EXISTS`, `ROLE_EXISTS`, `LAST_ADMIN`, `SELF_REMOVAL`, `MFA_ALREADY_ENABLED`, `ALREADY_REVOKED`, `CONSTRAINT_VIOLATION` |
| 422 | `VALIDATION_ERROR`, `RESOURCE_CONSTRAINT`, `RESOURCE_TYPE_UNKNOWN`, `TIMESTAMP_NAIVE`, `TIMESTAMP_IN_FUTURE`, `HOSPITAL_MISMATCH`, `SERVICE_UNKNOWN`, `SPECIALTY_UNKNOWN`, `PHONE_INVALID`, `OTP_EXPIRED`, `OTP_INVALID`, `OTP_ATTEMPTS_EXCEEDED`, `TERMS_REQUIRED`, `NAME_REQUIRED`, `PASSWORD_WEAK`, `INVITE_INVALID`, `INVITE_USED`, `CONSENT_REQUIRED`, `REASON_REQUIRED`, `DECLINE_REASON_REQUIRED`, `CSV_COLUMNS_MISSING`, `FILE_TOO_LARGE`, `FILE_NOT_CSV`, `FILE_ENCODING`, `CSV_TOO_MANY_ROWS`, `IMPORT_FAILED`, `WINDOW_INVALID` |
| 429 | `RATE_LIMITED`, `OTP_COOLDOWN` (both include a `Retry-After` header and `details.retry_after`) |
| 503 | `OTP_DELIVERY_FAILED`. `/health` also returns 503 when a dependency is down |

### 1.2 Pagination

List endpoints use `limit` and `offset` query parameters. Most default to `limit=50`, with `1 ≤ limit ≤ 200` and `offset ≥ 0`.
Paginated responses return `{items, total, limit, offset}`. `GET /hospitals/{id}/referrals`, `/admin/users` and `/admin/audit` return `{items, total}`.
Notifications default to 30 (maximum 100).
`GET /referrals/mine` and `GET /hospitals/{id}/imports` return the most recent 50 and take no paging parameters.

### 1.3 Rate limits

Rate limits use a fixed window (`core/ratelimit.py`). Counters are kept in Redis when `REDIS_URL` is set, otherwise in process memory. If Redis is unreachable, the limiter falls back to local counters. `RATE_LIMIT_ENABLED=false` turns limiting off.

| Endpoint | Key | Limit |
|---|---|---|
| `POST /auth/otp/request` | phone / client IP | 5 per hour / 20 per hour, plus a 60 s resend cooldown per phone (`OTP_COOLDOWN`) |
| `POST /auth/otp/verify` | phone / client IP | 10 per 5 min / 40 per 5 min, plus at most 5 attempts per code |
| `POST /auth/login` | email / client IP | 10 per 5 min / 30 per 5 min |
| `POST /auth/mfa/verify` | client IP | 10 per 5 min |
| `POST /auth/invite/accept` | client IP | 10 per 5 min |
| `POST /hospital-registrations` | client IP | 5 per hour |
| `POST /discover` | client IP | 60 per minute |
| `GET /public/overview` | client IP | 120 per minute |
| `POST /referrals` | user | 10 per hour |
| `POST /integrations/resource-events` | integration client | 600 per minute |

---

## 2. Authentication

| Scheme | Used by | How |
|---|---|---|
| Bearer access token (JWT, HS256) | Browser and mobile users | `Authorization: Bearer <jwt>`. Lifetime 15 min (`ACCESS_TOKEN_TTL_SECONDS=900`). Claims: `sub`, `typ=access`, `iss=prana-ai`, `aud=prana-api`, `mfa`, `exp`, `jti` |
| Refresh cookie | Session renewal | `prana_rt`: opaque, HttpOnly, `SameSite=Strict`, `Path=/api/v1/auth`, 14 days, `Secure` when `COOKIE_SECURE=true`. Rotated on every refresh |
| CSRF double-submit | `/auth/refresh`, `/auth/logout` | The `prana_csrf` cookie (readable by JS, `Path=/`) must be echoed in the `X-Prana-CSRF` header |
| Integration API key | Hospital systems | `X-Api-Key: prk_<12 hex>_<secret>` **or** `Authorization: Bearer prk_…`. Bound to one hospital and a set of scopes |
| SSE ticket | `GET /realtime/stream` | 60-second JWT (`typ=stream`) passed as `?ticket=` |

Roles and assignments are read from the database on **every** request. Revoking a role, or disabling an account, takes effect on the next call, even if the caller still holds a valid access token.

**MFA enforcement.** When `PRANA_REQUIRE_MFA=true`, or when the setting is unset and `PRANA_ENV` is staging or production, a session that is not MFA-verified and holds a privileged role (HOSPITAL_ADMIN, DISTRICT_AUTHORITY, STATE_AUTHORITY, PLATFORM_ADMIN) gets `403 MFA_REQUIRED`. The only exceptions are `/auth/mfa/*`, `/auth/logout` and `/me`.

### 2.1 Worked example: patient OTP sign-in

```http
POST /api/v1/auth/otp/request
{"phone": "98765 43210"}
→ 200 {"sent": true, "expires_in": 300, "resend_after": 60}

POST /api/v1/auth/otp/verify
{"phone": "+919876543210", "code": "482913", "full_name": "Asha Devi", "accept_terms": true}
→ 200  Set-Cookie: prana_rt=…; HttpOnly; SameSite=Strict; Path=/api/v1/auth
       Set-Cookie: prana_csrf=…; SameSite=Strict; Path=/
{"access_token": "eyJ…", "token_type": "bearer", "expires_in": 900, "mfa_verified": false,
 "is_new_user": true,
 "user": {"id": "…", "full_name": "Asha Devi", "phone": "+919876543210", "email": null,
          "status": "ACTIVE", "mfa_enabled": false,
          "roles": [{"id": "…", "role": "PATIENT", "hospital_id": null, "district_id": null, "state_code": null}]}}
```

* A code is 6 digits, is valid for 5 min and allows 5 attempts. A wrong code returns `OTP_INVALID` with `details.attempts_left`.
* A new number needs `accept_terms=true` (`TERMS_REQUIRED`) and a 2–160 character `full_name` (`NAME_REQUIRED`). If either check fails, the code is consumed and the client must request a new one.
* Accounts with a privileged role get `403 STAFF_LOGIN_REQUIRED` and must sign in with a password.

### 2.2 Worked example: staff login with MFA

```http
POST /api/v1/auth/login
{"email": "admin@hospital.example", "password": "••••••••••"}
→ 200 {"mfa_required": true, "mfa_token": "eyJ…"}          # 5-minute challenge, typ=mfa_challenge

POST /api/v1/auth/mfa/verify
{"mfa_token": "eyJ…", "code": "123456"}
→ 200 {…SessionOut…, "mfa_verified": true}                 # cookies set as in 2.1
```

Without MFA enrolled, `/auth/login` returns a `SessionOut` directly with `mfa_verified=false`. To enrol:
1. `POST /auth/mfa/setup` returns `{secret, otpauth_uri}`.
2. `POST /auth/mfa/activate` with `{code}` returns a fresh MFA-verified `SessionOut` and revokes all earlier sessions.

Five failed passwords lock the account for 15 min (`ACCOUNT_LOCKED`).

### 2.3 Refresh and logout

```http
POST /api/v1/auth/refresh            (cookie prana_rt + prana_csrf, header X-Prana-CSRF: <prana_csrf value>)
→ 200 SessionOut (new access token, new refresh cookie)
```

Presenting a refresh token that was already rotated returns `401 REFRESH_REUSED`, revokes the **whole token family** and writes an audit event.
`POST /auth/logout` revokes this device's token family. `?everywhere=true` with a bearer token revokes every session the user has.

---

## 3. Concurrency, idempotency, real time

| Mechanism | Where | Behaviour |
|---|---|---|
| `If-Match: "<version>"` or body `expected_version` | `PUT /hospitals/{id}/resources/{code}` | If the version does not match the current inventory version: `409 VERSION_CONFLICT` with `details.current_version`. The response carries `ETag: "<version>"` |
| `Idempotency-Key` (≤128 chars) | `POST /integrations/resource-events` | Scoped per integration client. Same key and same body: the stored response is replayed with `Idempotent-Replayed: true`. Same key and a different body: `409 IDEMPOTENCY_MISMATCH` |
| `event_id` deduplication | Each canonical event | An event that repeats an already applied or outdated `event_id` from the same source returns `DUPLICATE` and changes nothing |
| SSE ticket flow | `POST /realtime/ticket` → `GET /realtime/stream?ticket=…` | See below |

**SSE.** `POST /realtime/ticket` (bearer) returns `{ticket, expires_in: 60}`. Open `EventSource('/api/v1/realtime/stream?ticket=…')` within 60 s.

The stream sends, in order:
* `retry: 5000` and `event: ready`;
* one frame per event: `id: <outbox id>`, `event: <topic>`, `data: <json>`;
* a `: heartbeat` comment every 20 s when idle.

Topics: `resource.updated`, `resource.stale`, `service.updated`, `schedule.updated`, `hospital.verification_changed`, `referral.updated`, `notification.created`.

Filtering by caller:

| Caller | Receives |
|---|---|
| Any user | Events addressed to their user id |
| Hospital members | Their hospitals' events |
| District authority | Operational topics for their districts |
| State authority, platform admin | All operational topics |

---

## 4. Endpoint catalogue

The authoritative list is `/openapi.json` filtered to `/api/v1`. **Auth** values:

| Value | Meaning |
|---|---|
| `public` | No credentials needed |
| `user` | Any valid bearer token |
| A permission (`perm`) | Bearer token with that permission from `core/rbac.py` |
| `tenant:perm` | The permission must be held **at that hospital** (`authorize_hospital`) |
| `key:scope` | Integration API key with that scope |

### 4.1 Platform and identity

| Method | Path | Auth | Purpose and key fields |
|---|---|---|---|
| GET | `/health` | public | `{status: ok/degraded, version, environment, checks.database{ok, latency_ms, migration}, checks.redis}`. 503 when degraded |
| POST | `/auth/otp/request` | public | Body `phone` → `{sent, delivery, expires_in, resend_after, dev_code?}`. `sent` is true only when an SMS gateway accepted the message; `delivery` is `sms` or `development_log`; `dev_code` only with `OTP_DEV_ECHO` in development. `503 OTP_DELIVERY_FAILED` when the gateway refuses |
| POST | `/auth/otp/verify` | public | Body `phone, code, full_name?, accept_terms` → `SessionOut` (`access_token, expires_in, mfa_verified, user, is_new_user`) |
| GET | `/auth/providers` | public | `{phone, email, google}`: patient sign-in methods available |
| POST | `/auth/email/request`, `/auth/email/verify` | public | Same contract as `/auth/otp/*` with `email` instead of `phone` (`delivery: email`). Patients only |
| GET | `/auth/oauth/google/start`, `/auth/oauth/google/callback` | public | Google OpenID Connect (code + PKCE). Query `return_to` (in-app path). Success: session cookies + 303 to `return_to`; failure: 303 to `/care/login?oauth_error=CODE` |
| POST | `/auth/login` | public | Body `email, password, portal?` (`organisation` = Hospital & authority sign-in, `platform` = operators) → `SessionOut` or `{mfa_required, mfa_token}`. `403 USE_PLATFORM_SIGN_IN` / `USE_ORGANISATION_SIGN_IN` when the account belongs to the other page |
| POST | `/auth/mfa/verify` | public (challenge) | Body `mfa_token, code` → `SessionOut` |
| POST | `/auth/mfa/setup` | user | → `{secret, otpauth_uri}`. `409 MFA_ALREADY_ENABLED` |
| POST | `/auth/mfa/activate` | user | Body `code` → MFA-verified `SessionOut`. Other sessions are revoked |
| POST | `/auth/refresh` | refresh cookie + CSRF | → `SessionOut` (rotated) |
| POST | `/auth/logout` | optional user; CSRF if cookie sent | Query `everywhere` → 204 |
| POST | `/auth/invite/accept` | public (invite token) | Body `token, password` → 204. The token is single use and expires after 72 h |
| POST | `/auth/password` | user | Body `current_password, new_password` → 204. Revokes all sessions |
| GET | `/me` | user | `UserOut` with active `roles[]` |
| POST | `/realtime/ticket` | user | → `{ticket, expires_in}` |
| GET | `/realtime/stream` | ticket | SSE stream (section 3) |

Passwords must be 10–128 characters and mix at least three classes: lower case, upper case, digits, symbols (`PASSWORD_WEAK`).

### 4.2 Hospitals, registry, staff

| Method | Path | Auth | Purpose and key fields |
|---|---|---|---|
| GET | `/catalogue` | public | `districts[]`, `resource_types[]` (`code, name, category, default_freshness_minutes, is_critical`), `specialties[]`, `service_types[]` |
| GET | `/hospitals` | public | Verified directory. Query `q, district (code), hospital_type, limit, offset` → page of `HospitalPublic` |
| GET | `/hospitals/{hospital_id}` | public (verified) / members and platform admin | `HospitalPublic`. Members get `HospitalAdminView` (`registration_number, hfr_id, verified_at, is_active, created_at`) |
| GET | `/public/overview` | public | Home-page summary of the network (see below). `Cache-Control: public, max-age=15` |
| PATCH | `/hospitals/{hospital_id}` | tenant:`hospital.profile.manage` | Partial profile: `name, address_line, city, pincode, location, phone, emergency_phone, email, website, is_24x7, operating_hours` |
| POST | `/hospital-registrations` | public | Body `{hospital: HospitalCreate, applicant{full_name, email, phone, designation}, declaration: true}` → `{hospital_id, code, verification_status: PENDING}` |
| GET | `/my/hospitals` | user | Hospitals where the caller holds a role, each with `my_role` |
| GET | `/admin/hospitals` | `platform.hospitals.verify` | Queue. Query `status` (repeatable), `q, district, limit, offset` |
| POST | `/admin/hospitals` | `platform.hospitals.create` | `HospitalCreate` → created as `PENDING` |
| GET | `/admin/hospitals/{hospital_id}/verifications` | `platform.hospitals.verify` | `items[]`: `from_status, to_status, notes, evidence, decided_by, decided_at` |
| POST | `/admin/hospitals/{hospital_id}/verification` | `platform.hospitals.verify` | Body `to_status` (UNDER_REVIEW/VERIFIED/REJECTED/SUSPENDED), `notes`. A reason is required for REJECTED or SUSPENDED. An illegal transition returns `INVALID_TRANSITION` |
| POST | `/admin/hospitals/{hospital_id}/admins` | `platform.hospitals.verify` | Body `email, full_name` → `{user_id, status, invite_url}`. `invite_url` is returned in development and test only |
| GET | `/hospitals/{hospital_id}/departments` | public (verified) / tenant:`hospital.view` | `DepartmentOut[]` |
| POST / PUT | `/hospitals/{hospital_id}/departments[/{department_id}]` | tenant:`hospital.profile.manage` | Body `specialty_code, name, phone?, is_active` |
| PUT | `/hospitals/{hospital_id}/services/{service_code}` | tenant:`services.manage` | Body `status` (AVAILABLE/LIMITED/UNAVAILABLE), `is_24x7, notes` |
| DELETE | `/hospitals/{hospital_id}/services/{service_code}` | tenant:`services.manage` | 204 |
| GET | `/hospitals/{hospital_id}/staff` | tenant:`hospital.staff.manage` | `assignment_id, user_id, full_name, email, role, status, mfa_enabled, granted_at` |
| POST | `/hospitals/{hospital_id}/staff` | tenant:`hospital.staff.manage` | Body `email, full_name, role` (HOSPITAL_ADMIN/HOSPITAL_STAFF) → `InviteResult` |
| DELETE | `/hospitals/{hospital_id}/staff/{assignment_id}` | tenant:`hospital.staff.manage` | 204. Returns `SELF_REMOVAL` or `LAST_ADMIN` when the removal is not allowed |

Verification transitions: PENDING → UNDER_REVIEW / VERIFIED / REJECTED; UNDER_REVIEW → VERIFIED / REJECTED; VERIFIED → SUSPENDED; SUSPENDED → VERIFIED / REJECTED; REJECTED → UNDER_REVIEW.

**`GET /public/overview`** (`public/service.py`) feeds the home page's map, statistics and "Live from hospitals" feed in one read. It holds no patient data and covers only VERIFIED, active hospitals. Publication settings apply as on every other public path:
* a `status_only` hospital contributes status and freshness, never counts, and is left out of the ICU total;
* equipment is omitted when a hospital hides it.

| Field | Content |
|---|---|
| `generated_at` | Server time of the read |
| `counts` | `connected_hospitals, districts_covered, districts_total, osm_listed` (active OpenStreetMap listings, including those now linked to a connected hospital) |
| `icu_beds` | `available` (sum over hospitals with a current ICU report that publish counts; `null` when none do), `hospitals_reporting, hospitals_status_only, hospitals_not_current` (STALE or UNKNOWN), `latest_report_at` |
| `hospitals[]` | `id, name, hospital_type, district, district_code, lat, lon, last_updated` (newest report of any resource, or `null`), `is_synthetic` |
| `listings[]` | `[lat, lon]` pairs for OpenStreetMap listings not linked to a connected hospital. No names: those come from `/discover` |
| `updates[]` | The 8 most recent resource reports: `hospital{id, name, district}, resource_code, name, category, status, available` (`null` when `counts_hidden`), `counts_hidden, reported_at, source, age_minutes, freshness_threshold_minutes` |
| `attribution`, `disclaimer` | `© OpenStreetMap contributors`, and the hospital-reported / not-a-booking notice |

### 4.3 Resources (availability)

| Method | Path | Auth | Purpose and key fields |
|---|---|---|---|
| GET | `/hospitals/{hospital_id}/resources` | tenant:`hospital.view` | `items[]`: `resource_code, name, category, total_capacity, operational_capacity, occupied, reserved, out_of_service, available, status, version, reported_at, received_at, source, age_minutes, freshness_threshold_minutes, verification_status, notes` |
| GET | `/hospitals/{hospital_id}/availability` | public (verified) | Public subset of the above plus a `disclaimer` |
| PUT | `/hospitals/{hospital_id}/resources/{resource_code}` | tenant:`resources.update` | Body `total_capacity, occupied, reserved, out_of_service, notes, expected_version` (or `If-Match`) → `{result, event_id, resource}` and `ETag` |
| DELETE | `/hospitals/{hospital_id}/resources/{resource_code}` | tenant:`resources.configure` | Stop tracking. 204 |
| PUT | `/hospitals/{hospital_id}/freshness/{resource_code}` | tenant:`resources.configure` | Body `max_age_minutes` (1–10080, or `null` to reset to the type default) |
| GET | `/hospitals/{hospital_id}/resource-events` | tenant:`hospital.view` | Query `resource_code, status` (APPLIED/DUPLICATE/REJECTED/OUTDATED), `limit, offset` → events with `payload, previous, error_code, resulting_version` |

`status` is derived on every read:
* `UNKNOWN`: no report yet;
* `STALE`: the last report is older than the freshness threshold;
* `OUT_OF_SERVICE`: operational capacity is 0;
* otherwise `AVAILABLE`, `RESERVED` or `OCCUPIED`.

**Worked example: update with If-Match**

```http
PUT /api/v1/hospitals/7c1e…/resources/ICU_BED
Authorization: Bearer eyJ…
If-Match: "7"
{"total_capacity": 20, "occupied": 15, "reserved": 1, "out_of_service": 2}
→ 200  ETag: "8"
{"result": "APPLIED", "event_id": "…", "resource": {"resource_code": "ICU_BED", "available": 2, "version": 8,
 "status": "AVAILABLE", "source": "PORTAL", …}}

# The same request again, still with If-Match: "7"
→ 409 {"error": {"code": "VERSION_CONFLICT", "details": {"current_version": 8, "expected_version": 7}, …}}
```

### 4.4 Doctors and duty shifts

| Method | Path | Auth | Purpose and key fields |
|---|---|---|---|
| GET | `/hospitals/{hospital_id}/doctors` | public (verified) / members | Roster with current duty status. Contact details for members only |
| POST | `/hospitals/{hospital_id}/doctors` | tenant:`doctors.manage` | Body `full_name, registration_number, registration_council?, specialty_code, qualification?, phone?, email?, department_id?, designation?` → `{id, created, verification_status}` |
| PATCH | `/hospitals/{hospital_id}/doctors/{doctor_id}` | tenant:`doctors.manage` | Partial profile. Only the hospital that registered the doctor may edit it (`DOCTOR_PROFILE_OWNED_ELSEWHERE`) |
| DELETE | `/hospitals/{hospital_id}/doctors/{doctor_id}` | tenant:`doctors.manage` | Unlinks the doctor and cancels their future shifts |
| GET | `/hospitals/{hospital_id}/shifts` | tenant:`hospital.view` | Query `start, end` (offset required, window ≤ 31 days; default now−1 day to +8 days) |
| POST | `/hospitals/{hospital_id}/shifts` | tenant:`schedules.manage` | Body `doctor_id, kind` (ON_DUTY/ON_CALL/EMERGENCY_COVER/LEAVE/UNAVAILABLE), `starts_at, ends_at, department_id?, notes?`. Maximum 7 days. Overlaps return `SHIFT_OVERLAP` |
| POST | `/hospitals/{hospital_id}/shifts/{shift_id}/confirm` | tenant:`schedules.confirm` | Marks the shift as actually staffed |
| POST | `/hospitals/{hospital_id}/shifts/{shift_id}/cancel` | tenant:`schedules.manage` | Body `reason?` |
| POST | `/admin/doctors/{doctor_id}/verification` | `platform.hospitals.verify` | Body `status` (VERIFIED/REJECTED/PENDING), `notes` |

### 4.5 Integrations and CSV imports

| Method | Path | Auth | Purpose and key fields |
|---|---|---|---|
| GET | `/hospitals/{hospital_id}/integrations` | tenant:`integrations.manage` | Clients with `health` (NEVER_CONNECTED/HEALTHY/DELAYED/SILENT/REVOKED), `last_success_at, last_error, events_24h` |
| POST | `/hospitals/{hospital_id}/integrations` | tenant:`integrations.manage` | Body `name, kind` (REST_API/HMIS_AGENT), `vendor?, scopes[], expected_interval_minutes` (1–1440), `expires_in_days` (1–730, default 365) → `{id, api_key, key_prefix, scopes, expires_at, warning}`. The key is shown **only once** |
| POST | `/hospitals/{hospital_id}/integrations/{client_id}/rotate` | tenant:`integrations.manage` | → `{id, api_key, key_prefix}`. The old key stops working immediately |
| POST | `/hospitals/{hospital_id}/integrations/{client_id}/revoke` | tenant:`integrations.manage` | 204 |
| GET | `/admin/integrations` | `platform.integrations.view` | Health across all hospitals |
| GET | `/integrations/me` | key | `{client_id, hospital_id, name, scopes}` |
| POST | `/integrations/resource-events` | key:`resources:write` | Batch of 1–500 canonical events (see INTEGRATION_GUIDE.md) |
| PUT | `/integrations/services` | key:`services:write` | Array of 1–100 `{service_code, status, is_24x7, notes}` → `{items[]}` |
| GET | `/integrations/resources` | key:`resources:read` | Current inventory for the key's hospital |
| GET | `/imports/templates/{kind}` | public | CSV template; `kind` is RESOURCES, SERVICES, DOCTORS or SCHEDULES |
| POST | `/hospitals/{hospital_id}/imports` | tenant:`imports.run` | multipart `kind`, `file` (.csv, ≤2 MB, ≤5000 rows, UTF-8) → preview batch |
| GET | `/hospitals/{hospital_id}/imports[/{batch_id}]` | tenant:`imports.run` | List (latest 50, without rows) or a single batch |
| POST | `/hospitals/{hospital_id}/imports/{batch_id}/commit` | tenant:`imports.run` | Body `skip_invalid` → all-or-nothing apply |
| POST | `/hospitals/{hospital_id}/imports/{batch_id}/discard` | tenant:`imports.run` | Sets status to `DISCARDED` |

**Worked example: canonical event batch**

```http
POST /api/v1/integrations/resource-events
X-Api-Key: prk_3fa9c1d2e4b5_…
Idempotency-Key: census-2026-11-29T08:00
{"events": [
  {"event_id": "hmis-88121", "resource_type": "ICU_BED", "total_capacity": 20, "occupied": 14,
   "reserved": 1, "out_of_service": 2, "updated_at": "2026-11-29T13:30:00+05:30"},
  {"event_id": "hmis-88120", "resource_type": "VENTILATOR", "total_capacity": 8, "occupied": 5,
   "updated_at": "2026-11-29T13:25:00+05:30"},
  {"event_id": "hmis-88122", "resource_type": "GENERAL_BED", "total_capacity": 10, "occupied": 9,
   "reserved": 2, "out_of_service": 1, "updated_at": "2026-11-29T13:30:00+05:30"}]}
→ 200
{"hospital_id": "7c1e…",
 "summary": {"APPLIED": 1, "DUPLICATE": 1, "OUTDATED": 0, "REJECTED": 1},
 "results": [
  {"index": 0, "event_id": "hmis-88121", "result": "APPLIED", "available": 3, "version": 12},
  {"index": 1, "event_id": "hmis-88120", "result": "DUPLICATE", "available": 3, "version": 4},
  {"index": 2, "event_id": "hmis-88122", "result": "REJECTED",
   "error": {"code": "RESOURCE_CONSTRAINT", "message": "Resource counts are inconsistent",
             "details": {"fields": {"total_capacity":
               "occupied + reserved + out_of_service (12) exceeds total (10)"}}}}],
 "note": "Accepted updates are reported availability, not clinical confirmation."}
```

The response is 200 when at least one event was not rejected, and 422 when every event was rejected.
Schema errors reject the **whole request** with `422 VALIDATION_ERROR`, and no events are processed. Examples: a negative count, a missing UTC offset, or more than 500 events.
A `hospital_id` that differs from the key's hospital also rejects the whole request, with `422 HOSPITAL_MISMATCH`.

**Worked example: CSV import**

```http
POST /api/v1/hospitals/7c1e…/imports      (multipart: kind=RESOURCES, file=census.csv)
→ 201 {"id": "b5…", "kind": "RESOURCES", "status": "PREVIEWED", "row_count": 3, "error_count": 1,
       "errors": [{"line": 4, "errors": ["unknown resource_code 'ICU_BEDS'"]}],
       "rows": [{"line": 2, "resource_code": "ICU_BED", "total_capacity": 20, "occupied": 14, …}, …],
       "result": null, "committed_at": null}

POST /api/v1/hospitals/7c1e…/imports/b5…/commit   {"skip_invalid": false}
→ 409 IMPORT_HAS_ERRORS {"details": {"error_count": 1}}

POST /api/v1/hospitals/7c1e…/imports/b5…/commit   {"skip_invalid": true}
→ 200 {"status": "COMMITTED", "result": {"applied": 2, "skipped_invalid": 1}, "rows": null, …}
```

If any row fails while being applied, the entire commit is rolled back. The response is `422 IMPORT_FAILED` with `details.cause`, and the batch is marked `FAILED`.

### 4.6 Patients, discovery, referrals, notifications

| Method | Path | Auth | Purpose and key fields |
|---|---|---|---|
| GET / PATCH | `/patients/me` | `patient.self` | Profile `full_name, year_of_birth, gender, preferred_language` (en/hi/ur), `home_district_code`, `emergency_contact_phone` |
| GET | `/patients/me/abha` | `patient.self` | `{available, mode, reason}`: whether ABHA linking is possible (it is not until an ABDM connector is configured and sandbox-tested) |
| GET | `/triage/status` | public | `{provider, model, model_configured, ruleset_version, clinical_review_status}` (no secrets) |
| POST | `/triage/assessments` | `patient.self` | Body `symptoms_text, input_mode` (TEXT/SPEECH), `language?, duration?` (LT_1H…GT_1M), `severity?` (1–10), `age_years?, medical_history?, medications?, allergies?` → `{id, reported, rules{red_flags[]}, model{provider, name, status, extraction?, error?}, decision{urgency, basis[], need}, reply{language, text, source, template_version, translation_status}}`. Rules first; a model may raise but never lower urgency. `reply` is a pre-written template (never model text) in the patient's language (en/hi/ur/pa; spoken: the language the speech service detected, typed: from the script), always says it is not a diagnosis and, for EMERGENCY, to call 112 or 108; see ACCESS_AND_INTAKE §7.1. 30 per hour |
| GET | `/speech/status` | public | `{available, model, device, reason, tts{available, engine, license, languages{en,hi,ur,pa: ready/loading/not_loaded/error}}}`. `available` is speech-to-text |
| POST | `/speech/transcribe` | user | Raw audio body (`audio/webm`, `ogg`, `wav`, `mp4`, `mpeg`, `aac`; ≤ 3 MB), query `language?` (en/hi/ur) → `{text, text_en, language, duration_seconds, engine}`. Audio is not stored. 40 per hour |
| POST | `/speech/tts` | user | Body `{text, language}` (en/hi/ur/pa; text ≤ `TTS_MAX_CHARS`, default 600) → `audio/wav` (16 kHz mono). For reading `reply.text` aloud; nothing is stored. `503 TTS_LOADING` while that language's voice loads, `503 TTS_UNAVAILABLE` when the service is off (clients then use the browser's voice). 120 per hour |
| GET | `/triage/assessments/{id}` | `patient.self` (owner) | The stored assessment |
| GET | `/patients/me/consents` | `patient.self` | Active consents: `id, purpose, policy_version, granted_at, recipient_hospital_id` |
| POST | `/patients/me/consents` | `patient.self` | Body `purpose` (LOCATION_FOR_SEARCH or SMS_NOTIFICATIONS) |
| DELETE | `/patients/me/consents/{consent_id}` | `patient.self` | Withdraw. TERMS_OF_SERVICE cannot be withdrawn this way. Withdrawing SHARE_WITH_HOSPITAL cancels open referrals to that hospital |
| GET | `/matching/ruleset` | public | `version, clinical_review_status, emergency_numbers, red_flags[], needs[]` |
| POST | `/discover` | public | See the example below |
| POST | `/referrals` | `referral.create` | Body `hospital_id, need_code?, specialty_code?, required_resources[], required_services[], urgency` (ROUTINE/URGENT/EMERGENCY), `patient_note?, contact_phone?, share_consent: true` |
| GET | `/referrals/mine` | `referral.create` | The patient's 50 most recent referrals |
| GET | `/referrals/{referral_id}` | user (owner, or tenant:`referrals.respond`) | Referral with `timeline[]`. Hospitals also see the `patient` block |
| POST | `/referrals/{referral_id}/cancel` | `referral.create` (owner) | → CANCELLED |
| GET | `/hospitals/{hospital_id}/referrals` | tenant:`referrals.respond` | Query `status, limit, offset` |
| POST | `/hospitals/{hospital_id}/referrals/{referral_id}/acknowledge` | tenant:`referrals.respond` | SUBMITTED → ACKNOWLEDGED |
| POST | `/hospitals/{hospital_id}/referrals/{referral_id}/respond` | tenant:`referrals.respond` | Body `decision` (CONFIRMED/DECLINED), `note?`, `decline_reason` (required to decline: NO_BED/NO_SPECIALIST/NO_EQUIPMENT/NOT_APPROPRIATE/REFER_ELSEWHERE/OTHER) |
| GET | `/hospitals/{hospital_id}/referrals/bed-options` | tenant:`referrals.respond` | Bed types tracked, with `available` now |
| POST | `/hospitals/{hospital_id}/referrals/{referral_id}/release-hold` | tenant:`referrals.respond` | Body `reason` (ARRIVED/RELEASED/NO_SHOW) → ends the hold, `reserved` −1. `409 NO_ACTIVE_HOLD` |
| POST | `/hospitals/{hospital_id}/referrals/{referral_id}/actions` | tenant:`referrals.respond` | Body `kind` (CONTACTED/INFO_REQUESTED/NOTE), `note` (required for INFO_REQUESTED and NOTE). No status change; CONTACTED and INFO_REQUESTED notify the patient; NOTE is never shown to the patient |
| GET | `/notifications` | user | Query `unread_only, limit, offset` → `{items[], unread}` |
| POST | `/notifications/{notification_id}/read`, `/notifications/read-all` | user | 204 |

**Worked example: discovery (abbreviated)**

```http
POST /api/v1/discover
{"location": {"lat": 32.73, "lon": 74.86}, "need_code": "CARDIAC_EMERGENCY", "radius_km": 75, "limit": 5}
→ 200
{"emergency": {"call": ["112", "108"], "title": "This may be an emergency", "red_flags": [], "advice": "Call 112 or 108 now. …"},
 "interpreted_need": {"code": "CARDIAC_EMERGENCY", "label": "Chest pain / heart emergency"},
 "requirements": {"specialty": "CARDIOLOGY", "services": ["EMERGENCY_DEPARTMENT"], "resources": ["ICU_BED"], "urgency": "EMERGENCY"},
 "results": [{"hospital": {"id": "…", "name": "…", "is_synthetic": true, …}, "score": 99.8,
   "distance_km": 0.7, "estimated_road_km": 1.0, "estimated_travel_minutes": 2,
   "factors": {"capability": {"weight": 35, "value": 1.0, "points": 35.0}, "availability": {…}, "travel": {…},
               "specialist": {…}, "other": {…}},
   "resources": [{"resource_code": "ICU_BED", "available": 4, "status": "AVAILABLE", "age_minutes": 18.7, …}],
   "specialist_status": "CONFIRMED",
   "explanation": ["Offers emergency department", "ICU bed: 4 reported available, updated 19 min ago", …]}],
 "excluded_count": 3, "excluded": [{"hospital_id": "…", "missing_services": [], "missing_resources": ["ICU_BED"]}],
 "method": {"type": "deterministic-rules", "ruleset": "2026.11-draft", "clinical_review_status": "PENDING_CLINICAL_REVIEW",
            "weights": {"capability": 35, "availability": 25, "travel": 20, "specialist": 10, "other": 10}},
 "disclaimer": "Prana AI does not diagnose. …"}
```

**Worked example: referral lifecycle**

```text
POST /referrals {"hospital_id": "7c1e…", "need_code": "CARDIAC_EMERGENCY", "urgency": "EMERGENCY", "share_consent": true}
  → 201 {"reference": "PR-7KQ2MX", "status": "SUBMITTED", "expires_at": "<now+30 min>", "is_bed_reserved": false, …}
     (a SHARE_WITH_HOSPITAL consent is recorded; hospital staff are notified; SSE referral.updated)
POST /hospitals/7c1e…/referrals/{id}/acknowledge            → status ACKNOWLEDGED
POST /hospitals/7c1e…/referrals/{id}/respond {"decision": "CONFIRMED", "note": "Come to Casualty"}
  → status CONFIRMED; the patient is notified (SMS only with the SMS_NOTIFICATIONS consent)
```

* Emergency referrals expire after 30 min. All others expire after `REFERRAL_EXPIRY_MINUTES` (default 120). Expiry is applied by the worker and also when a referral is read.
* A patient can have at most 5 open referrals, and only one open referral per hospital.
* Terminal states are CONFIRMED, DECLINED, EXPIRED and CANCELLED.
* A confirmation alone is not a booking. `respond` accepts `hold_resource_code` (a BED resource the hospital tracks with `available ≥ 1`): in the same transaction `reserved` goes up by one, `bed_hold.active` and `is_bed_reserved` become true, and the hold expires after `BED_HOLD_MINUTES` (worker) unless released first. `409 NO_BED_AVAILABLE`, `422 HOLD_RESOURCE_INVALID`.
* `POST /referrals` also accepts `assessment_id` (the patient's own), `bed_hold_requested` and `client_request_id` (8–64 chars; a retry returns the original request). Urgency is raised to the assessment's urgency if lower.
* Referral responses include `bed_hold{requested, resource_code, resource_name, held_at, expires_at, released_at, release_reason, active}`, `assessment` and `timeline[].kind`. Hospitals also see `patient.phone_verified` and `patient.approx_age`.

### 4.7 Analytics (aggregates only)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/analytics/states/{state_code}/overview` | STATE_AUTHORITY for that state, or platform admin | Hospital counts, per-resource totals, `data_freshness_pct`, `doctors_on_duty`, `districts[]`, `integrations`, `referrals_24h` |
| GET | `/analytics/states/{state_code}/report.csv` | as above | CSV comparison of districts |
| GET | `/analytics/districts/{district_id}/overview` | `analytics.district` for that district (state and platform roles cover all districts) | District aggregate with hospital drill-down. Out of scope → 404 |
| GET | `/analytics/shortages` | `analytics.district` | Query `state_code`. Critical resources with ≤10% available (`LOW`, or `CRITICAL` at 0). `no_data[]` is listed separately |
| GET | `/analytics/trends` | authority, or tenant:`analytics.hospital` when `hospital_id` is given | Query `resource_code, state_code, district_id?, hospital_id?, hours` (1–744) → hourly `points[]` |
| GET | `/hospitals/{hospital_id}/analytics` | tenant:`analytics.hospital` | Hospital aggregate plus `referrals_7d` and `update_events_7d` |

### 4.8 Platform administration (`identity/admin_router.py`)

> These routes are included in `api/v1/router.py`. If they are missing from `/openapi.json`, the API process is running an older build.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/admin/users` | `platform.users.manage` | Query `q, role, limit, offset` → users with their roles |
| POST | `/admin/users` | `platform.users.manage` | Body `email, full_name, role` (DISTRICT_AUTHORITY/STATE_AUTHORITY/PLATFORM_ADMIN), `district_code` or `state_code` |
| DELETE | `/admin/role-assignments/{assignment_id}` | `platform.users.manage` | Revokes the role and that user's sessions. Revoking your own PLATFORM_ADMIN role is refused |
| POST | `/admin/users/{user_id}/status` | `platform.users.manage` | Query `status` (ACTIVE/DISABLED). Disabling revokes the user's sessions |
| GET | `/admin/audit` | `platform.audit.read` | Query `action` (prefix), `entity_type, hospital_id, actor_id, since, limit, offset` |
| GET | `/admin/audit/verify` | `platform.audit.read` | `{ok, first_broken_id}` |

`GET /api/v1/metrics` (Prometheus text format) exists but is hidden from the schema.

---

## 5. Versioning

Breaking changes will use a new prefix (`/api/v2`). Within v1, fields are added but not removed.
Catalogue codes are stable: they are deactivated, never renamed.

## 6. Legacy API surface

The original emergency and clinic modules are still served by `backend/main.py` under `/api/*` (without `v1`) and `/ws/*`:

* triage and triage chat
* hospital routing and road routing
* ER bed soft-locks (`/api/sos/dispatch`, `/api/locks/*`)
* OPD tokens
* the clinic module (appointments, visits, bills, records)
* ambulance tracking
* the family circle
* legacy staff and patient authentication

These routes use their own error format, token scheme and in-memory or SQLite storage. They are documented in `README.md` §7. Their weaker security controls are listed in `SECURITY.md` §9.

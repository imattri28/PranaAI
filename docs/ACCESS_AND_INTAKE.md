# Access, Find Care intake and bed holds

How people sign in, how a patient's request reaches a hospital, and what must be configured outside the code
(SMS gateway, symptom model, ABDM) before those parts work for real.

## 1. Three separate ways in

| Who | Where | How |
|---|---|---|
| Patients | `/care/login` (Find Care starts here) | Indian mobile number + one-time code (OTP). No password. |
| Hospital administrators and staff, district and state health authorities | `/sign-in` — **Hospital & authority sign in** (linked in the public header and footer) | Work email + password, then an authenticator (TOTP) code. Accounts are created by invitation only. |
| Platform operators (the Prana AI owner / operations team) | `/platform-admin/login` — not linked from any public page | Email + password + TOTP, **always** (`PLATFORM_ADMIN_REQUIRE_MFA`, cannot be turned off in staging/production). |

The server enforces the split, not the UI: `POST /api/v1/auth/login` takes `portal: "organisation" | "platform"`.
An operator account is refused on the organisation page (`USE_PLATFORM_SIGN_IN`) and any other account is
refused on the platform page (`USE_ORGANISATION_SIGN_IN`). Both refusals are written to the audit log. A wrong
password gives the same `401` on either page. Staff and authority accounts can never sign in with phone OTP.

After sign-in, users go to their home portal: platform operator → `/admin`, state/district authority →
`/command`, hospital admin/staff → `/hospital`. Every API call is still checked against role and tenant scope
(`core/rbac.py`, `core/tenancy.py`); hiding a menu item is never the protection.

### 1.1 Creating the first platform operator

There is no public sign-up for operators. Bootstrap one on the server:

```bash
# Docker
docker compose exec -e PRANA_ADMIN_PASSWORD='<a long unique password>' prana-backend \
  python -m prana.cli create-admin --email ops@yourdomain.in --name "Ops Lead"
# or omit PRANA_ADMIN_PASSWORD to be prompted
```

Then open `http://<host>/platform-admin/login`, sign in, and you are sent to **Account security** to scan the
TOTP QR code with an authenticator app. Until that is done every operator endpoint answers `MFA_REQUIRED`.
Further operators and district/state authority accounts are invited from **Platform administration → Users &
roles**; hospital administrators invite their own staff from **Hospital portal → Staff**. A hospital
administrator cannot grant platform roles.

Lost authenticator or password: there is no self-service reset by design. After verifying the person's identity
out of band, someone with server access runs

```bash
docker compose exec prana-backend python -m prana.cli reset-access --email person@example.org [--password]
```

which clears the TOTP enrolment, revokes all sessions, unlocks the account, optionally sets a new password, and
writes `user.access_reset` to the audit log. The person enrols MFA again at the next sign-in.

## 2. Patient sign-in (OTP) and SMS delivery

Flow: `POST /auth/otp/request` → code generated (hashed with HMAC, 5-minute expiry, 60 s resend cooldown,
5 attempts, per-phone and per-IP rate limits, older codes invalidated) → SMS provider → `POST /auth/otp/verify`
→ session (access token + HttpOnly refresh cookie).

The response says what actually happened:

```json
{"sent": true,  "delivery": "sms",             "expires_in": 300, "resend_after": 60}   // gateway accepted it
{"sent": false, "delivery": "development_log", "expires_in": 300, "resend_after": 60}   // console provider: nothing sent
```

**Why OTP "did not work" before this change:** the deployment used `OTP_PROVIDER=console`, which only writes
the code to the API log, while the API still answered `sent: true`. In addition, `MSG91_API_KEY` and
`MSG91_OTP_TEMPLATE_ID` were not passed from `.env` into the containers at all, and `.env` lines of the form
`KEY=   # comment` reached the containers as the literal comment text. All three are fixed.

### 2.1 Development

`OTP_DEV_ECHO=true` (only honoured when `PRANA_ENV=development`, refused at start-up in staging/production)
returns the code as `dev_code`, and the sign-in screen shows it under a "Development mode: no SMS was sent"
warning. Without it, read the code from `docker compose logs prana-backend` (`DEV SMS (not sent)`).

### 2.2 Real SMS with MSG91 (India)

1. Create an MSG91 account and complete **DLT registration** (TRAI): principal entity, a 6-character sender
   header, and an OTP content template, e.g. `##otp## is your Prana AI verification code. It expires in 5
   minutes. Do not share it.` The variable must be named `otp`.
2. In MSG91 create a **Flow** using that DLT template and note its template id.
3. Set in `.env`, then `docker compose up -d prana-backend prana-worker`:
   ```
   OTP_PROVIDER=msg91
   SMS_PROVIDER=msg91
   MSG91_API_KEY=<authkey>
   MSG91_OTP_TEMPLATE_ID=<flow template id>
   MSG91_SENDER=<DLT header>
   OTP_DEV_ECHO=false
   ```
4. Request a code for your own number. A rejected request (bad template, DLT mismatch, no balance; MSG91 can
   return HTTP 200 with `type: error`) is now reported as `503 OTP_DELIVERY_FAILED` and logged without the code.

Limitation: referral status SMS are free text and DLT requires a registered template for every message, so with
MSG91 those SMS are recorded as failed deliveries; the in-app notifications still work. Register DLT templates
for them and map each notification kind to a template before relying on SMS updates.

## 3. Find Care intake

1. **Sign in** (OTP). Find Care, results and hospital request pages require a patient session.
2. **Your details** — prefilled, never invented: the OTP-verified mobile number (badge "Verified by OTP") and
   the saved profile (name, year of birth, gender), editable in place and saved to the profile.
3. **ABHA** — shown with its real status from `GET /patients/me/abha` (see §5). The legacy mock
   `/api/abha/{id}` is never used here.
4. **Symptoms** — typed, or spoken through the browser's speech recognition (English, Hindi or Urdu; ported
   from the original emergency triage wizard; audio is handled by the browser's speech service and only the
   text is sent), with quick-pick chips, duration, severity (1–10) and optional history, medicines and allergies.
   The clinical red-flag rules run **on every keystroke in the browser**, so emergency guidance (112/108) never
   waits for the server or a model.
5. **Location** — current location (after an explanation) or district.
6. Submit → `POST /triage/assessments` stores the intake and returns the combined result → results page.

### 3.1 How an assessment is decided (`prana/triage`)

| Step | Source | Can change urgency? |
|---|---|---|
| Red-flag rules (`matching/rules.py`, version `2026.11-draft`, **pending clinical review**) | deterministic | sets EMERGENCY when a warning sign matches |
| Patient severity ≥ 8/10 | deterministic | raises to at least URGENT |
| Symptom model (Gemini or Ollama) | language model, labelled "AI-generated" | may **raise** urgency; never lowers it |
| Need (type of care) | red flag's need always wins; else the model's suggestion if it is one of the allowed codes; else the rules' keyword hint | — |

The model only structures what the patient said (symptoms, body site, onset, duration, urgency indicators,
follow-up questions, an English summary for staff). Its output is validated against a schema; anything outside
the allowed values is dropped, never guessed. If the model is unreachable, misconfigured or returns invalid output,
the rules result is used and the screen says so. Nothing is presented as a diagnosis.

Model configuration (`.env`):

```
TRIAGE_MODEL_PROVIDER=auto      # auto | gemini | ollama | rules
GEMINI_API_KEY=<Google AI Studio key>
GEMINI_MODEL=gemini-2.5-flash
OLLAMA_URL=                     # e.g. http://host.docker.internal:11434 for a local model
TRIAGE_MODEL_TIMEOUT_SECONDS=8
```

`GET /api/v1/triage/status` shows which engine is active (no secrets). Note: the `GEMINI_API_KEY` in this
repository's local `.env` was never a key; it was the text of an inline comment (see §2). Put a real key there
to enable model-based extraction; until then the platform runs on the rules and labels it.

## 4. Requests, bed holds and the hospital inbox

`POST /referrals` accepts `assessment_id` (must belong to the patient), `bed_hold_requested` and
`client_request_id` (idempotency key; a retried submission returns the original request). The request's
urgency is never lower than the assessment's. The patient consents to share name, age, phone, symptom summary
and note with **that** hospital only; other hospitals never see it (`404`).

The hospital inbox (`/hospital/requests`) shows the intake with sources labelled, the OTP-verified phone, age,
and the bed-hold request. Staff can acknowledge, confirm or decline (with a reason), mark the patient
contacted, ask for more information (notifies the patient), and add internal notes (never shown to patients).

**Bed holds.** A request never reserves anything by itself. When confirming, staff may choose a bed type the
hospital tracks and that is reported available (`GET /hospitals/{id}/referrals/bed-options`). In the same
transaction `reserved` goes up by one through `resources.apply_update` (audited, publishes `resource.updated`,
so the public availability drops immediately), and the hold gets an expiry (`BED_HOLD_MINUTES`, default 60).
It ends when staff choose *Patient arrived*, *No-show* or *Release*
(`POST /hospitals/{id}/referrals/{rid}/release-hold`) or when the worker expires it; each removes the
reservation. "Patient arrived" does not mark the bed occupied: staff update occupancy when they admit.

## 5. ABHA / ABDM

Not available yet, and the product says so. Retrieving ABHA-linked details requires the deploying organisation
to be onboarded as an ABDM integrator by the National Health Authority (sandbox first, then production
approval), facility registration in the Health Facility Registry, and the patient's own ABDM authentication and
consent. An ABHA number is not a lookup key.

What exists: `prana/patients/abdm.py` (the adapter seam and status), `GET /patients/me/abha`, the
`patient_profiles.abha_address` column (to be filled only by an authorised link flow), and settings
`ABDM_MODE` (`disabled` | `sandbox` | `production`), `ABDM_CLIENT_ID`, `ABDM_CLIENT_SECRET`.
What is needed: sandbox credentials, then a connector implementing ABDM's ABHA verification (patient OTP issued
by ABDM) and profile fetch, tested end-to-end against the sandbox before `available` can become true. Follow the
current API documentation on the ABDM sandbox portal; it changes between versions.

## 6. Emergency page

`/emergency` is public and needs no sign-in: call buttons (112, 108, Tele-MANAS 14416), the same red-flag
check (typed or spoken), and the nearest verified emergency departments with phone numbers and reported
availability (always with freshness). It never claims an ambulance was dispatched or a bed booked. Signed-in
patients can go from a hospital card straight to an emergency request with a bed-hold request.

The previous emergency web app (role switcher, ER staff sign-in, ER dashboard, clinic desk, ambulance tracker)
is no longer mounted. Its backend (`/api/*`) still runs unchanged; see `LEGACY_EMERGENCY_SPEC.md`.

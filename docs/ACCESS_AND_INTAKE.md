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

### 2.3 Email code and Google sign-in (free alternatives to SMS)

Patients can also sign in with a one-time **email** code (same protections as phone codes: HMAC-stored, 5-minute
expiry, 5 attempts, resend cooldown, per-address and per-IP limits) or **Continue with Google** (OAuth 2.0 /
OpenID Connect, authorization code + PKCE on the server; `state`, `nonce` and the PKCE verifier in a signed 10-minute
cookie; Google's ID token checked for signature, audience, issuer, expiry, nonce and `email_verified`). Both create
or reuse a PATIENT account keyed by verified email (Google accounts are also linked by Google's stable `sub` in
`user_identities`) and issue the normal Prana AI session. Accounts with **any** organisation role — hospital staff
included — are refused on these routes and on phone OTP (`STAFF_LOGIN_REQUIRED`); they use password + TOTP.
Patients without a verified phone must give a contact number when sending a request; hospitals see it as not
verified.

**Free email delivery with Gmail:** turn on 2-Step Verification on a Gmail account, create an App password
(Google Account → Security → App passwords), then in `.env`:
`EMAIL_PROVIDER=smtp`, `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=<the gmail address>`,
`SMTP_PASS=<the 16-character app password>`, `SMTP_FROM=<the gmail address>`; restart `prana-backend`. Gmail allows
roughly 500 messages a day from a personal account — enough for a pilot, not for production (use a transactional
email service then).

**Google sign-in:** Google Cloud console → APIs & Services → OAuth consent screen (External; app name, support
email; scopes `openid`, `email`, `profile`) → Credentials → Create OAuth client ID → *Web application*, Authorised
redirect URI `http://localhost:3000/api/v1/auth/oauth/google/callback` (and your production URL later, which must be
https). Put the client ID and secret in `.env` as `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`, keep
`PUBLIC_APP_URL` matching the redirect URI's origin, and restart `prana-backend`. The button appears only when both
are set (`GET /api/v1/auth/providers`). While the consent screen is in "Testing", add the Google accounts allowed to
sign in as test users.

## 3. Find Care intake (one entry point, two modes)

Find Care is the only patient entry point. The top of the page switches between **I need care** and
**Emergency — help now**; `/emergency` and every "Emergency"/"SOS" button open the second mode. The 112 / 108 /
14416 call buttons are on the sign-in page itself and in the top strip of every page: calling never needs an account.

1. **Sign in** (OTP). Find Care, results and hospital pages require a patient session.
2. **Your details** — prefilled, never invented: the OTP-verified mobile number (badge "Verified by OTP") and
   the saved profile (name, year of birth, gender), editable in place and saved to the profile.
3. **ABHA** — shown with its real status from `GET /patients/me/abha` (see §5). The legacy mock
   `/api/abha/{id}` is never used here.
4. **Symptoms** — typed, or spoken (§7) in English, Hindi or Urdu, with quick-pick chips, duration, severity
   (1–10) and optional history, medicines and allergies. The clinical red-flag rules run **on every keystroke in the
   browser** (and on the English translation of spoken Hindi/Urdu), so emergency guidance never waits for a server.
5. **Location** — current location (after an explanation) or district.
6. Submit → `POST /triage/assessments` stores the intake → results with map and road routes (§6).

**Emergency mode** puts the call buttons first, asks for location immediately, makes the description optional,
searches 150 km for emergency care, and on the results shows the nearest hospitals *by road* first, with a callout
when an unconnected hospital is much closer than any connected one. Requests from this mode are sent as EMERGENCY
with a bed-hold request.

### 3.1 How an assessment is decided (`prana/triage`)

| Step | Source | Effect |
|---|---|---|
| Red-flag rules (`matching/rules.py`, version `2026.11-draft`, **pending clinical review**) | deterministic | EMERGENCY when a warning sign matches; the red flag's type of care wins |
| Keyword rules (`rules.interpret`) | deterministic | type of care when no red flag (e.g. "fever" → general consultation) |
| Patient severity ≥ 8/10 | deterministic | at least URGENT |
| Symptom model (local Ollama or Gemini) | language model, labelled "AI-generated" | may raise urgency by **one level**, never lower it, and **never to EMERGENCY on its own**; if it thinks it is an emergency the patient sees "call 112/108 if worried" (`model_flagged_emergency`) |
| Model's type of care | language model | used only when the rules found none, and never an emergency-only type without a red flag |

The model structures what the patient said (symptoms in English, body site, onset, duration, urgency indicators,
follow-up questions, an English summary for staff). Output is validated against a schema (Ollama structured
output); anything outside the allowed values is dropped. If the model is unreachable or returns invalid output, the
rules result is used and the screen says so. Nothing is presented as a diagnosis.

**Evaluation (2026-11-30, 14 mixed English/Hinglish/Hindi cases, live pipeline):** `qwen2.5:3b` on the RTX 3050
— 14/14 urgency and type of care within the expected range, ~2–3 s per case after warm-up. `qwen2.5:7b` — 13/14,
8–13 s, and it mistranslated Hindi body parts ("pet dard" → chest pain). The 3B model is the default. Symptom names
from the 3B model are sometimes left untranslated ("pet dard"); they are labelled AI-generated and never drive
urgency. Re-run `python scripts/eval_triage.py` (development stack) before changing the model, prompt or policy.

Model configuration (`.env`): `TRIAGE_MODEL_PROVIDER=auto` uses Gemini when `GEMINI_API_KEY` is set (the key in
this repository's local `.env` was never a key — it was comment text, see §2), otherwise the bundled `ollama`
service with `OLLAMA_MODEL=qwen2.5:3b`. `GET /api/v1/triage/status` shows the active engine.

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

## 6. Maps, road routes and real hospitals

`sh scripts/prepare_maps.sh` (once, ~5 minutes, needs Docker) downloads OpenStreetMap data for northern India from
Geofabrik and builds, all from the same data:

| Output | Used by |
|---|---|
| `osrm-data/region.osrm*` — J&K road graph (bounding box 73.3–77.0 E, 32.2–35.2 N, car profile) | `osrm` service: travel times for ranking (`/table`) and route lines (`GET /api/v1/route`) |
| `map-data/jk.pmtiles` — offline vector basemap, zoom 0–14 (~60 MB, Protomaps build) | web container at `/maps/jk.pmtiles`; the map makes **no external tile requests** |
| `map-data/jk-hospitals.geojsonseq`, `jk-districts.geojsonseq` | `python -m prana.cli import-osm-hospitals` |

Travel times: OSRM free-flow time × `ROUTE_TIME_FACTOR` (1.3, hill roads), labelled "road route, estimate". When
OSRM is down or a point is more than 2 km from any known road, a straight-line estimate is used and labelled as such.
A J&K administrative-boundary clip was tried first and rejected: it dropped ~70 % of roads (37k of 123k ways) and
produced impossible routes. Ranking weights now depend on urgency (`matching/service.py`): for routine care travel
time weighs most, so a 3-minute hospital is no longer ranked below a 79-minute one because of a specialist.

**Real hospitals.** `import-osm-hospitals` imports hospitals mapped in OpenStreetMap that lie inside a J&K district
boundary (PostGIS point-in-polygon; 2026-11-29: 337 imported, 144 outside J&K and 19 unnamed skipped). They live in
`directory_facilities`, separate from platform hospitals (tenants): no portal, no staff, **no availability**. Patients
see them as "Other hospitals nearby — not connected to Prana AI, call before you go", with road time, phone where
mapped (few are) and directions. Types are read from names and labelled as such; the same hospital mapped twice is
shown once. A listing within 250 m of an onboarded real (non-synthetic) hospital is linked to it and no longer shown
separately. Data © OpenStreetMap contributors, ODbL — keep the attribution. Re-run both commands to refresh.

## 7. Speech input

Recording uses the browser's `MediaRecorder` (Chrome, Edge, Firefox, Safari) and is transcribed by the bundled
`speech` service (faster-whisper `small`, int8 on CPU; ~2 s for a 7 s clip). For Hindi and Urdu it also returns an
English translation, shown to the patient and used by the safety rules (which do not cover Urdu script). Audio is
processed in memory and never stored. If the server cannot transcribe, the browser's own speech recognition is used
where it exists; otherwise the page says voice is unavailable. The engine choice waits for the server check, so a fast
tap no longer falls back to the browser engine (the cause of "speech not working" in Brave/Firefox and on networks
that block Google's speech service). The microphone needs `https` (or `localhost`).

## 8. Local AI services

| Service | Model | Size | Where |
|---|---|---|---|
| `ollama` | `qwen2.5:3b` (pulled on first start) | 1.9 GB | GPU with `docker-compose.gpu.yml` (set `COMPOSE_FILE`), else CPU (~5–10× slower) |
| `speech` | faster-whisper `small` (downloaded on first start) | ~480 MB | CPU |

Both start with `docker compose up -d`. The first request after a restart loads the model (~15 s).

The previous standalone emergency web app (role switcher, ER staff sign-in, ER dashboard, clinic desk, ambulance
tracker) is no longer mounted. Its backend (`/api/*`) still runs unchanged; see `LEGACY_EMERGENCY_SPEC.md`.

## 9. Hospital claims and publication controls

**Claiming a listing.** Every OpenStreetMap listing in Find Care has "Work at this hospital? Claim this listing",
which opens the registration form prefilled from `GET /api/v1/directory/{id}` (name, district, type, location, phone,
address). The application references the listing (`directory_facility_id`); only one open application per listing
is accepted, and linked listings cannot be claimed. The platform admin's review screen shows the listing, a link to
it on OpenStreetMap and the distance between the applicant's pin and the listing (flagged over 500 m). Verifying
the hospital links the listing to it, so it no longer appears as "not connected".

**Publication controls** (`/hospital/publishing`, hospital admins; `GET/PUT /hospitals/{id}/publication`, audited):
bed and equipment numbers or status only, equipment shown or hidden, doctor roster with names / specialties only /
hidden, email and website shown or hidden. Enforced on the server on the availability endpoint, discovery results
and their explanation lines, the public roster and the public profile; ranking still uses the real figures. Always
public (platform policy): name, type, address, location, main and emergency phone, 24x7 status, services and their
status, and every resource's status with its last-updated time and source. Hospital staff always see everything.

## 10. OPD visits, records and family contacts (from the old emergency app)

| Old feature | Now | Notes |
|---|---|---|
| OPD booking (instant, demo hospitals) | **OPD visit requests** on connected hospitals: department (or general OPD), date (today to +30 days), session, reason. The hospital confirms with a token number (allocated per hospital, day and department under a lock) and optional time, or declines with a reason; then check-in → completed, or no-show. Patient can cancel. Idempotent submission. | `/appointments`, `/hospitals/{id}/appointments`; hospital page "OPD visits" |
| Patient records (looked up by phone without sign-in) | **My records** (`/care/records`): the signed-in patient's own visits, requests and symptom checks | The old phone lookup exposed records without authentication and is not carried over. Hospital-held records need ABDM |
| Family circle | **Family contacts** (up to 3, in Profile). On an urgent or emergency request the patient may tick "Text my family contacts": each gets the hospital name, phone and reference by SMS, once (never on a retried submission) | `/patients/me/family`; audited without message content |
| Ambulance tracker, ER desk, clinic desk, crowd vision | Not carried over | Staff tools of the old app; the hospital portal replaces the ER desk and request handling |
| Low-bandwidth SMS / USSD mode | **Not built** | Needs an SMS gateway with DLT templates and a USSD short code from an operator (see §2.2) |

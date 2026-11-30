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
4. **Symptoms** — typed (English, Hindi, Urdu, Punjabi, Hinglish), or spoken (§7) in English, Hindi or Urdu, with
   quick-pick chips, duration, severity (1–10) and optional history, medicines and allergies. The clinical red-flag
   rules run **on every keystroke in the browser** (and on the English translation of spoken Hindi/Urdu), so
   emergency guidance never waits for a server.
5. **Location** — current location (after an explanation) or district.
6. Submit → `POST /triage/assessments` stores the intake → results with map and road routes (§6), and a short
   pre-written reply in the patient's language, read aloud after a spoken intake (§7.1).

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
boundary (PostGIS point-in-polygon), then applies the verified corrections in `backend/prana/directory/curated_jk.py`
(`--no-curation` skips them). They live in `directory_facilities`, separate from platform hospitals (tenants): no
portal, no staff, **no availability**. Patients see them as "Other hospitals nearby — not connected to Prana AI, call
before you go", with road time, phone where known and directions. A listing within 250 m of an onboarded real
(non-synthetic) hospital is linked to it and no longer shown separately. Data © OpenStreetMap contributors, ODbL —
keep the attribution. Re-run both commands to refresh.

- **One listing per facility.** osmium exports a building outline twice (way `w123` and area `a246`); both are the
  way `w123`. Different elements with the same name within 150 m (a point and an outline) are merged: the extra rows
  stay inactive with `merged_into_id`, and the kept listing's `osm_refs` lists every element, so each listing traces
  back to openstreetmap.org. Re-imports are idempotent and keep listing ids (claims stay valid).
- **Not listed:** unnamed features, vets, parts of a hospital mapped as their own feature ("Casualty", "… Gate
  Entrance"), anything "under construction" or tagged disused, and phones that cannot be the facility's line (service
  codes such as 102/108, numbers without an STD code). STD landlines mapped without the leading 0 get it back.
- **District names.** OSM spells some districts differently ("Bandipore"); without the alias the importer used the
  much smaller Bandipora *tehsil* and silently dropped Gurez, Sonawari and Hajin.
- 2026-11-30, `map-data` of 2026-11-29: 337 → 289 active listings (44 outline/area double imports and 5 same-name
  duplicates merged, 3 non-facilities removed, 3 hidden, 6 Bandipora hospitals and 1 curated listing added); 31
  listings carry verified details; phones on 29 listings (was 14), websites on 14 (was 9).

### Curating real hospitals (verified details only)

`curated_jk.py` is versioned data (`DATASET_VERSION`), reviewed like code. Rules:

1. **Every value has a source.** Each field is a `Fact(value, source_url, note)` read on that page on `verified_on`.
   Preferred: the hospital's or medical college's own site; Government of J&K district sites
   (`<district>.nic.in/public-utility-category/hospitals/`, `ramban.gov.in`); GMC sites. Wikipedia/Wikidata only to
   corroborate names and coordinates of large institutions; news only for status (opened, moved, not open yet).
   Directories (Justdial, Practo, Bajaj Finserv Health, myupchar…) are never a source.
2. **Never guess.** A phone, website or coordinate that cannot be verified is left out. If official sources conflict,
   use the official one closest to the hospital and write the conflict in `note`. A website that does not load is not
   shown (say so in `notes`).
3. **Correct, merge, clear or hide.** `osm=("w…", "n…")` names the OSM elements that are this facility (the first is
   kept, the rest are merged into it). `clear=(("phone", reason),)` removes an OSM value official sources contradict.
   `hide=Fact(reason, source)` takes a listing off the map (e.g. AIIMS Awantipora until its OPD opens; a college
   campus that is not where patients are seen). An entry with no `osm` is a listing of its own (`source = CURATED`)
   and needs a verified `location` and district code.
4. **Show provenance.** The API returns `verified` (fields, date, source URLs, `removed`) and Find Care shows
   "Checked against official sources on …" with links; OSM-derived locations keep "© OpenStreetMap contributors".
   Nothing here is availability — the listing still says "call before you go".

To add or correct an entry: find the element on openstreetmap.org (or in `map-data/jk-hospitals.geojsonseq`), open the
official page, add or edit the `Curated(...)` entry with a source for every field, bump `DATASET_VERSION`, run the
import and check its summary (it lists entries whose OSM elements were not found). Covered so far (2026-11-30): GMC
Jammu, SMGS, Government Hospitals Gandhi Nagar and Sarwal, ASCOMS, AIIMS Vijaypur, G.B. Pant Cantonment Hospital,
ESIC Bari Brahmana, SMVD Narayana (Kakryal, Katra), CHC Katra, DH Reasi, GMC Udhampur, Banihal, SKIMS Soura and
Bemina, SMHS, Lal Ded, G.B. Pant Sonwar, Children Hospital Bemina, Bone & Joint, Chest Disease, Super Speciality and
Psychiatric hospitals Srinagar, JLNM, MMABM Anantnag, GMC Handwara, DH Pulwama, Shopian, Ganderbal, Bandipora and
Budgam. Not yet listed because location or name could not be verified: GMC Rajouri, GMC Baramulla, GMC Kathua's
hospital, GMC Doda's associated hospital (two unverified OSM points), Super Speciality, Psychiatric and Chest Disease
hospitals Jammu, and the district hospitals of Samba, Poonch, Kishtwar, Ramban and Kathua.

## 7. Speech input

Recording uses the browser's `MediaRecorder` (Chrome, Edge, Firefox, Safari) and is transcribed by the bundled
`speech` service (faster-whisper `small`: on the NVIDIA GPU, int8_float16, when `docker-compose.gpu.yml` is in use,
otherwise int8 on CPU; it falls back to CPU by itself if the GPU is unusable). For Hindi and Urdu it also returns an
English translation, shown to the patient and used by the safety rules (which do not cover Urdu script). Audio is
processed in memory and never stored. If the server cannot transcribe, the browser's own speech recognition is used
where it exists; otherwise the page says voice is unavailable. The engine choice waits for the server check, so a fast
tap no longer falls back to the browser engine (the cause of "speech not working" in Brave/Firefox and on networks
that block Google's speech service). The microphone needs `https` (or `localhost`).

### 7.1 Spoken replies in the patient's language

After a symptom check the patient gets a short reply **in the language they used**, on screen and read aloud
(`assessment.reply`, `POST /api/v1/speech/tts`). After a *spoken* intake it is read aloud once automatically on the
results page (never again after a reload); otherwise there is a Listen / Stop button.

**What is said** (`backend/prana/triage/voice_reply.py`, template version `2026.11-draft`): pre-written templates
only, never model text, built from the decision the safety rules (and the capped model) already made: urgency, type
of care (`rules.NEEDS`) and the first red flag (`rules.RED_FLAGS`, each message translated). Two to four short
sentences. Every reply says it is not a diagnosis; every EMERGENCY reply says to call 112 or 108 now. When the rules
could not read the description (no Latin letters and no trusted English translation: typed Urdu or Punjabi, and
Devanagari, where only a few phrases are covered) a routine reply gives **no reassurance**; it says instead that the
automatic check may miss warning signs and names the ones that mean "call 112 or 108 now".

**Which language:** spoken intake uses the language the speech service detected; typed intake is decided from the
script (Devanagari → Hindi, Perso-Arabic → Urdu, Gurmukhi → Punjabi) and a small romanised-Hindi word list
("mujhe bukhar hai" → Hindi); anything else gets English.

| Language | Speech input | Reply text | Voice | Status |
|---|---|---|---|---|
| English | yes | source text | on-device browser English voice first (MMS English garbles "chest pain"), else server MMS `mms-tts-eng` | supported |
| Hindi (Devanagari) | yes | translated | server MMS `mms-tts-hin`; browser hi-IN voice as fallback | supported; translation pending review |
| Urdu (Perso-Arabic, Nastaliq) | yes | translated, shown right-to-left | server MMS `mms-tts-urd-script_arabic`; browser ur voice as fallback | supported; translation pending review |
| Punjabi (Gurmukhi) | **no**, typed only | translated | server MMS `mms-tts-pan` | supported for typed text; translation pending review. Speech input is not offered: Whisper `small` wrote Punjabi in Devanagari or Latin gibberish in our tests and mistranslated it, and the safety rules read that translation |
| Kashmiri | no (not in Whisper's language list) | not written | no MMS-TTS voice exists | **planned, needs native-speaker review.** Perso-Arabic text gets the Urdu reply, Devanagari text the Hindi reply; nothing is guessed |
| Dogri | no (not in Whisper's language list) | not written | an MMS voice exists (`mms-tts-dgo`) | **planned, needs native-speaker review.** Devanagari text gets the Hindi reply |
| Gojri | no | not written | no MMS-TTS voice | not planned yet; Urdu or Hindi reply by script |

**All non-English templates are drafts and must be reviewed by native-speaking clinicians before a real pilot.**
The screen says so under each translated reply ("awaiting review by a native-speaking clinician"; API field
`translation_status`). `tests/test_voice_reply.py` checks that every need and red flag has every translation in the
right script, the 112/108 and not-a-diagnosis sentences, and the sentence count.

**Voice engine and why.** Meta **MMS-TTS** (VITS, ~36 M parameters per language, 16 kHz, via `transformers` on CPU)
inside the `speech` service. Its tokenizers read Devanagari, Urdu and Gurmukhi directly (`is_uroman` is false for all
four models), so no romanisation step is needed. Alternatives checked on 2026-11-30: Piper has a Hindi voice but no
Urdu or Punjabi voice; AI4Bharat Indic Parler-TTS (Apache-2.0, many Indian languages) has ~0.9 B parameters, too slow
on this CPU, and the 6 GB GPU is shared with Ollama; Indic-Mio (0.6 B, LLM-based) targets GPUs; Kokoro-82M has no
Urdu voice.

* **Licence: the MMS-TTS weights are CC-BY-NC-4.0 (non-commercial).** Acceptable for this pilot/demo only. Before any
  commercial use, swap the engine: implement `languages`, `status()` and `synthesize()` (see `MmsEngine` in
  `speech/tts.py`) for another engine and select it with `TTS_ENGINE`; the API and the frontend do not change.
  `TTS_ENGINE=none` turns the server voice off (browser voices only; with no matching browser voice the button is
  hidden).
* Numbers are read digit by digit in words ("112" → "एक एक दो"), because the models were trained on text without
  numerals. Punctuation becomes pauses (each clause is synthesised separately).
* Audio is cached per clause in memory (clauses such as "call 112 or 108" and "this is not a diagnosis" repeat in
  every reply), so usually only the first sentence of a new reply is synthesised. Nothing is written to disk.
* The models (4 × ~139 MB) download once into the `prana-whisper` volume, next to Whisper, and load in ~1.5 s per
  language on later starts. Per-language state: `GET /api/v1/speech/status` → `tts.languages`.

**Measured (2026-11-30, RTX 3050 laptop, Docker Desktop on WSL2):**

| | Result |
|---|---|
| TTS, new reply, nothing cached | 4.8–5.5 s for 13–18 s of audio (en/hi/ur/pa alike); a 37 s Hindi reply took 7.7 s |
| TTS, reply sharing clauses with earlier ones | 2.6 s (English emergency reply, 3 of 4 clauses new) |
| TTS, cached reply, through the API | 0.03–0.08 s |
| Browser: tap Listen → audio playing (cached / first fetch) | ~0.3 s / ~1 s |
| Spoken intake → results page → reply playing by itself | ~2 s after the results page opened |
| WAV size | 16 kHz mono 16-bit, ~32 KB per second (a 13 s reply is ~400 KB) |
| Intelligibility (MMS audio transcribed back with Whisper `small`) | Hindi, Urdu and Punjabi largely recoverable; English MMS weak on key words ("chest pain" → "caste pen"), hence the on-device English voice first. A listening check by native speakers is still needed |

Settings: `TTS_ENGINE` (mms | none), `TTS_LANGUAGES` (default `en,hi,ur,pa`), `TTS_MAX_CHARS` (600),
`TTS_TIMEOUT_SECONDS` (30). `POST /speech/tts` is limited to 120 requests per user per hour.

## 8. Local AI services

| Service | Model | Size | Where |
|---|---|---|---|
| `ollama` | `qwen2.5:3b` (pulled on first start) | 1.9 GB | GPU with `docker-compose.gpu.yml` (set `COMPOSE_FILE`), else CPU (~5–10× slower) |
| `speech` | faster-whisper `small` (speech-to-text) | ~480 MB | GPU (int8_float16) with `docker-compose.gpu.yml`, else CPU (int8); automatic fallback |
| `speech` | MMS-TTS en / hi / ur / pa (spoken replies) | 4 × 139 MB | CPU (see below) |

All start with `docker compose up -d`. Models are downloaded once into named volumes (`prana-ollama`,
`prana-whisper`) and survive restarts and image rebuilds. Never use `docker compose down -v`: it deletes them.

**GPU (measured 2026-11-30, RTX 3050 Laptop, 6 GB):** Ollama with qwen2.5:3b loaded uses ~2.6 GB; Whisper `small` on
the GPU adds ~0.5 GB (total ~3.1 GB of 6 GB). Moving Whisper to the GPU also cut the speech container's RAM from
2.3 GB to 1.4 GB. Transcription plus English translation of the same 13–31 s clips, CPU int8 → GPU int8_float16,
average: English 3.2 → 1.0 s, Hindi 9.7 → 4.7 s, Urdu 11.8 → 2.3 s. Text-to-speech stays on CPU: a CUDA build of
PyTorch would add ~3 GB to the image and 0.5–1 GB of VRAM for a 36 M-parameter model that, with the clause cache,
answers in a few seconds or less. The image carries only the CUDA 12 cuBLAS library that CTranslate2 loads
(`nvidia-cublas-cu12`; CTranslate2 4.9 does not use cuDNN). A one-second warm-up at start-up checks the GPU path; if
it fails, the log says so and Whisper runs on CPU (`GET /api/v1/speech/status` → `device`). With VRAM to spare,
`WHISPER_MODEL=medium` should transcribe Hindi, Urdu and Punjabi better; it has not been evaluated here.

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

> **Note (2026-11-29):** This is the original specification of the Prana AI *emergency & clinic* modules
> (rule-based triage, mountain-aware routing, ER bed soft-locks, OPD clinic, ambulance and family circle).
> These modules still run on the legacy `/api/*` surface and in the web app at `/emergency`. The platform
> described in `README.md` and `docs/ARCHITECTURE.md` (`/api/v1`) supersedes the rules here where they
> conflict — notably R-05 (CORS is now an explicit allow-list), R-10 (the frontend is now a Vite/TypeScript
> app) and R-01 (optional managed services such as SMS gateways are supported via provider adapters).

# Prana AI — Emergency Triage, Predictive Capacity & Mountain Routing Grid

> **Event:** IEEE Student Branch & BPA AI/ML Ideathon, Shri Mata Vaishno Devi University (SMVDU)
> **Domains:** Healthcare (diagnostics, patient support, health analytics) · Social Impact
> **Mandate:** 100% open-source AI/ML and geospatial stack, containerized with Docker, designed to be compatible with India's Digital Public Infrastructure (ABDM/ABHA, Bhashini, HL7 FHIR).
> **Status:** Hackathon prototype. Decision-support demo only, **not a medical device**. All hospital, patient and ABHA data are synthetic.

---

## Quick Start

```bash
git clone <repo> && cd Prana-AI
docker compose up --build          # first build installs CPU torch; takes a few minutes
# Frontend:  http://localhost:3000
# API docs: http://localhost:8000/docs
```

No `.env` is required. Optional overrides: `ENABLE_YOLO=false` (force HOG/heuristic vision),
`LOCK_TTL_SECONDS=20` (short locks for testing expiry), `SEED=42` (demo determinism).
After the first build everything runs offline (R-07); map tiles are the only online extra.

### Frontend visual system

The frontend keeps its no-build, single-file runtime contract while using a calm,
responsive health-tech visual system. Runtime tokens and interaction styles remain
inline in `frontend/index.html`; the reference values are also recorded in
[`frontend/design-tokens.json`](frontend/design-tokens.json). The redesign adds
system dark mode, mobile-safe 112 / 108 access, keyboard-visible focus states,
quick symptom chips and a non-blocking hospital
availability state. No backend routes, request shapes, or API contracts change.

The frontend opens on the **patient view** by default (no login — seconds matter).
The **☰ menu** (top right) switches to the **ER / Clinic staff** view, which requires
sign-in. Demo credentials: username `staff`, password `prana123` (override with
`STAFF_PASSWORD`; sessions are HMAC-signed, 12 h TTL, and now survive restarts because
`AUTH_SECRET` is pinned in `docker-compose.yml` — override it before any real use).
Staff-guarded endpoints: lock confirm/release, crowd vision, active-lock list, ER
WebSocket, and all clinic-desk operations (check-in, encounter completion, payments,
patient registry).

**Installable app (PWA, user-directed):** patients can "download" the app via the
browser's *Install / Add to Home Screen*. This adds two tiny static files beside the
single-file frontend — `manifest.webmanifest` and `sw.js` (plus generated PNG icons) —
served by the same nginx container; `index.html` itself stays one file with all app
CSS/JS inline, so R-10's no-build-step, no-npm intent is preserved. The service worker
caches only the app shell: **`/api/*` is never cached** (triage, locks and clinic data
must be live), and offline the app still opens with the R-18 fallback list.

**Deploying beyond localhost (checklist):** the defaults above are demo-only. Before
exposing the stack on a network: (1) override `AUTH_SECRET`, `STAFF_PASSWORD` and the
`STAFF_SALT` default in `backend/hospital_data.py` via env; (2) serve the frontend over
HTTPS behind a TLS reverse proxy — browsers require a secure context for the service
worker/install prompt anyway (plain `localhost` is exempt); (3) remove the
`"8000:8000"` port publish for `prana-backend` so the API is only reachable through the
frontend proxy; (4) the clinic database lives in the `prana-data` volume at
`/data/prana.db` — include it in backups; (5) everything remains **synthetic demo data**
(§9.7) — do not enter real patient information into the prototype.

**Post-prototype scope (user-directed):** beyond emergency triage, the grid now covers
routine care modeled on OpenEMR's workflow — patients book OPD appointments
(`backend/clinic.py`: patient registry → appointment → front-desk check-in → encounter
with fee sheet → invoice → payment). Patients track visits and bills by phone number
under "My records"; staff manage the day sheet from the Clinic Desk tab. Direct links:
`?role=patient` / `?role=hospital`.

---

## 0. How to Use This Document (Read First, Agents)

This file is the **single source of truth** for building Prana AI. It is written as an executable specification.

- Keywords **MUST**, **MUST NOT**, **SHOULD**, **MAY** follow RFC 2119.
- Every rule has an ID (`R-xx`). When you make a design decision, cite the rule ID in a code comment.
- Build in the order given in [Section 15](#15-agent-build-order-checklist). Do not skip ahead.
- If the spec is ambiguous, choose the **simplest option that satisfies the Acceptance Criteria** ([Section 16](#16-acceptance-criteria--demo-script)) and leave a `# ASSUMPTION:` comment.
- Do not add features, services or dependencies that are not listed here.

---

## 1. Non-Negotiable Rules

| ID | Rule |
|----|------|
| **R-01** | **Zero paid dependencies.** MUST NOT require paid API keys (no OpenAI, Google Maps, Twilio, etc.). Use open-source libraries, free tiles (OpenStreetMap / CartoDB), browser-native Web Speech API, and deterministic fallbacks. |
| **R-02** | **Fail-safe hybrid AI.** Every AI module (triage, bed prediction, crowd vision) MUST have a deterministic fallback. The demo MUST NOT crash or return 5xx when internet, GPU, model files or optional packages are missing. Each response MUST report which method was used (`"method"` field). |
| **R-03** | **No server-side webcam.** MUST NOT call `cv2.VideoCapture(0)` in the backend container (Docker Desktop on Windows/macOS cannot pass `/dev/video0` through). The **browser** captures frames via `navigator.mediaDevices.getUserMedia`, encodes them as base64 JPEG and `POST`s them to `/api/vision/crowd-count`. |
| **R-04** | **Fixed ports.** Backend (FastAPI + Uvicorn + WebSockets) on `8000`. Frontend (Nginx static) on `3000`. Do not change them. |
| **R-05** | **CORS wide open** for local multi-device testing: `allow_origins=["*"]`, `allow_methods=["*"]`, `allow_headers=["*"]`. |
| **R-06** | **Single-command run:** `docker compose up --build` MUST build and start everything with no manual steps, no `.env` required, and no host-installed Python. |
| **R-07** | **Offline-capable demo.** After the first build, the backend MUST run with no internet. (Frontend map tiles and CDN scripts are the only allowed online dependencies; see R-18 for the degraded-map fallback.) |
| **R-08** | **Deterministic demo data.** All randomness MUST use a fixed seed (`42`) unless a request supplies a `seed`, so demos are reproducible. |
| **R-09** | **Safety copy.** UI MUST show a visible emergency advisory containing *112 / 108*. *[Amended 2026-10-28, user-directed: the banner reads "In a medical emergency, call 112 / 108 now." — prototype/ideathon wording was removed from the UI so the product presents as a real service; the prototype-not-a-medical-device and synthetic-data disclaimers live in this README (§9.7) instead of the interface.]* |
| **R-10** | **Frontend is one file:** `frontend/index.html` (inline CSS + JS, CDN allowed only for Leaflet). No build step, no npm. |
| **R-11** | **Pinned Python dependencies** in `requirements.txt`; the image MUST build on `python:3.11-slim` (linux/amd64 and linux/arm64). |
| **R-12** | **API prefix and shape.** All REST routes live under `/api`. All errors use the envelope in [Section 7.1](#71-conventions). |

---

## 2. Problem & Solution Summary

In the "Golden Hour" of cardiac arrest, polytrauma, stroke and high-altitude respiratory distress, patients in mountainous regions of **Jammu & Kashmir (Katra, Reasi, Udhampur, Jammu)** lose time to *blind hospital hopping*: families drive to the nearest clinic and find no free ICU bed, no ventilator or cath lab, or no specialist on duty. Meanwhile routine OPD visits overcrowd tertiary emergency rooms.

**Prana AI** is a dual-mode orchestration grid:

| Mode | Trigger | What it does |
|------|---------|--------------|
| **RED ALERT** | ESI 1–2 | Multilingual symptom intake → ESI classification → required-infrastructure mapping → ML 60-min ICU bed forecast → **Mountain-Aware Survival Score** ranking → **15-min bed soft-lock** → **WebSocket pre-arrival SOS** (with ABHA summary) to the hospital's ER dashboard. |
| **GREEN CARE** | ESI 3–5 | Routes to a nearby PHC / OPD clinic with the shortest predicted queue and issues a digital appointment token. |
| **OFFLINE** | No mobile data | Simulated 2G/USSD/SMS packet triage (`PRANA#SOS#...`) for dead-zone hill pockets. |

---

## 3. System Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (prana-frontend :3000)"]
    UI["Patient UI<br/>Voice/Text + Leaflet map"]
    DASH["Hospital ER Command Dashboard"]
    CAM["Webcam capture (getUserMedia)"]
    SMS["SMS/USSD simulator modal"]
  end
  subgraph Backend["prana-backend (FastAPI :8000)"]
    API["REST /api/*"]
    WS["WebSocket /ws/hospital/{id}"]
    TRI["Triage Engine<br/>(LLM optional + rules)"]
    RT["Routing + Survival Score"]
    LK["Bed Soft-Lock Manager"]
    ML["ml_predictor.py<br/>(XGBoost / heuristic)"]
    VIS["vision_crowd.py<br/>(YOLOv8n / HOG / heuristic)"]
    DB["hospital_data.py<br/>(in-memory state + ABHA mock)"]
  end
  UI -->|POST /api/triage, /api/route, /api/sos/dispatch| API
  CAM -->|base64 JPEG| API
  SMS -->|POST /api/sms/simulate| API
  API --> TRI --> RT --> LK
  RT --> ML
  API --> VIS
  LK --> DB
  LK -->|SOS_ALERT, BED_LOCK_UPDATE| WS
  WS --> DASH
```

**Data flow for RED ALERT**

1. `POST /api/triage` → `TriageResult` (ESI, mode, required infrastructure).
2. `POST /api/route` → ranked hospitals with `survival_score` breakdown.
3. `POST /api/sos/dispatch` → creates a `BedLock` (TTL 15 min), builds the SOS payload with ABHA/FHIR summary, broadcasts `SOS_ALERT` on the receiving hospital's WebSocket channel.
4. Hospital dashboard calls `POST /api/locks/{lock_id}/confirm` (patient arrived) or `.../release`.
5. Unconfirmed locks expire automatically after 15 minutes and free the bed.

---

## 4. Tech Stack

| Layer | Choice | Notes |
|-------|--------|-------|
| API | FastAPI, Uvicorn (`standard` extra for WebSockets) | Async handlers; Pydantic v2 models |
| ML | scikit-learn, XGBoost, NumPy, pandas, joblib | Synthetic training data generated in-code |
| Vision | OpenCV (headless), Ultralytics YOLOv8n | Lazy-loaded; HOG person detector and heuristic as fallbacks |
| Triage LLM (optional) | Local open-source LLM via **Ollama** HTTP API | Only used if `OLLAMA_URL` is set and reachable; never required (R-01, R-02) |
| Frontend | Vanilla JS, Leaflet.js, Web Speech API | Single HTML file (R-10) |
| Maps | OpenStreetMap / CartoDB tiles | No keys |
| Infra | Docker, Docker Compose, Nginx (alpine) | R-04, R-06 |

### 4.1 `backend/requirements.txt` (starting pins, re-freeze after first green build)

```text
fastapi==0.115.0
uvicorn[standard]==0.30.6
pydantic==2.9.2
python-multipart==0.0.9
websockets==13.0
numpy==1.26.4
pandas==2.2.2
scikit-learn==1.5.2
xgboost==2.1.1
joblib==1.4.2
opencv-python-headless==4.10.0.74
ultralytics==8.3.0
httpx==0.27.2
```

> **Image-size note:** `ultralytics` pulls PyTorch. In the Dockerfile install CPU-only torch first:
> `pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu`.
> YOLO weights (`yolov8n.pt`) MUST be downloaded **at build time** (see Dockerfile) so runtime needs no internet (R-07).

---

## 5. Directory Structure (exact)

```text
Prana-AI/
├── README.md                  # This specification
├── docker-compose.yml         # Orchestrates backend + frontend
├── backend/
│   ├── Dockerfile             # python:3.11-slim + ML/vision deps
│   ├── requirements.txt       # Pinned packages (Section 4.1)
│   ├── main.py                # FastAPI app: routes, triage, routing, locks, WS, SMS
│   ├── ml_predictor.py        # 60-min ICU bed predictor (XGBoost + heuristic fallback)
│   ├── vision_crowd.py        # ER waiting-room crowd estimator (YOLOv8n/HOG/heuristic)
│   └── hospital_data.py       # Seed hospitals, mock ABHA records, in-memory state
└── frontend/
    ├── Dockerfile             # nginx:alpine, copies index.html
    └── index.html             # Single-page app (patient UI + ER dashboard + modals)
```

**Do not create other top-level files or folders** except `backend/models/` (git-ignored, runtime-generated `bed_model.joblib`) and `.dockerignore` / `.gitignore`.

### 5.1 Module responsibilities

| File | Owns | MUST NOT |
|------|------|----------|
| `main.py` | HTTP/WS endpoints, request validation, triage engine, routing/scoring, lock manager, SMS parser, event broadcasting | Contain ML training code or image processing code |
| `ml_predictor.py` | Synthetic data, model train/load, `predict_free_beds(...)`, heuristic fallback | Import FastAPI |
| `vision_crowd.py` | Base64 decode, person counting, wait-time estimate, fallbacks | Open any camera device |
| `hospital_data.py` | `HOSPITALS`, `ABHA_RECORDS`, `get_hospital()`, state mutators, symptom→infrastructure table | Make network calls |

---

## 6. Docker & Networking Contract

### 6.1 `docker-compose.yml`

```yaml
services:
  prana-backend:
    build: ./backend
    container_name: prana-backend
    ports:
      - "8000:8000"
    environment:
      - ENABLE_YOLO=true          # set false to force HOG/heuristic
      - OLLAMA_URL=               # empty = deterministic triage only
      - SEED=42
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request;urllib.request.urlopen('http://localhost:8000/api/health')"]
      interval: 10s
      timeout: 5s
      retries: 10
    restart: unless-stopped

  prana-frontend:
    build: ./frontend
    container_name: prana-frontend
    ports:
      - "3000:80"
    depends_on:
      prana-backend:
        condition: service_healthy
    restart: unless-stopped
```

### 6.2 `backend/Dockerfile` (reference)

```dockerfile
FROM python:3.11-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir -r requirements.txt
# Pre-fetch YOLO weights at build time so runtime is offline-safe (R-07). Failure must NOT break the build.
RUN python -c "from ultralytics import YOLO; YOLO('yolov8n.pt')" || echo "YOLO weights unavailable, HOG fallback will be used"
COPY . .
# Pre-train bed model at build time; runtime retrains if file is missing.
RUN python -c "import ml_predictor as m; m.train_and_save()" || true
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
```

### 6.3 `frontend/Dockerfile`

```dockerfile
FROM nginx:alpine
COPY index.html /usr/share/nginx/html/index.html
EXPOSE 80
```

### 6.4 Frontend → backend URL

The frontend MUST compute the API base dynamically so other devices on the LAN work:

```js
const API = `${location.protocol}//${location.hostname}:8000`;
const WS  = `${location.protocol === "https:" ? "wss" : "ws"}://${location.hostname}:8000`;
```

> **Camera caveat:** `getUserMedia` only works in a *secure context* (`https://` or `http://localhost`). On a phone/laptop opening `http://<LAN-IP>:3000`, the camera is blocked. The webcam modal MUST therefore also offer **"Upload image"** and **"Use sample image"** buttons (R-02).

---

## 7. API Specification

### 7.1 Conventions

- Base URL: `http://localhost:8000`. JSON in/out. UTF-8 (Devanagari supported).
- Timestamps: ISO-8601 UTC (`2026-10-27T10:15:30Z`).
- Coordinates: WGS-84 decimal degrees, fields `lat`, `lon`.
- **Error envelope** (all 4xx/5xx):

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "human readable", "details": {} } }
```

Codes: `VALIDATION_ERROR`, `NOT_FOUND`, `NO_CANDIDATE_HOSPITAL`, `LOCK_EXPIRED`, `LOCK_CONFLICT`, `INTERNAL_ERROR`.

### 7.2 Endpoint Summary

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/health` | Liveness + module status (which fallbacks are active) |
| GET | `/api/hospitals` | List hospitals with live state |
| GET | `/api/hospitals/{hospital_id}` | One hospital |
| POST | `/api/triage` | Symptoms → ESI, mode, required infrastructure |
| POST | `/api/route` | Ranked hospital recommendations (RED or GREEN) |
| POST | `/api/sos/dispatch` | RED: soft-lock bed + push SOS to hospital WS |
| POST | `/api/locks/{lock_id}/confirm` | Mark patient arrived (converts lock to occupancy) |
| POST | `/api/locks/{lock_id}/release` | Release a bed lock early |
| GET | `/api/locks` | List active locks (optional `?hospital_id=`) |
| POST | `/api/opd/book` | GREEN: queue estimate + digital token |
| GET | `/api/predict/beds/{hospital_id}` | 60-min ICU bed forecast |
| POST | `/api/vision/crowd-count` | Base64 frame → crowd count + ER wait estimate |
| POST | `/api/sms/simulate` | Parse/answer a `PRANA#...` packet |
| GET | `/api/abha/{abha_id}` | Mock ABHA medical summary (FHIR-shaped) |
| WS | `/ws/hospital/{hospital_id}` | Real-time events for ER dashboard |

### 7.3 `GET /api/health`

```json
{
  "status": "ok",
  "version": "1.0.0",
  "modules": {
    "triage": "rules",          // "llm" | "rules"
    "bed_predictor": "xgboost", // "xgboost" | "heuristic"
    "vision": "yolov8n"         // "yolov8n" | "hog" | "heuristic"
  },
  "time": "2026-10-27T10:15:30Z"
}
```

### 7.4 `POST /api/triage`

Request:

```json
{
  "text": "papa ko seene mein bahut dard hai aur paseena aa raha hai",
  "language_hint": "hi-IN",
  "age": 58,
  "vitals": { "spo2": 91, "heart_rate": 118, "systolic_bp": 95 },
  "abha_id": "91-1234-5678-9012"
}
```

`language_hint`, `age`, `vitals`, `abha_id` are optional. `text` is required (1–1000 chars).

Response:

```json
{
  "esi_level": 2,
  "mode": "RED",
  "category": "CARDIAC",
  "matched_symptoms": ["chest_pain", "sweating"],
  "required_infrastructure": ["icu_bed", "cath_lab", "ecg", "cardiologist"],
  "escalation_reasons": ["spo2<92", "age>=55"],
  "language_detected": "hinglish",
  "advice": "Do not drive yourself. Keep patient seated and calm. Call 108.",
  "method": "rules",
  "latency_ms": 12
}
```

`mode` is `"RED"` iff `esi_level <= 2`, else `"GREEN"`.

### 7.5 `POST /api/route`

Request:

```json
{
  "lat": 32.9910,
  "lon": 74.9320,
  "mode": "RED",
  "esi_level": 2,
  "required_infrastructure": ["icu_bed", "cath_lab", "cardiologist"],
  "max_results": 3
}
```

Response:

```json
{
  "mode": "RED",
  "recommendations": [
    {
      "rank": 1,
      "hospital_id": "H-KATRA-NSH",
      "name": "Narayana Superspeciality Hospital, Katra",
      "distance_km": 3.4,
      "travel_time_min": 9.1,
      "predicted_free_icu_60m": 2.7,
      "er_wait_min": 8,
      "equipment_readiness": 1.0,
      "survival_score": 87.4,
      "score_breakdown": { "travel": 0.89, "beds": 0.90, "equipment": 1.0, "er_wait": 0.87 },
      "route_polyline": [[32.991,74.932],[32.9930,74.944]],
      "warnings": []
    }
  ],
  "excluded": [
    { "hospital_id": "H-REASI-DH", "reason": "missing:cath_lab" }
  ],
  "method": { "bed_predictor": "xgboost" }
}
```

If **no** hospital satisfies hard filters, return the top results ranked by score with `warnings: ["HARD_FILTER_RELAXED: missing cath_lab"]` rather than an empty list. Only return `NO_CANDIDATE_HOSPITAL` (404) if the hospital table is empty.

### 7.6 `POST /api/sos/dispatch`

Request:

```json
{
  "hospital_id": "H-KATRA-NSH",
  "patient": { "name": "Demo Patient", "age": 58, "sex": "M", "abha_id": "91-1234-5678-9012" },
  "triage": { "esi_level": 2, "category": "CARDIAC", "matched_symptoms": ["chest_pain"], "required_infrastructure": ["icu_bed","cath_lab"] },
  "origin": { "lat": 32.9910, "lon": 74.9320 },
  "eta_min": 9
}
```

Response (201):

```json
{
  "lock_id": "LK-20261027-0001",
  "hospital_id": "H-KATRA-NSH",
  "status": "HELD",
  "created_at": "2026-10-27T10:15:30Z",
  "expires_at": "2026-10-27T10:30:30Z",
  "ttl_seconds": 900,
  "sos_delivered_to_dashboards": 1
}
```

Errors: `409 LOCK_CONFLICT` if the hospital's `free_icu_beds - active_locks <= 0` (response MUST include up to 2 alternative `hospital_id`s from the last routing call).

### 7.7 Lock endpoints

- `POST /api/locks/{lock_id}/confirm` → `status: "CONFIRMED"`, increments `occupied_icu`, decrements lock count, broadcasts `BED_LOCK_UPDATE`.
- `POST /api/locks/{lock_id}/release` → `status: "RELEASED"`, frees the held bed, broadcasts `BED_LOCK_UPDATE`.
- Expired lock (TTL elapsed) → `410`-style envelope with `LOCK_EXPIRED`; background task sets `status: "EXPIRED"`.

### 7.8 `POST /api/opd/book`

Request: `{ "lat": 32.99, "lon": 74.93, "esi_level": 4, "category": "FEVER", "patient_name": "Demo" }`

Response:

```json
{
  "mode": "GREEN",
  "facility": { "hospital_id": "P-KATRA-PHC", "name": "PHC Katra", "type": "PHC", "distance_km": 1.2 },
  "queue_length": 14,
  "predicted_wait_min": 35,
  "token": "OPD-PKATRAPHC-261027-015",
  "valid_until": "2026-10-27T17:00:00Z"
}
```

`predicted_wait_min = ceil(queue_length * avg_consult_min / max(1, active_doctors))`. Token numbering increments per facility per day.

### 7.9 `GET /api/predict/beds/{hospital_id}`

```json
{
  "hospital_id": "H-KATRA-NSH",
  "current_free_icu": 2,
  "predicted_free_icu_60m": 2.7,
  "confidence_interval": [1.4, 4.0],
  "method": "xgboost",
  "features_used": { "hour": 10, "dow": 1, "occupied": 18, "admissions_3h": 3, "discharges_3h": 4, "surge_flag": 1 }
}
```

### 7.10 `POST /api/vision/crowd-count`

Request:

```json
{ "hospital_id": "H-KATRA-NSH", "image_base64": "data:image/jpeg;base64,/9j/4AAQ..." }
```

The server MUST accept both raw base64 and `data:image/...;base64,` URIs, cap decoded size at 5 MB, and reject non-images with `VALIDATION_ERROR`.

Response:

```json
{
  "hospital_id": "H-KATRA-NSH",
  "person_count": 11,
  "estimated_er_wait_min": 22,
  "method": "yolov8n",
  "annotated_image_base64": "data:image/jpeg;base64,...",
  "applied_to_hospital": true
}
```

Side effect: updates `er_wait_min` and `er_crowd` for that hospital and broadcasts `CROWD_UPDATE`.

### 7.11 `POST /api/sms/simulate`

Request: `{ "packet": "PRANA#SOS#LAT:32.99#LON:74.94#SYM:CHEST_PAIN#AGE:58" }`

Packet grammar (case-insensitive, `#` delimited, keys `KEY:VALUE`):

```text
PRANA#SOS#LAT:<float>#LON:<float>#SYM:<SYMPTOM_KEY>[#AGE:<int>][#ABHA:<14 digits>]
```

- `LAT`, `LON`, `SYM` are required. `SYM` MUST be one of the keys in [Section 9.1](#91-symptom--esi--infrastructure-table).
- Success response `ack` (≤ 160 chars, GSM-friendly ASCII):
  `PRANA#ACK#HOSP:NARAYANA_KATRA#ETA:9#LOCK:15#REF:LK0001`
- Failure response `ack`: `PRANA#ERR#MISSING_LON` (or `BAD_SYM`, `BAD_FORMAT`, `BAD_COORD`).
- Internally runs triage → route → dispatch exactly like the web flow, and returns the full JSON as well:

```json
{ "ack": "PRANA#ACK#...", "triage": {...}, "dispatch": {...}, "bytes": 52 }
```

### 7.12 `GET /api/abha/{abha_id}`

Returns a **mock** ABHA summary shaped as a minimal FHIR R4 `Bundle` (Patient + Condition + AllergyIntolerance + MedicationStatement). Unknown IDs return a generated anonymous record (never 404) so the demo is robust. Example shape:

```json
{
  "resourceType": "Bundle",
  "type": "collection",
  "entry": [
    { "resource": { "resourceType": "Patient", "id": "91-1234-5678-9012", "name": [{"text": "Demo Patient"}], "gender": "male", "birthDate": "1968-04-12" } },
    { "resource": { "resourceType": "Condition", "code": { "text": "Hypertension" }, "clinicalStatus": { "text": "active" } } },
    { "resource": { "resourceType": "AllergyIntolerance", "code": { "text": "Penicillin" } } },
    { "resource": { "resourceType": "MedicationStatement", "medicationCodeableConcept": { "text": "Amlodipine 5 mg" }, "status": "active" } }
  ]
}
```

### 7.13 WebSocket `/ws/hospital/{hospital_id}`

- On connect, server sends `{"event":"CONNECTED","hospital_id":"...","state":{...}}`.
- Server pushes events; client messages are ignored except `{"type":"ping"}` → `{"event":"PONG"}`.
- The connection manager MUST handle disconnects without raising and MUST support multiple dashboards per hospital.

Event envelope:

```json
{ "event": "SOS_ALERT", "ts": "2026-10-27T10:15:30Z", "hospital_id": "H-KATRA-NSH", "data": { } }
```

| `event` | When | `data` |
|---------|------|--------|
| `SOS_ALERT` | After `/api/sos/dispatch` | `lock_id`, `eta_min`, `triage`, `patient` (name, age, sex), `abha_summary` (FHIR bundle), `origin`, `expires_at`, `severity_color: "RED"` |
| `BED_LOCK_UPDATE` | Lock confirmed / released / expired | `lock_id`, `status`, `free_icu_beds` |
| `BED_STATE` | Any bed count change | `total_icu`, `occupied_icu`, `held_icu`, `free_icu`, `predicted_free_60m` |
| `CROWD_UPDATE` | After vision call | `person_count`, `er_wait_min`, `method` |

---

## 8. Data Models (Pydantic v2 reference)

```python
from typing import Literal, Optional
from pydantic import BaseModel, Field

Mode = Literal["RED", "GREEN"]

class Vitals(BaseModel):
    spo2: Optional[int] = Field(None, ge=50, le=100)
    heart_rate: Optional[int] = Field(None, ge=20, le=250)
    systolic_bp: Optional[int] = Field(None, ge=40, le=260)
    temp_c: Optional[float] = Field(None, ge=30, le=45)

class TriageRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)
    language_hint: Optional[str] = None
    age: Optional[int] = Field(None, ge=0, le=120)
    vitals: Optional[Vitals] = None
    abha_id: Optional[str] = None

class TriageResult(BaseModel):
    esi_level: int = Field(..., ge=1, le=5)
    mode: Mode
    category: str
    matched_symptoms: list[str]
    required_infrastructure: list[str]
    escalation_reasons: list[str] = []
    language_detected: str
    advice: str
    method: Literal["llm", "rules"]
    latency_ms: int

class Hospital(BaseModel):
    hospital_id: str
    name: str
    type: Literal["TERTIARY", "DISTRICT", "PHC", "CLINIC"]
    lat: float
    lon: float
    elevation_m: int
    avg_road_gradient_pct: float     # typical gradient on approach roads
    total_icu: int
    occupied_icu: int
    held_icu: int = 0                # derived from active locks
    equipment: dict[str, bool]       # e.g. {"ventilator": True, "cath_lab": False, ...}
    specialists_on_duty: list[str]
    er_wait_min: int
    er_crowd: int = 0
    opd_queue: int = 0               # PHC/clinic only
    opd_doctors: int = 1
    avg_consult_min: int = 6

class BedLock(BaseModel):
    lock_id: str
    hospital_id: str
    status: Literal["HELD", "CONFIRMED", "RELEASED", "EXPIRED"]
    created_at: str
    expires_at: str
    patient_ref: str
```

State is **in-memory** (module-level dicts guarded by an `asyncio.Lock`). No external database (R-01, R-06).

---

## 9. Module Specifications

### 9.1 Symptom → ESI → Infrastructure Table

Single source of truth in `hospital_data.py` as `SYMPTOM_TABLE`. Keys are canonical symptom IDs (also used in SMS `SYM:`).

| Symptom key | Category | Base ESI | Required infrastructure | Typical keywords (EN / Hindi / Hinglish) |
|-------------|----------|---------:|--------------------------|-------------------------------------------|
| `CARDIAC_ARREST` | CARDIAC | 1 | `icu_bed`, `ventilator`, `defibrillator` | not breathing, unresponsive, no pulse / साँस नहीं, बेहोश / saans nahi, behosh |
| `CHEST_PAIN` | CARDIAC | 2 | `icu_bed`, `cath_lab`, `ecg`, `cardiologist` | chest pain, pressure, tightness / सीने में दर्द / seene mein dard, chhati dard |
| `STROKE` | NEURO | 2 | `icu_bed`, `ct_scan`, `neurologist` | face drooping, slurred speech, one-sided weakness / चेहरा टेढ़ा, लकवा / lakwa, zubaan ladkhada |
| `SEVERE_BLEEDING` | TRAUMA | 1 | `trauma_center`, `blood_bank`, `operation_theatre`, `icu_bed` | heavy bleeding, deep wound / बहुत खून / bahut khoon |
| `ROAD_ACCIDENT` | TRAUMA | 2 | `trauma_center`, `ct_scan`, `operation_theatre`, `icu_bed` | accident, fall from height, crash / दुर्घटना / accident, gaadi palat |
| `BREATHLESS` | RESPIRATORY | 2 | `icu_bed`, `ventilator`, `oxygen` | can't breathe, wheezing, altitude sickness / साँस फूलना / saans phoolna, saans lene mein takleef |
| `SEIZURE` | NEURO | 2 | `icu_bed`, `neurologist` | seizure, convulsion / दौरा, मिर्गी / daura |
| `PREGNANCY_EMERGENCY` | OBSTETRIC | 2 | `obstetrician`, `operation_theatre`, `blood_bank`, `nicu` | pregnant bleeding, labour pain / गर्भवती रक्तस्राव / delivery dard |
| `ABDOMINAL_PAIN` | GI | 3 | `lab`, `ultrasound` | severe stomach pain, vomiting / पेट दर्द / pet dard |
| `FEVER` | GENERAL | 4 | `opd` | fever, cold, cough / बुखार, खाँसी / bukhaar, khansi |
| `SPRAIN_MINOR_INJURY` | ORTHO | 4 | `opd`, `xray` | sprain, small cut / मोच / moch |
| `MILD_HEADACHE` | GENERAL | 5 | `opd` | headache, tired / सिरदर्द / sir dard |
| `REFILL_CHECKUP` | GENERAL | 5 | `opd` | refill, routine check / दवाई लेनी है / dawai refill |

> **Dogri:** Dogri is written in Devanagari and shares much vocabulary with Hindi. Web Speech API has no Dogri recognizer, so Dogri input is supported via **typed text** and the Hindi (`hi-IN`) recognizer. Keep the lexicon in an extendable dict and add `# TODO: verify with native Dogri speaker` for any Dogri-specific terms. Do not invent Dogri words.

### 9.2 Triage Engine (`main.py`)

**Tiered strategy (R-02):**

1. **Tier 1 (optional):** If `OLLAMA_URL` is set, call a local model with a strict JSON-only prompt (timeout 2.5 s). Validate output against `TriageResult`; on timeout, parse error, or invalid enum → go to Tier 2. Never trust the LLM to lower an ESI produced by Tier 2 red-flag rules (take `min(esi_llm, esi_rules)`).
2. **Tier 2 (always available): deterministic rule engine.**
   - Normalize text: lowercase, strip punctuation, transliterate common Hinglish spellings via the lexicon, keep Devanagari tokens as-is.
   - Match keyword stems against `SYMPTOM_TABLE`. Choose the match with the **lowest** ESI (most severe) as primary; union the infrastructure of all matches with ESI ≤ 2.
   - Apply **escalation modifiers** (lower ESI by 1, floor at 1, record reason):

     | Condition | Effect |
     |-----------|--------|
     | `spo2 < 92` | ESI ≤ 2 |
     | `spo2 < 85` or `systolic_bp < 80` | ESI = 1 |
     | `heart_rate > 130` or `< 45` | −1 level |
     | `age >= 65` or `age <= 1` | −1 level if base ESI ≤ 3 |
     | text contains "sweating" with chest pain | ESI = 2 |
     | no symptoms matched | ESI 4, category `GENERAL`, `["opd"]` + advice to seek PHC; if text contains any red-flag word (`bleeding`, `unconscious`, `blue lips`, …) → ESI 2 |
   - Latency target: **< 3 s end-to-end (rules path < 100 ms)**.
3. Always include `advice` (≤ 200 chars, pre-written per category) and `method`.

### 9.3 Routing & Mountain-Aware Survival Score (`main.py`)

**Step 1 — Candidate filtering.** Hospitals of type `TERTIARY`/`DISTRICT` for RED; `PHC`/`CLINIC`/`DISTRICT` for GREEN. A candidate passes **hard filters** if:
- every item in `required_infrastructure` is present (`equipment[x] is True` or specialty in `specialists_on_duty`), and
- RED only: `predicted_free_icu_60m - held_icu >= 1`.

If none pass, relax filters (see 7.5) and add `warnings`.

**Step 2 — Travel time (gradient-aware).**

```python
dist_km        = haversine(origin, hospital) * ROAD_FACTOR      # ROAD_FACTOR = 1.35 (winding hill roads)
base_speed     = 45.0                                            # km/h, ambulance on plains
eff_speed      = max(15.0, base_speed * (1 - 0.015 * avg_road_gradient_pct))
travel_min     = dist_km / eff_speed * 60
```

**Step 3 — Component scores (each normalized to 0–1).**

```python
T = max(0.0, 1 - travel_min / 90)                  # travel
B = min(1.0, max(0.0, predicted_free_icu_60m) / 3) # bed availability (3+ beds = full marks)
E = fraction_of_required_equipment_available       # equipment readiness
W = 1 - min(er_wait_min / 60, 1)                   # ER wait
```

**Step 4 — Weighted score.**

```python
survival_score = 100 * (0.35*T + 0.25*B + 0.25*E + 0.15*W)
```

Weights live in a `WEIGHTS` constant at the top of `main.py` and MUST be easy to tweak. Sort descending; tie-break by lower `travel_min`. Return `score_breakdown` with `T, B, E, W`.

**Step 5 — Route polyline.** Return a simple 2-point polyline `[origin, hospital]` (straight line) and let the frontend draw it. No routing API (R-01). *MAY* add an OSRM public-demo call from the frontend only, wrapped in try/catch with the straight-line fallback.

For GREEN mode: score = `100 * (0.5*T + 0.5*(1 - min(predicted_wait/120, 1)))` over PHC/clinics.

### 9.4 Bed Soft-Lock Manager (`main.py`)

- `held_icu` for a hospital = number of locks with status `HELD` and `expires_at > now`.
- `free_icu = total_icu - occupied_icu - held_icu`.
- TTL = **900 s** (constant `LOCK_TTL_SECONDS`).
- A background `asyncio` task (started in FastAPI `lifespan`) scans every **10 s**, marks expired locks `EXPIRED`, and broadcasts `BED_LOCK_UPDATE` + `BED_STATE`.
- All lock mutations MUST be serialized with an `asyncio.Lock` to prevent double-booking the last bed.
- Lock IDs: `LK-<YYYYMMDD>-<4-digit counter>`.

### 9.5 ML Bed Predictor (`ml_predictor.py`)

**Goal:** forecast free ICU beds 60 minutes ahead so routing doesn't rely on stale manual entries.

**Features:** `hour`, `dow`, `occupied`, `total_icu`, `admissions_3h`, `discharges_3h`, `surge_flag` (1 during yatra/festival peaks such as Navratri), `weather_severity` (0–2).

**Target:** `free_icu_60m` (float, clipped to `[0, total_icu]`).

**Public API:**

```python
def train_and_save(path="models/bed_model.joblib", seed=42) -> None: ...
def predict_free_beds(features: dict) -> dict:
    """Returns {"value": float, "ci": [lo, hi], "method": "xgboost"|"heuristic"}"""
```

**Behaviour:**

1. Generate ~5,000 synthetic rows with a fixed seed using realistic hourly admission/discharge profiles (discharges peak late morning, admissions peak evening/night, +25% on `surge_flag`).
2. Train `XGBRegressor(n_estimators=150, max_depth=4, learning_rate=0.08, random_state=42)`; also fit two quantile models (or use residual std) for the CI.
3. On import, try `joblib.load`; if missing, train once (< 10 s). If anything fails → heuristic.
4. **Heuristic fallback:** `free_now + 0.6*discharges_3h_rate*1h - 0.6*admissions_3h_rate*1h`, clipped; CI = `value ± 1.0`; `method: "heuristic"`.
5. Admissions/discharges counters for each hospital live in `hospital_data.py` and are nudged by a lightweight simulation tick (every 30 s, seeded) so the dashboard visibly changes.

### 9.6 Crowd Vision (`vision_crowd.py`)

```python
def estimate_crowd(image_bytes: bytes, hospital_id: str) -> dict:
    """Returns {"person_count": int, "method": str, "annotated_jpeg": bytes|None}"""
```

Fallback chain (each step wrapped in `try/except`, logs the reason):

1. **YOLOv8n** (`ultralytics`), class `0` (person), `conf=0.35`, `imgsz=640`, CPU, lazy-loaded once, skipped if `ENABLE_YOLO=false`.
2. **OpenCV HOG** (`cv2.HOGDescriptor_getDefaultPeopleDetector`).
3. **Deterministic heuristic:** seeded count based on hospital baseline (`er_crowd ± 3`), `method: "heuristic"`.

`estimated_er_wait_min = ceil(person_count * avg_triage_min / max(1, er_doctors_on_duty))` with `avg_triage_min = 7`, clamped to `[0, 240]`.

### 9.7 Hospital Seed Data (`hospital_data.py`)

Provide **at least 8 facilities** spanning the region: tertiary (Katra, Jammu, Samba/Vijaypur), district (Reasi, Udhampur), and PHC/clinics (Katra, Reasi, Udhampur). Include a deliberate mix so the demo shows interesting decisions:

- the **closest** hospital to Katra has `cath_lab: False` or `free ICU = 0`,
- a **farther** tertiary hospital has everything but a longer, steeper approach,
- one district hospital has a high `er_wait_min`.

> ⚠️ **Data disclaimer:** coordinates are approximate and capacity, equipment and staffing values are **synthetic demo data**. State this in a comment at the top of `hospital_data.py` and in the UI footer. Verify coordinates against OpenStreetMap before showing them as real.

Also include `ABHA_RECORDS` (3–5 mock patients with ABHA IDs formatted `XX-XXXX-XXXX-XXXX`) with conditions, allergies and medications. No real personal data.

---

## 10. Frontend Specification (`frontend/index.html`)

Single file, responsive (works at 360 px width), with three top-level views switchable by tabs:

### 10.1 Patient View
- Banner per R-09; language selector (English `en-IN`, Hindi `hi-IN`; Dogri = typed text).
- **Voice input** via `window.SpeechRecognition || window.webkitSpeechRecognition`; if unsupported, hide the mic and show a note. Text box always available.
- Optional fields: age, SpO₂, ABHA ID (prefilled demo ABHA button).
- "Triage" button → calls `/api/triage`; show ESI badge (colors: ESI 1–2 red, 3 amber, 4–5 green), category, matched symptoms and advice.
- Auto-chains to `/api/route`; renders **Leaflet map** with: user marker (use `navigator.geolocation`, fall back to Katra `32.9910, 74.9320`), hospital markers colored by suitability, polyline to rank #1, and a ranked list showing the **score breakdown bars** (T/B/E/W) and why other hospitals were excluded.
- **RED:** "Dispatch SOS & lock bed" button → `/api/sos/dispatch` → shows a 15:00 countdown from `expires_at`.
- **GREEN:** shows nearest PHC and a "Book token" button → `/api/opd/book` → renders the token as a card.

### 10.2 Hospital ER Command Dashboard
- Hospital picker → opens `WS /ws/hospital/{id}` (auto-reconnect with 2 s backoff, status dot).
- Live panels: bed gauge (total / occupied / held / free / predicted 60 min), incoming SOS cards (pulse animation, audio beep via Web Audio, ESI, ETA, ABHA summary expand), lock countdowns with **Confirm arrival / Release** buttons, crowd count + ER wait.
- Webcam & vision controls (see 10.3).

### 10.3 Webcam & Offline Modals
- **Webcam modal:** `getUserMedia({video:true})` → draw frame to `<canvas>` → `toDataURL("image/jpeg",0.7)` → `POST /api/vision/crowd-count`. Show returned annotated image. Provide **Upload image** and **Use sample image** fallbacks (R-03, 6.4).
- **SMS/USSD modal:** input prefilled with `PRANA#SOS#LAT:32.99#LON:74.94#SYM:CHEST_PAIN#AGE:58`; "Send" shows the `ack` string in a phone-style bubble plus the byte count.

### 10.4 Frontend Robustness Rules
- **R-18:** If Leaflet/tiles fail to load, show a simple SVG list/grid of hospitals instead of a blank map.
- All `fetch` calls MUST have a 10 s timeout (`AbortController`) and show a toast on failure.
- Never block the UI waiting on WebSocket connection.

---

## 11. Fallback Matrix (R-02 Compliance Table)

| Module | Primary | Fallback 1 | Fallback 2 | Reported in |
|--------|---------|-----------|-----------|-------------|
| Triage | Local LLM (Ollama) | Rule engine (always on) | n/a | `triage.method` |
| Bed prediction | XGBoost | Rate-based heuristic | n/a | `method` |
| Crowd vision | YOLOv8n | OpenCV HOG | Seeded heuristic | `method` |
| Voice input | Web Speech API | Typed text | n/a | UI note |
| Webcam | `getUserMedia` | Upload image | Sample image | UI |
| Map | Leaflet + OSM/CartoDB tiles | Static SVG hospital grid | n/a | UI |
| ABHA | Mock FHIR bundle | Generated anonymous record | n/a | response |

---

## 12. Interoperability Notes (DPI Alignment)

- **ABDM/ABHA:** IDs are 14-digit, displayed `XX-XXXX-XXXX-XXXX`. Prototype uses a mock store; production would use ABDM sandbox consent-based health-record fetch.
- **HL7 FHIR R4:** Patient summaries are FHIR-shaped Bundles (7.12). Keep resource names and `resourceType` values spec-correct.
- **Bhashini:** Out of scope for runtime (needs credentials); the lexicon-based multilingual layer is designed so Bhashini ASR/translation can be swapped in later behind the same `normalize_text()` function. Do not add Bhashini calls now (R-01).

---

## 13. Non-Functional Requirements

| Area | Target |
|------|--------|
| Triage latency | < 3 s (rules path < 100 ms) |
| Route computation | < 500 ms for ≤ 20 hospitals |
| Vision inference (CPU) | < 4 s per frame; fallback if exceeded |
| Cold start (`docker compose up`) | Backend healthy in < 60 s after image build |
| Concurrency | Safe for ≥ 20 simultaneous WS clients |
| Logging | Structured one-line logs: `module | event | key=value` |
| Privacy | No persistence of images; frames processed in memory and discarded. Mock data only. |

---

## 14. Safety, Ethics & Limitations

- Prototype for demonstration; **not clinically validated**. ESI mapping is a simplified educational approximation of the Emergency Severity Index.
- The UI MUST never instruct a user to delay emergency care; advice strings always include "call 112/108" for ESI 1–2.
- Do not log or store free-text symptoms or images beyond process memory.
- Bias note: keyword lexicon covers limited dialects; low-confidence/unknown input defaults to **safer escalation** (see 9.2).

---

## 15. Agent Build Order (Checklist)

Complete in order; run the verification command after each step.

1. [ ] **Scaffold** the tree in Section 5, `.gitignore`, `.dockerignore`.
2. [ ] `hospital_data.py`: models, 8+ hospitals, `SYMPTOM_TABLE`, ABHA mocks, state helpers. *Verify:* `python -c "import hospital_data"`.
3. [ ] `ml_predictor.py`: synthetic data, train/load, heuristic. *Verify:* `python -c "import ml_predictor as m; print(m.predict_free_beds({...}))"`.
4. [ ] `vision_crowd.py`: three-tier fallback. *Verify:* run on a generated blank image → returns a dict with `method`.
5. [ ] `main.py`: app, CORS, `/api/health`, hospitals, triage, route, locks + background sweeper, dispatch, OPD, predict, vision, SMS, ABHA, WebSocket manager. *Verify:* `uvicorn main:app` + `curl` the endpoints in Section 16.
6. [ ] `frontend/index.html`: patient view → dashboard → modals. *Verify:* open `http://localhost:3000`.
7. [ ] Dockerfiles + `docker-compose.yml`. *Verify:* `docker compose up --build` from a clean clone.
8. [ ] Run the demo script (Section 16) end to end; fix gaps.
9. [ ] Re-freeze `requirements.txt`; add run instructions at the top of this README under "Quick Start".

---

## 16. Acceptance Criteria & Demo Script

### 16.1 Quick Start

```bash
git clone <repo> && cd Prana-AI
docker compose up --build
# Frontend: http://localhost:3000    API docs: http://localhost:8000/docs
```

### 16.2 Smoke Tests (all MUST pass)

```bash
# 1. Health
curl -s localhost:8000/api/health

# 2. RED triage (Hinglish)
curl -s -X POST localhost:8000/api/triage -H 'Content-Type: application/json' \
  -d '{"text":"seene mein dard aur paseena","age":58}'
# expect: esi_level <= 2, mode "RED", required_infrastructure includes "cath_lab"

# 3. GREEN triage
curl -s -X POST localhost:8000/api/triage -H 'Content-Type: application/json' \
  -d '{"text":"mild fever and cough since 2 days"}'
# expect: esi_level in [4,5], mode "GREEN"

# 4. Route (RED) from Katra
curl -s -X POST localhost:8000/api/route -H 'Content-Type: application/json' \
  -d '{"lat":32.991,"lon":74.932,"mode":"RED","esi_level":2,"required_infrastructure":["icu_bed","cath_lab","cardiologist"]}'
# expect: rank 1 has cath_lab; "excluded" lists the nearer hospital that lacks it

# 5. SMS fallback
curl -s -X POST localhost:8000/api/sms/simulate -H 'Content-Type: application/json' \
  -d '{"packet":"PRANA#SOS#LAT:32.99#LON:74.94#SYM:CHEST_PAIN#AGE:58"}'
# expect: ack starts with "PRANA#ACK#" and length <= 160
```

### 16.3 Behavioural Criteria

- [ ] Dispatching an SOS makes an `SOS_ALERT` appear on that hospital's open dashboard **within 1 s**.
- [ ] A lock auto-expires after 15 min (test with `LOCK_TTL_SECONDS` overridden to 20 s via env) and `free_icu` increases.
- [ ] Two simultaneous dispatches for a hospital with one free bed → exactly one succeeds (`409` for the other).
- [ ] With `ENABLE_YOLO=false` and no internet, `/api/vision/crowd-count` still returns 200 with `method` in `{"hog","heuristic"}`.
- [ ] With the model file deleted, `/api/predict/beds/*` still returns 200.
- [ ] Frontend works with the backend reached via LAN IP from a second device (camera via upload fallback).
- [ ] No endpoint returns an unhandled 500 for malformed input (always the Section 7.1 envelope).

### 16.4 90-Second Live Demo Flow

1. Open Patient view → say/type *"papa ko seene mein dard hai"* → **RED**, ESI 2.
2. Map shows nearest hospital **excluded** (no cath lab); rank #1 is a farther but fully equipped hospital, with the score bars explaining why.
3. Press **Dispatch SOS** → 15:00 countdown starts; second laptop on the ER Dashboard receives the SOS card with ABHA summary and a beep.
4. Dashboard: open webcam modal → crowd count updates ER wait → rankings shift on the next route call.
5. Type *"mild fever"* → **GREEN**, PHC token issued.
6. Open SMS modal → send the `PRANA#SOS#...` packet → compact ACK shown.

### 16.5 Extended Demo: Regular Care & Clinic Desk (5 minutes)

1. Patient view → **Book an appointment** → pick facility, department, slot → fill
   demographics → book → appointment ID `A-xxxx` shown.
2. Patient view → **My records** → enter the same phone → visits + bill status appear.
3. Menu ☰ → **Switch to ER / Clinic staff** → sign in (`staff` / `prana123`) →
   **Clinic desk** tab → Load today's day sheet → the booking appears as `BOOKED`.
4. **Check in** the patient → status `CHECKED_IN` → **Complete visit** with diagnosis
   and prescriptions → bill auto-generated (consultation + pharmacy if Rx).
5. **Collect payment** (UPI/cash/card) → bill `PAID`; the patient's "My records" now
   shows the paid invoice.
6. **Reminders** button → SMS-ready reminder texts for tomorrow's appointments
   (simulated — no real gateway).
7. Persistence: restart the stack (`docker compose restart prana-backend`) — the day
   sheet, patient records and bills survive (SQLite volume `prana-data`), and staff
   sessions stay valid (`AUTH_SECRET` pinned).
8. Installable app: on the patient view use the browser's **Install / Add to Home
   Screen** → the app opens standalone; with the network off it still loads from the
   service-worker shell (`/api` is never served from cache).

---

## 17. Glossary

| Term | Meaning |
|------|---------|
| **ESI** | Emergency Severity Index, 5-level triage scale (1 = most urgent) |
| **Golden Hour** | First hour after trauma/cardiac event where intervention most affects survival |
| **ABHA** | Ayushman Bharat Health Account, India's health ID under ABDM |
| **FHIR** | HL7 Fast Healthcare Interoperability Resources |
| **PHC** | Primary Health Centre |
| **OPD** | Outpatient Department |
| **Soft-Lock** | Time-limited provisional bed reservation that auto-expires |
| **Survival Score** | 0–100 composite of travel time (gradient-aware), bed forecast, equipment readiness and ER wait |

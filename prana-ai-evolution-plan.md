# PranaAI — Evolution Plan: From Hackathon Prototype to Production Platform

> **Date:** 2026-11-08 · **Scope:** Full audit → dead code removal → differentiating features → UI/UX overhaul → deployment blueprint

---

## Part 1 — Current State Audit

### What's Built & Working ✅

| Module | Status | Tech |
|--------|--------|------|
| **Multilingual Triage Engine** | ✅ Working (rules + optional LLM) | Keyword NLP, Hinglish/Hindi/English, ESI 1–5 |
| **Hospital Routing + Survival Score** | ✅ Working | Haversine + gradient, 4-factor weighted score |
| **ICU Bed Prediction (60 min)** | ✅ Working | XGBoost on synthetic data, heuristic fallback |
| **Bed Soft-Lock System** | ✅ Working | 15 min TTL, asyncio lock, auto-expiry |
| **WebSocket ER Dashboard** | ✅ Working | SOS alerts, bed state, crowd updates |
| **Crowd Vision (ER)** | ✅ Working | YOLOv8n → HOG → heuristic chain |
| **SMS/USSD Offline Triage** | ✅ Working | PRANA#SOS# packet parser, GSM-safe ACK |
| **OPD Clinic Module** | ✅ Working | OpenEMR-modeled: registry → book → check-in → encounter → bill → pay |
| **PWA Installable App** | ✅ Working | SW caches shell, /api/* always live |
| **Mock ABHA/FHIR** | ✅ Working | Synthetic FHIR R4 bundles |
| **Staff Auth** | ✅ Working | HMAC-signed tokens, PBKDF2, 12h TTL |
| **SQLite Persistence** | ✅ Working | Clinic data survives restarts |
| **Docker Compose** | ✅ Working | Backend + Nginx frontend, offline-capable |

---

## Part 2 — What to REMOVE (Dead Weight / No Future Significance)

> [!CAUTION]
> These components add complexity, bloat the Docker image, or solve no real user problem. Remove them to tighten the codebase.

### 2.1 Remove: SMS/USSD Simulator Modal

**Why it's dead weight:**
- The SMS simulator (`POST /api/sms/simulate`) is a UI gimmick — it simulates sending an SMS to yourself. No real SMS gateway (Twilio etc.) is connected (R-01 bans paid APIs).
- In production, USSD/SMS triage would be a telco-side integration, not a browser modal.
- The `PRANA#SOS#` packet format is custom and non-standard — no real 2G device will ever send it through a browser.
- **Bytes saved:** ~150 lines frontend JS + 60 lines backend + modal HTML.

**What to replace it with:** WhatsApp Bot API integration specification (see Part 3).

### 2.2 Remove: Synthetic Sample Image Generator for Vision

**Why it's dead weight:**
- The canvas-drawn "waiting room" with colored rectangles is a demo toy. YOLO returns 0 detections on it anyway (confirmed in progress notes). It teaches users nothing.
- The "Use sample image" button gives a false sense that vision works when it doesn't on synthetic input.

**What to replace it with:** 3-5 pre-bundled real crowd photos (royalty-free) with known person counts for calibration testing.

### 2.3 Remove: Inline `design-tokens.json`

**Why it's dead weight:**
- The design tokens file in `frontend/` duplicates what's inline in `index.html` CSS. It's never consumed by any tool or build system (there is no build step, R-10).
- Causes confusion: which is the source of truth?

**Action:** Delete `frontend/design-tokens.json`. CSS variables in `index.html` are the single source.

### 2.4 Remove: `plugins/ui-ux-pro-max/` Entire Directory

**Why it's dead weight:**
- This is a 3rd-party IDE plugin for design systems (Zcode plugin), not part of the PranaAI application.
- Contains ~200+ files of brand guidelines, logo scripts, slide generators, font files — completely unrelated to the healthcare platform.
- Inflates the repo with irrelevant assets.

**Action:** Remove entire `plugins/` directory from the project tree.

### 2.5 Trim: YOLOv8n + PyTorch from Default Build

**Why to trim:**
- PyTorch CPU adds **~2 GB** to the Docker image for a feature (crowd vision) that's tertiary to the core product.
- HOG fallback works well enough for person counting in ER rooms.

**Action:** Make YOLO an optional build arg (`ARG ENABLE_YOLO_BUILD=false`). Default image ships with HOG only (~400MB lighter). Power users can build with `--build-arg ENABLE_YOLO_BUILD=true`.

---

## Part 3 — DIFFERENTIATING Features (What No Competitor Has)

> [!IMPORTANT]
> Competitive analysis of Practo, 1mg, mfine, Eka Care, Bajaj Health, and government ABHA apps reveals that **NONE of them combine emergency triage + predictive bed routing + real-time hospital capacity + OPD clinic management** in a single open-source platform. PranaAI's unique position is the **emergency-to-OPD continuum** — but it needs these features to become truly unbeatable.

### Feature Matrix: PranaAI vs Competitors

```mermaid
graph LR
    subgraph "What Competitors Have"
        A["Doctor Discovery<br/>(Practo)"]
        B["E-Pharmacy<br/>(1mg)"]
        C["Teleconsult<br/>(mfine)"]
        D["Health Records/PHR<br/>(Eka Care)"]
        E["ABHA Locker<br/>(Govt)"]
    end
    subgraph "What ONLY PranaAI Has"
        F["AI Emergency Triage"]
        G["Predictive Bed Routing"]
        H["Mountain-Aware Scoring"]
        I["Real-time Bed Locking"]
        J["ER WebSocket Dashboard"]
    end
    subgraph "NEW: What Nobody Has"
        K["Ambulance Live Tracking"]
        L["AI Symptom Chatbot"]
        M["Family Emergency Circle"]
        N["Hospital Analytics"]
        O["Multi-Hospital Network"]
        P["Wearable/IoT Vitals"]
    end

    style F fill:#1F6B4A,color:#fff
    style G fill:#1F6B4A,color:#fff
    style H fill:#1F6B4A,color:#fff
    style I fill:#1F6B4A,color:#fff
    style J fill:#1F6B4A,color:#fff
    style K fill:#8E2430,color:#fff
    style L fill:#8E2430,color:#fff
    style M fill:#8E2430,color:#fff
    style N fill:#8E2430,color:#fff
    style O fill:#8E2430,color:#fff
    style P fill:#8E2430,color:#fff
```

---

### 3.1 🚑 Ambulance Live GPS Tracking + ETA Engine

**No competitor does this.** 108 ambulance services have GPS but no patient-facing real-time tracking.

**Implementation:**

```
Backend:
├── ambulance.py (NEW)
│   ├── AmbulanceUnit model (id, lat, lon, type: BLS/ALS, status, hospital_id)
│   ├── GPS update endpoint: POST /api/ambulance/{id}/location
│   ├── WebSocket channel: /ws/ambulance/{id}/track
│   ├── ETA recalculation on every GPS ping (OSRM/Valhalla local)
│   └── Geofencing: auto-notify hospital when ambulance <2km away

Frontend:
├── Live polyline animation on Leaflet map
├── Patient view: "Your ambulance is X min away" with live dot
├── Hospital view: incoming ambulance list with countdown ETAs
```

**Technical differentiation:**
- **OSRM self-hosted** (open-source routing engine) — actual road-following routes instead of straight-line haversine. J&K road data from OpenStreetMap. Falls back to current haversine if OSRM is down.
- **Geofence triggers** at 5km, 2km, 500m → progressive hospital ER alerts.

### 3.2 🤖 Gemini-Powered Conversational Triage (AI Chatbot)

**Currently:** Single text box → keyword matching. Users must describe everything in one shot.

**What to build:** Multi-turn guided conversation that asks follow-up questions.

```
Flow:
User: "My father has chest pain"
PranaAI: "How long has the chest pain lasted? Is he sweating?"
User: "Since 20 minutes, yes sweating"
PranaAI: "Is he conscious and able to speak? Any history of heart disease?"
User: "Yes conscious. He had a stent 2 years ago"
PranaAI: → ESI 2 CARDIAC, recommending NSH Katra with cath lab
```

**Implementation:**
- **Gemini API** (free tier) with structured function calling for triage
- Conversation state stored in sessionStorage (no backend session needed)
- Falls back to current rule-based triage if Gemini is unreachable (R-02)
- Supports Hindi/English/Hinglish via Gemini's multilingual capability
- **Guardrails:** Gemini output validated against rule engine — never trusts AI to downgrade severity

### 3.3 👨‍👩‍👧 Family Emergency Circle + One-Tap SOS

**No Indian health app has this.** Inspired by Life360 for emergencies.

**Features:**
- Register a "circle" of 3-5 family members (phone numbers)
- One-tap SOS button sends:
  - Live GPS location to all circle members (WebSocket)
  - Auto-triggers triage if health profile has known conditions
  - Shares hospital routing result with family
- **Wearable trigger:** Fall detection from smartwatch → auto-SOS (future phase)

**Backend:**
```python
# New models
class EmergencyCircle(BaseModel):
    circle_id: str
    owner_phone: str
    members: list[CircleMember]  # phone, name, relation
    health_profile: HealthProfile  # conditions, allergies, medications, blood_group

class SOSEvent(BaseModel):
    event_id: str
    circle_id: str
    triggered_by: str
    location: Location
    triage_result: dict | None
    hospital_recommendation: dict | None
    status: str  # ACTIVE | RESOLVED
```

### 3.4 📊 Hospital Analytics Dashboard (for Hospital Admins)

**Practo has basic analytics. PranaAI can go deeper with real-time operational intelligence.**

**Features:**
- **Bed utilization heatmap** (hourly, daily, weekly trends)
- **Average ER wait time trends** over time
- **Peak load prediction** (ML-based, uses historical admission data)
- **Diversion alerts** — auto-recommend patient diversion to partner hospitals when load > 90%
- **Staff shift optimizer** — predict needed ER staff per shift based on historical patterns
- **Exportable reports** (CSV/PDF) for hospital administrators

### 3.5 🔗 Multi-Hospital Network Protocol

**Currently:** Hospitals are isolated data silos. No hospital-to-hospital communication.

**What to build:**
- **Transfer protocol:** When Hospital A is full, it can digitally refer+transfer a patient to Hospital B with full context (triage, vitals, ABHA records)
- **Network-wide bed pool:** A single API endpoint showing aggregate free beds across the entire J&K network
- **Mutual aid agreements:** Hospital A can "reserve" a bed at Hospital B for incoming transfer
- **Audit trail:** Every transfer logged with timestamps (NABH compliance)

### 3.6 📱 Wearable & IoT Vitals Integration

**Eka Care tracks manual vitals. PranaAI can do real-time automated vitals.**

**Phase 1 (Web Bluetooth API):**
- Pulse oximeter (SpO2 + heart rate) — direct BLE connection from browser
- Auto-fill triage vitals from connected device
- Continuous monitoring mode for ER patients

**Phase 2 (Future):**
- Smartwatch integration (WearOS / Apple Health via backend API)
- Automated SOS trigger on abnormal readings (SpO2 < 88, HR > 150)

### 3.7 🌐 WhatsApp Triage Bot (Replacing SMS Simulator)

**Replacing the removed SMS simulator with something that actually works for 2G/rural users.**

**Why WhatsApp:**
- 500M+ users in India
- Works on 2G/3G with low bandwidth
- Free Business API tier (up to 1000 conversations/month)
- Supports Hindi, English, regional languages natively

**Implementation:**
```
WhatsApp Business API (Cloud API - free tier)
├── Webhook: POST /api/whatsapp/webhook
├── Receive: text message with symptoms
├── Process: run_triage() → score_hospitals()
├── Reply: structured message with hospital recommendation
├── Interactive buttons: "Lock Bed Now" / "Call 108" / "Share Location"
└── Template messages: appointment reminders, follow-up alerts
```

### 3.8 🏥 Telemedicine / Video Consultation Module

**What mfine and Practo have but PranaAI doesn't:**

**Implementation using WebRTC (zero paid APIs):**
- Patient requests video consult from OPD booking
- Doctor joins from Clinic Desk dashboard
- **In-consult tools:** screen share (show X-ray), live vitals display, prescription pad
- **Auto-generates encounter** after call ends (duration logged)
- **Recording consent** with local storage (no cloud dependency)

---

## Part 4 — UI/UX Complete Overhaul

> [!WARNING]
> The current UI, while functional, has these critical problems:
> 1. **Too dense** — everything crammed into one scrollable page
> 2. **No visual hierarchy** — emergency and routine look the same
> 3. **Desktop-first** — mobile experience is an afterthought (yet patients use phones)
> 4. **No animations/transitions** — feels static and unresponsive
> 5. **Single-file constraint** limits component organization

### 4.1 Architecture Change: Move to React + Vite

> [!IMPORTANT]
> **Drop R-10 (single-file frontend).** This rule was for a hackathon. A production app needs components, routing, and state management.

```
frontend/
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── router.tsx
│   │
│   ├── pages/
│   │   ├── PatientHome.tsx          # Landing with quick actions
│   │   ├── EmergencyTriage.tsx      # Guided triage wizard
│   │   ├── HospitalResults.tsx      # Map + ranked hospitals
│   │   ├── AmbulanceTrack.tsx       # Live ambulance tracking
│   │   ├── BookAppointment.tsx      # OPD booking flow
│   │   ├── MyRecords.tsx            # Visit history + bills
│   │   ├── FamilyCircle.tsx         # Emergency contacts mgmt
│   │   ├── VideoConsult.tsx         # WebRTC telemedicine
│   │   │
│   │   ├── staff/
│   │   │   ├── Login.tsx
│   │   │   ├── ERDashboard.tsx      # Real-time ER board
│   │   │   ├── ClinicDesk.tsx       # Day sheet + encounters
│   │   │   ├── Analytics.tsx        # Hospital analytics
│   │   │   └── PatientRegistry.tsx
│   │   │
│   │   └── admin/
│   │       ├── NetworkOverview.tsx   # Multi-hospital view
│   │       └── Settings.tsx
│   │
│   ├── components/
│   │   ├── ui/                      # Design system primitives
│   │   │   ├── Button.tsx
│   │   │   ├── Card.tsx
│   │   │   ├── Badge.tsx
│   │   │   ├── Modal.tsx
│   │   │   ├── Toast.tsx
│   │   │   ├── Gauge.tsx           # Animated bed gauge
│   │   │   └── ProgressBar.tsx
│   │   │
│   │   ├── triage/
│   │   │   ├── SymptomInput.tsx     # Voice + text + chips
│   │   │   ├── ChatInterface.tsx    # AI conversational triage
│   │   │   ├── VitalsForm.tsx
│   │   │   ├── SeverityMeter.tsx    # Animated ESI gauge
│   │   │   └── TriageResult.tsx
│   │   │
│   │   ├── map/
│   │   │   ├── HospitalMap.tsx      # Leaflet with animated routes
│   │   │   ├── AmbulanceMarker.tsx  # Animated moving dot
│   │   │   └── HospitalMarker.tsx   # Color-coded by capacity
│   │   │
│   │   ├── dashboard/
│   │   │   ├── BedGauge.tsx         # Animated circular gauge
│   │   │   ├── SOSCard.tsx          # Pulsing SOS alert
│   │   │   ├── LockCard.tsx         # Countdown timer
│   │   │   └── CrowdVision.tsx
│   │   │
│   │   └── shared/
│   │       ├── Header.tsx
│   │       ├── BottomNav.tsx        # Mobile navigation
│   │       ├── EmergencyBanner.tsx   # R-09 safety advisory
│   │       └── OnboardingWizard.tsx
│   │
│   ├── hooks/
│   │   ├── useWebSocket.ts
│   │   ├── useGeolocation.ts
│   │   ├── useSpeechRecognition.ts
│   │   ├── useBluetooth.ts         # Wearable vitals
│   │   └── useAmbulanceTracker.ts
│   │
│   ├── stores/                      # Zustand state management
│   │   ├── triageStore.ts
│   │   ├── authStore.ts
│   │   ├── hospitalStore.ts
│   │   └── circleStore.ts
│   │
│   └── styles/
│       ├── tokens.css               # Design tokens
│       ├── animations.css           # Micro-interactions
│       └── tailwind.config.ts
│
├── public/
│   ├── manifest.webmanifest
│   ├── sw.js
│   └── icons/
│
├── index.html
├── package.json
├── vite.config.ts
└── Dockerfile                       # Multi-stage: node build → nginx serve
```

### 4.2 Design System: "Prana Design Language"

**Design Philosophy:** *Calm urgency* — the interface should feel reassuring in an emergency, not add to the panic.

```css
/* Core Tokens */
:root {
  /* Surfaces */
  --bg-primary: #FAFBFC;
  --bg-secondary: #F0F4F8;
  --surface: #FFFFFF;
  --surface-elevated: #FFFFFF;

  /* Brand */
  --prana-green: #059669;      /* Trust, healing */
  --prana-green-dark: #047857;
  --prana-teal: #0D9488;       /* Clinical precision */

  /* Semantic */
  --critical: #DC2626;         /* ESI 1-2 */
  --urgent: #D97706;           /* ESI 3 */
  --stable: #059669;           /* ESI 4-5 */
  --info: #2563EB;

  /* Typography */
  --font-display: 'Plus Jakarta Sans', system-ui;
  --font-body: 'Inter', system-ui;
  --font-mono: 'JetBrains Mono', monospace;

  /* Spacing scale */
  --space-xs: 4px;
  --space-sm: 8px;
  --space-md: 16px;
  --space-lg: 24px;
  --space-xl: 32px;
  --space-2xl: 48px;

  /* Elevation */
  --shadow-sm: 0 1px 2px rgba(0,0,0,0.05);
  --shadow-md: 0 4px 6px -1px rgba(0,0,0,0.1);
  --shadow-lg: 0 10px 15px -3px rgba(0,0,0,0.1);
  --shadow-glow-red: 0 0 20px rgba(220,38,38,0.15);
  --shadow-glow-green: 0 0 20px rgba(5,150,105,0.15);

  /* Borders */
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-full: 9999px;
}
```

### 4.3 Key UI/UX Improvements

#### A. Mobile-First Bottom Navigation
```
┌──────────────────────────────────┐
│                                  │
│        [Page Content]            │
│                                  │
├──────────────────────────────────┤
│  🏠    🚨    📅    📋    👤     │
│ Home  SOS  Book  Records Profile │
└──────────────────────────────────┘
```

#### B. Emergency Triage: Guided Wizard (Not a Form)
```
Step 1: "What's happening?" → voice or tap symptom cards (large, visual)
Step 2: "How severe?" → AI asks follow-up questions
Step 3: "Patient details" → age, vitals (from wearable or manual)
Step 4: "Results" → animated severity gauge + hospital map
Step 5: "Action" → Lock bed / Book OPD / Call 108
```

#### C. Hospital Cards: Visual & Informative
```
┌─────────────────────────────────────┐
│ ⓵ Narayana Superspeciality, Katra   │
│ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ │
│ Score: ██████████░░ 87.4/100         │
│                                     │
│ 🚗 9 min  🛏 3 ICU free  ⏱ 8 min ER│
│                                     │
│ ▓▓▓▓▓░░ Travel    ▓▓▓▓▓▓░ Beds     │
│ ▓▓▓▓▓▓▓ Equipment ▓▓▓▓▓░░ ER Wait  │
│                                     │
│ [🚨 Lock Bed & Dispatch SOS]        │
└─────────────────────────────────────┘
```

#### D. Dark Mode (Proper, Not Bolted On)
- Current dark mode is a CSS `prefers-color-scheme` afterthought
- Build proper dark mode with context-aware colors (ER dashboard auto-dark for night shifts)

#### E. Micro-Animations (Framer Motion)
- Severity gauge fills with color animation (green → amber → red)
- Hospital cards slide in with stagger
- SOS pulse animation on the dashboard
- Bed count counter animates on WebSocket updates
- Map route draws progressively (polyline animation)
- Toast notifications slide + fade

---

## Part 5 — Implementation Roadmap

```mermaid
flowchart LR
    subgraph "Phase 1: Clean & Foundation<br/>(Week 1-2)"
        R1["Remove dead code<br/>(SMS sim, design-tokens,<br/>plugins dir)"]
        R2["React + Vite<br/>frontend scaffold"]
        R3["Design system<br/>implementation"]
        R4["Migrate all existing<br/>features to React"]
    end

    subgraph "Phase 2: Core Differentiators<br/>(Week 3-5)"
        D1["Gemini AI<br/>Conversational Triage"]
        D2["Family Emergency<br/>Circle + One-Tap SOS"]
        D3["OSRM Self-Hosted<br/>+ Actual Road Routing"]
        D4["Ambulance<br/>GPS Tracking"]
    end

    subgraph "Phase 3: Platform Features<br/>(Week 6-8)"
        P1["Hospital Analytics<br/>Dashboard"]
        P2["Multi-Hospital<br/>Transfer Protocol"]
        P3["WhatsApp<br/>Triage Bot"]
        P4["Wearable Vitals<br/>(Web Bluetooth)"]
    end

    subgraph "Phase 4: Production<br/>(Week 9-10)"
        X1["Telemedicine<br/>(WebRTC)"]
        X2["CI/CD Pipeline<br/>(GitHub Actions)"]
        X3["Cloud Deploy<br/>(GCP/Railway)"]
        X4["Load Testing<br/>+ Security Audit"]
    end

    R1 --> R2 --> R3 --> R4
    R4 --> D1 --> D2 --> D3 --> D4
    D4 --> P1 --> P2 --> P3 --> P4
    P4 --> X1 --> X2 --> X3 --> X4
```

### Phase 1: Clean & Foundation (Week 1–2)

| Task | Priority | Est. Time |
|------|----------|-----------|
| Remove SMS simulator (backend + frontend) | 🔴 HIGH | 2h |
| Remove `plugins/` directory | 🔴 HIGH | 5 min |
| Remove `design-tokens.json` | 🟡 MED | 5 min |
| Make YOLO build optional (trim Docker image) | 🟡 MED | 1h |
| Initialize React + Vite + Tailwind project | 🔴 HIGH | 3h |
| Implement design system (tokens, components) | 🔴 HIGH | 8h |
| Build mobile-first layout + bottom nav | 🔴 HIGH | 4h |
| Migrate Patient Home page | 🔴 HIGH | 4h |
| Migrate Emergency Triage (wizard format) | 🔴 HIGH | 6h |
| Migrate Hospital Results + Map | 🔴 HIGH | 6h |
| Migrate OPD Booking flow | 🟡 MED | 4h |
| Migrate ER Dashboard | 🟡 MED | 6h |
| Migrate Clinic Desk | 🟡 MED | 4h |
| Migrate Records/Bills view | 🟡 MED | 3h |
| Dark mode implementation | 🟡 MED | 3h |
| Update Docker compose for Vite build | 🔴 HIGH | 2h |

### Phase 2: Core Differentiators (Week 3–5)

| Task | Priority | Est. Time |
|------|----------|-----------|
| Gemini API integration for conversational triage | 🔴 HIGH | 8h |
| Multi-turn chat UI component | 🔴 HIGH | 6h |
| Guardrails: AI output validation vs rule engine | 🔴 HIGH | 4h |
| Family Emergency Circle: backend models + API | 🔴 HIGH | 6h |
| Family Circle: frontend (manage contacts, SOS button) | 🔴 HIGH | 6h |
| One-tap SOS: location share + auto-triage | 🔴 HIGH | 4h |
| OSRM Docker container setup (J&K road data) | 🟡 MED | 4h |
| Road-following route calculation | 🟡 MED | 4h |
| Ambulance tracking: backend (GPS updates, WS channel) | 🟡 MED | 6h |
| Ambulance tracking: frontend (live map animation) | 🟡 MED | 6h |
| Geofence notifications (5km, 2km, arrival) | 🟡 MED | 3h |

### Phase 3: Platform Features (Week 6–8)

| Task | Priority | Est. Time |
|------|----------|-----------|
| Analytics: bed utilization heatmap | 🟡 MED | 6h |
| Analytics: ER wait time trends | 🟡 MED | 4h |
| Analytics: peak load prediction | 🟡 MED | 6h |
| Analytics: exportable reports | 🟢 LOW | 4h |
| Multi-hospital transfer protocol: backend | 🟡 MED | 8h |
| Multi-hospital transfer protocol: frontend | 🟡 MED | 6h |
| WhatsApp Business API integration | 🟡 MED | 8h |
| Wearable vitals: Web Bluetooth API | 🟢 LOW | 6h |
| Wearable auto-fill in triage form | 🟢 LOW | 3h |

### Phase 4: Production (Week 9–10)

| Task | Priority | Est. Time |
|------|----------|-----------|
| WebRTC video consultation module | 🟡 MED | 10h |
| In-consult prescription pad | 🟡 MED | 4h |
| CI/CD: GitHub Actions (lint, test, build, deploy) | 🔴 HIGH | 4h |
| Production Dockerfile (multi-stage, optimized) | 🔴 HIGH | 3h |
| Cloud deployment (Railway/GCP Cloud Run) | 🔴 HIGH | 4h |
| HTTPS + custom domain setup | 🔴 HIGH | 2h |
| Load testing (Locust/k6) | 🟡 MED | 4h |
| Security audit (OWASP checklist) | 🔴 HIGH | 6h |
| Monitoring (health checks, alerts) | 🟡 MED | 3h |

---

## Part 6 — Technical Architecture (Post-Evolution)

```mermaid
flowchart TD
    subgraph "Client Layer"
        PWA["React PWA<br/>(Vite + Tailwind)"]
        WA["WhatsApp Bot"]
        WEAR["Wearable<br/>(Web Bluetooth)"]
    end

    subgraph "API Gateway"
        NGINX["Nginx<br/>(TLS + Rate Limit)"]
    end

    subgraph "Backend Services"
        FAST["FastAPI<br/>(Main API)"]
        WS["WebSocket<br/>Manager"]
        GEMINI["Gemini Triage<br/>Service"]
        OSRM["OSRM Router<br/>(Self-hosted)"]
        WEBRTC["WebRTC<br/>Signaling"]
    end

    subgraph "Data Layer"
        SQLITE["SQLite/PostgreSQL"]
        REDIS["Redis<br/>(Pub/Sub + Cache)"]
    end

    subgraph "ML Layer"
        XGB["XGBoost<br/>Bed Predictor"]
        HOG["OpenCV HOG<br/>Crowd Vision"]
        PEAK["Peak Load<br/>Predictor"]
    end

    PWA --> NGINX --> FAST
    WA --> FAST
    WEAR --> PWA
    FAST --> WS
    FAST --> GEMINI
    FAST --> OSRM
    FAST --> WEBRTC
    FAST --> SQLITE
    FAST --> REDIS
    FAST --> XGB
    FAST --> HOG
    FAST --> PEAK
    WS --> REDIS
```

---

## Part 7 — What Makes This UNBEATABLE

| Capability | Practo | 1mg | mfine | Eka Care | ABHA | **PranaAI** |
|-----------|--------|-----|-------|----------|------|-------------|
| AI Emergency Triage | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Conversational AI Triage | ❌ | ❌ | Partial | ❌ | ❌ | ✅ |
| Predictive Bed Availability | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Real-time Bed Locking | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Mountain-Aware Routing | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Ambulance GPS Tracking | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Family Emergency Circle | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Hospital Analytics | ❌ | ❌ | ❌ | Basic | ❌ | ✅ |
| Multi-Hospital Network | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Doctor Discovery | ✅ | ❌ | ✅ | ✅ | ❌ | Phase 2 |
| E-Pharmacy | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| OPD Booking + Billing | ✅ | ❌ | ❌ | ✅ | ❌ | ✅ |
| Video Consultation | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ |
| ABHA/FHIR Integration | Partial | Partial | Partial | ✅ | ✅ | ✅ |
| Wearable Vitals | ❌ | ❌ | ❌ | Manual | ❌ | ✅ |
| WhatsApp Bot | ❌ | ✅ | ❌ | ❌ | ❌ | ✅ |
| Offline/Rural Support | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Open Source | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |

---

## Summary: Next Immediate Step

> [!TIP]
> **Start with Phase 1, Task 1.** The cleanup + React migration is the foundation everything else builds on. Once the UI framework is in place, the Gemini conversational triage (Phase 2) is the single highest-impact differentiator — it transforms PranaAI from a form-filling tool into an intelligent healthcare assistant that no competitor can match.

**Priority order for maximum differentiation:**
1. 🧹 Clean dead code (2 hours)
2. ⚛️ React + Design System migration (2 days)
3. 🤖 Gemini Conversational Triage (2 days)
4. 👨‍👩‍👧 Family Emergency Circle (2 days)
5. 🚑 Ambulance Tracking (3 days)
6. 📊 Hospital Analytics (2 days)

**This turns PranaAI from a hackathon prototype into India's first open-source emergency-to-OPD healthcare orchestration platform.** Nothing else in the market does this.

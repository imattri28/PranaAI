# Prana AI — System Architecture

Status: v1.0 (2026-11-29). Describes the target architecture **and** how it coexists with the legacy v0 code.

## 1. Principles

1. **Modular monolith.** One FastAPI process, one PostgreSQL database, one worker. Modules talk through service
   functions, never through each other's tables. Any module can be extracted later.
2. **Hospital is the source of truth** for its operational data and the final admission decision.
3. **Canonical resource model** decouples Prana AI from vendor HMIS schemas.
4. **Operational data ≠ patient data.** Resource availability APIs never carry patient health information.
5. **Event-driven ingestion** — idempotent, audited, replayable (transactional outbox).
6. **Graceful degradation** — stale or missing data is *shown* as stale or missing, never silently as live.
7. **Security by default** — deny unless a permission grants; tenant scope checked on every hospital-owned row.

## 2. Context

```mermaid
flowchart LR
  P[Patient / caregiver<br/>mobile web] --> WEB
  HA[Hospital admin & staff] --> WEB
  AU[District / state authority] --> WEB
  OPS[Platform admin] --> WEB
  HMIS[Hospital HMIS / connector agent] -->|scoped API key| GW
  WEB[Prana web app<br/>React + Vite + TS] -->|HTTPS /api, /api/v1, SSE| NGINX[Nginx reverse proxy]
  NGINX --> API
  GW[Integration gateway<br/>/api/v1/integrations] --- API
  subgraph Backend [FastAPI process]
    API[REST /api/v1 + legacy /api]
  end
  API --> PG[(PostgreSQL 16 + PostGIS)]
  API --> RD[(Redis<br/>pub/sub, rate limits)]
  W[prana-worker<br/>outbox, freshness, expiry, snapshots] --> PG
  W --> RD
  W --> NP[SMS / email providers]
```

## 3. Coexistence with v0 (legacy)

| Surface | Code | Storage | Plan |
|---|---|---|---|
| `/api/*` (triage, ER locks, clinic, ambulance, circle, legacy patient auth) | `backend/*.py` (flat modules) | in-memory + optional SQLite | Kept working, covered by `tests/test_*.py`; migrated module by module |
| `/api/v1/*` (platform) | `backend/prana/**` | PostgreSQL/PostGIS | All new work |

`backend/main.py` mounts the v1 router (`prana.api.v1.router`) and the v1 error handlers. The new package is
named `prana` rather than `app` because `uvicorn main:app` already binds the name `app` to the FastAPI instance;
a package of the same name would make imports ambiguous.

## 4. Backend module boundaries (`backend/prana/`)

Each module = `models.py` (SQLAlchemy), `schemas.py` (Pydantic I/O), `service.py` (business rules, the only
public API to other modules), `router.py` (HTTP). Routers never import another module's models.

| Module | Owns | Depends on |
|---|---|---|
| `core` | settings, DB session, errors, JSON logging, security primitives (hashing, JWT, field encryption), rate limiting, request context, RBAC engine, event bus | — |
| `audit` | append-only hash-chained `audit_logs` | core |
| `geo` | states, districts (J&K's 20 districts seeded), geo helpers | core |
| `identity` | users, role assignments, refresh tokens, OTP challenges, MFA (TOTP); `/auth/*`, `/me`, user admin | core, audit |
| `hospitals` | registry, verification workflow, departments, specialty & service catalogues, hospital services | identity, geo, audit |
| `resources` | resource types, inventory, resource events, freshness policies; the **availability engine** | hospitals, audit, core.events |
| `doctors` | doctors, assignments, duty shifts & confirmation (scheduling) | hospitals, audit |
| `integrations` | API clients (scoped keys), ingestion endpoint, CSV import batches, sync health | resources, doctors, hospitals |
| `patients` | patient profile, consent records | identity |
| `matching` | red-flag rules, need → capability mapping, PostGIS candidate search, scoring | hospitals, resources, doctors |
| `referrals` | referral requests, status machine, history, expiry | patients, hospitals, notifications |
| `notifications` | in-app notifications, SMS/email provider abstraction | core |
| `analytics` | district/state aggregates, shortages, reporting health, hourly snapshots | resources, hospitals, doctors |
| `realtime` | SSE stream endpoint; fan-out from Redis pub/sub (in-process fallback) | core.events |

## 5. Request lifecycle

`Nginx → RequestContext middleware (request_id, client IP) → rate limit → auth dependency (JWT → Principal)
→ permission dependency (role + scope) → service (tenant check on every row) → transaction (data + audit + outbox)
→ response`. Errors use one envelope:

```json
{"error": {"code": "RESOURCE_CONSTRAINT", "message": "…", "details": {}, "request_id": "…"}}
```

## 6. Resource update lifecycle (availability engine)

```mermaid
sequenceDiagram
  participant S as Source (portal / API key / CSV / agent)
  participant A as resources.service.apply_update
  participant DB as PostgreSQL
  participant O as outbox_events
  participant W as worker
  participant R as Redis pub/sub
  participant D as Dashboards (SSE)
  S->>A: canonical update (+ event_id / Idempotency-Key)
  A->>A: authenticate source · validate schema · hospital ownership · counts
  A->>DB: SELECT inventory FOR UPDATE (row lock)
  A->>DB: dedupe on (hospital, source, external_event_id) → DUPLICATE (no-op)
  A->>DB: optimistic version check (If-Match / expected_version)
  A->>DB: UPDATE inventory, INSERT resource_event, INSERT audit_log
  A->>O: INSERT outbox (same transaction)
  W->>O: SELECT … FOR UPDATE SKIP LOCKED
  W->>R: PUBLISH prana.events
  R->>D: SSE "resource.updated"
```

Counts are the only client input (`total, out_of_service, occupied, reserved`). `operational = total −
out_of_service`, `available = operational − occupied − reserved` are **PostgreSQL generated columns**, and a
CHECK constraint forbids over-allocation, so no code path can store an impossible state.

### Availability status

| Status | Rule |
|---|---|
| `UNKNOWN` | no report ever received |
| `STALE` | last report older than the freshness threshold (hospital override → type default) |
| `AVAILABLE` | fresh and `available > 0` (UI copy: "Reported available") |
| `RESERVED` | fresh, `available = 0`, `reserved > 0` |
| `OCCUPIED` | fresh, `available = 0`, everything operational occupied |
| `OUT_OF_SERVICE` | fresh, `operational = 0` |

Status is computed at read time from `reported_at`, so it can never be stale-but-labelled-live even if the worker
is down. The worker additionally emits `resource.stale` alerts.

## 7. Authentication & authorisation

- **Patients:** mobile OTP (provider abstraction: MSG91 adapter; `DevConsoleOtpProvider` is refused unless
  `PRANA_ENV=development|test`). IMEI is never used.
- **Hospital / authority / platform users:** email + Argon2id password; **TOTP MFA mandatory** for
  `HOSPITAL_ADMIN`, authorities and `PLATFORM_ADMIN` when `PRANA_REQUIRE_MFA=true` (default in production).
- **Tokens:** 15-min JWT access token (HS256, `aud=prana-api`) + rotating opaque refresh token (hashed in DB,
  family-based reuse detection). The refresh token is set as an `HttpOnly; SameSite=Strict` cookie scoped to
  `/api/v1/auth`; refresh additionally requires the `X-Prana-CSRF` header (double-submit) — CSRF-safe.
- **Integrations:** `prk_<prefix>_<secret>` keys, SHA-256 hashed, scoped (`resources:write`, `resources:read`,
  `services:write`), bound to one hospital, revocable, `last_used_at` tracked.
- **RBAC:** roles map to permission sets in code (`prana/core/rbac.py`); role assignments carry scope
  (`hospital_id`, `district_id`, `state_code`). Every hospital-owned query is filtered by the principal's scope.

## 8. Matching engine (deterministic, explainable)

1. **Red-flag check first** (synchronous, no AI): chest pain, stroke signs, breathing difficulty, severe bleeding,
   unconsciousness, seizure, major trauma, obstetric emergency, poisoning, burns… → immediate 112/108 guidance.
2. Map need/specialty → required services, resources, specialty.
3. PostGIS `ST_DWithin` candidate search, verified hospitals only.
4. Hard filters: mandatory services / resource types present.
5. Score (weights configurable, provisional, require clinical validation):
   capability fit 35 · availability & freshness 25 · travel 20 · on-duty specialist 10 · other 10.
6. Return each factor's contribution — the "why".

Distance alone never decides. No LLM diagnoses. Paid placement never affects ranking.

## 9. Real-time

SSE at `/api/v1/realtime/stream` (auth via short-lived stream ticket, not a long-lived token in the URL).
Channels are filtered server-side by principal scope (hospital → own hospital; district → district; state/
platform → all; aggregate events only for authorities).

## 10. Frontend architecture

Existing React 19 + Vite + Tailwind v4 app, incrementally moved to **TypeScript**, React Router, TanStack Query,
React Hook Form + Zod, Recharts, Leaflet. Legacy JSX screens remain mounted inside the new router.

| Area | Routes |
|---|---|
| Public site | `/`, `/about`, `/how-it-works`, `/network`, `/find`, `/hospitals/:id`, `/register-hospital`, `/contact`, `/privacy`, `/terms` |
| Patient app | `/care/login`, `/care` (find care), `/care/symptoms`, `/care/results`, `/care/hospitals/:id`, `/care/referrals`, `/care/referrals/:id`, `/care/notifications`, `/care/profile`, `/care/consent` (Find Care, results and hospital pages need a patient session; see ACCESS_AND_INTAKE.md). Public emergency page: `/emergency`. Sign-in: `/sign-in` (hospitals & authorities), `/platform-admin/login` (operators). Previously `/care/emergency` (legacy triage/dispatch), `/care/clinic` (legacy OPD/records) |
| Hospital portal | `/hospital/login`, `/hospital` (overview), `/hospital/beds`, `/hospital/equipment`, `/hospital/services`, `/hospital/doctors`, `/hospital/schedules`, `/hospital/requests`, `/hospital/integrations`, `/hospital/history`, `/hospital/analytics`, `/hospital/staff`, `/hospital/profile`, `/hospital/er` (legacy ER dashboard) |
| Command centre | `/command` (state overview), `/command/map`, `/command/districts`, `/command/districts/:id`, `/command/hospitals`, `/command/shortages`, `/command/reporting` |
| Platform admin | `/admin` (health), `/admin/hospitals` (onboarding & verification), `/admin/users`, `/admin/integrations`, `/admin/audit` |

## 11. Repository structure

```
PranaAI/
├── backend/
│   ├── main.py, *.py          # legacy v0 modules (kept, migrating)
│   ├── prana/                 # v1 modular platform
│   │   ├── core/ audit/ geo/ identity/ hospitals/ resources/ doctors/
│   │   ├── integrations/ patients/ matching/ referrals/ notifications/
│   │   ├── analytics/ realtime/ api/v1/router.py
│   │   ├── cli.py             # create-admin, seed-demo
│   │   └── worker.py          # outbox dispatcher + periodic jobs
│   ├── migrations/            # Alembic
│   ├── alembic.ini
│   ├── requirements.txt
│   └── Dockerfile
├── frontend/                  # React + Vite (+TS) web app (all five interfaces)
├── integration-agent/         # reference HMIS connector (outbound-only)
├── infrastructure/ nginx/ monitoring/
├── tests/                     # legacy suite (test_*.py) + tests/platform (v1, PostgreSQL)
├── docs/                      # PRD, ARCHITECTURE, DATABASE, API, SECURITY, INTEGRATION_GUIDE, DEPLOYMENT, ROADMAP
├── scripts/
├── docker-compose.yml
└── .env.example
```

Deviations from the original brief, with reasons: `frontend/` is not moved to `apps/web/` (avoids churning
working code and Docker paths; it already hosts all web interfaces); a native mobile app is deferred — the web app
is mobile-first and installable (PWA); Celery/RabbitMQ are deferred in favour of a PostgreSQL transactional outbox
+ one worker, which the architecture review explicitly accepts for pilot scale and which avoids message loss
between DB commit and publish. RabbitMQ is introduced when several active HMIS sources need durable fan-out.

## 12. Deployment

Local/staging: Docker Compose (`postgres` PostGIS, `redis`, `prana-backend`, `prana-worker`, `prana-frontend`
nginx proxying `/api` and SSE). Production: managed PostgreSQL with PostGIS, TLS at the load balancer,
secrets from a secret manager, Prometheus scraping `/metrics`. See `DEPLOYMENT.md`.

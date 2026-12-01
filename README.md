# Prana AI

**Real-time healthcare resource intelligence and hospital coordination for Jammu & Kashmir.**
*Every hospital connected. Every resource visible. Every patient closer to appropriate care.*

Prana AI connects hospitals, patients and health authorities through one permissioned layer:

- **Hospitals** report beds, equipment, services and doctor duty status — through the portal, a REST API,
  CSV uploads or an outbound-only HMIS agent — and confirm or decline patient requests.
- **Patients** find suitable verified facilities by location and need, see exactly how fresh each figure
  is, and ask a hospital to confirm it can receive them. Emergency red flags show 112 / 108 guidance
  immediately.
- **District and state authorities** see aggregated capacity, shortages and reporting health — never
  patient-level data.

> Prana AI is decision support, **not a medical device**, and does not diagnose. Availability is
> hospital-reported and is **not a booking**; only the hospital confirms. Red-flag rules are pending
> clinical review. Prana AI is **not** ABDM certified or integrated. All bundled demo data is synthetic.

## Architecture at a glance

| Layer | Technology |
|---|---|
| Web app | React 19, Vite, TypeScript, Tailwind CSS v4, TanStack Query, React Router, React Hook Form + Zod, Recharts, Leaflet |
| API | FastAPI modular monolith (`backend/prana`), Pydantic v2, SQLAlchemy 2, Alembic |
| Data | PostgreSQL 16 + PostGIS, Redis (pub/sub, rate limits), transactional outbox + worker |
| Real time | Server-Sent Events with short-lived tickets, scoped per tenant/district |
| Security | Argon2id, TOTP MFA for privileged roles, rotating refresh tokens (HttpOnly + CSRF), RBAC with hospital/district/state scopes, hashed scoped API keys, append-only hash-chained audit log |
| Ops | Docker Compose, nginx reverse proxy, GitHub Actions CI, Prometheus metrics & alerts, backup/restore scripts |

The patient-facing emergency features now live in **Find Care** (sign-in by mobile OTP, prefilled details,
typed or spoken symptoms, red-flag rules plus an optional symptom model, explainable hospital matching, and
requests that hospitals can confirm with a bed hold); `/emergency` is a fast public page with call buttons and
the nearest emergency departments. See [docs/ACCESS_AND_INTAKE.md](docs/ACCESS_AND_INTAKE.md). The original
legacy modules still run on the `/api/*` surface ([docs/LEGACY_EMERGENCY_SPEC.md](docs/LEGACY_EMERGENCY_SPEC.md)),
but their old web app (with its separate staff sign-in) is no longer mounted.

## Quick start (Docker)

```bash
cp .env.example .env                      # defaults work for local development
sh scripts/prepare_maps.sh                # once: J&K road graph, offline map, OpenStreetMap hospitals (~5 min)
docker compose up -d --build              # postgres, redis, api, worker, web, osrm, ollama, speech
docker compose exec prana-backend python -m prana.cli import-osm-hospitals   # real J&K hospitals (listing only)
docker compose exec prana-backend python -m prana.cli seed-demo   # optional SYNTHETIC network (--fresh to rebuild)
```

| URL | What |
|---|---|
| http://localhost:3000 | Web app (public site, patient app, hospital portal, command centre, admin) |
| http://localhost:8000/docs | Interactive API documentation |
| http://localhost:3000/care | Find Care (patients sign in with a mobile number) |
| http://localhost:3000/emergency | Public emergency page (no sign-in) |
| http://localhost:3000/sign-in | Hospital & authority sign in |
| http://localhost:3000/platform-admin/login | Platform operators only (not linked publicly) |

Demo accounts (synthetic, development only; password `Prana-Demo-2026!` unless `PRANA_DEMO_PASSWORD` is set):
`ops@prana.example` (platform admin) · `state@prana.example` (state authority) ·
`jammu.district@prana.example` / `srinagar.district@prana.example` (district authorities) · `<key>@prana.example`
(hospital admin) and `<key>.desk@prana.example` (hospital staff) for every hospital in
`backend/prana/demo/catalogue.py`, e.g. `tims@prana.example` (Tawi Institute of Medical Sciences, Jammu) and
`cims@prana.example` (Chinar Institute of Medical Sciences, Srinagar). `ops@` signs in at `/platform-admin/login` and
must enrol an authenticator first; everyone else uses `/sign-in`. Patients sign in with any Indian mobile number or
email; without a gateway the code is written to the API log, or shown on screen with `OTP_DEV_ECHO=true`
(development only). The seeded network is fictional (53 hospitals at real J&K towns, 835 doctors, 8 days of history)
and stays live with `DEMO_SIMULATION_ENABLED=true`; rebuild it with `scripts/demo-reset.ps1` (see
[docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md)).
Create a real operator with `python -m prana.cli create-admin` ([docs/ACCESS_AND_INTAKE.md](docs/ACCESS_AND_INTAKE.md)).

## Local development without Docker for the app

See [docs/DEPLOYMENT.md §2](docs/DEPLOYMENT.md#2-local-development). In short: start `postgres` and `redis`
with Compose, `alembic upgrade head`, `uvicorn main:app --reload` in `backend/`, `npm run dev` in `frontend/`.

## Testing

```bash
docker compose up -d postgres
pytest                                   # backend: legacy + platform suites against a dedicated prana_test DB
cd backend && ruff check . && alembic check
cd ../frontend && npm run typecheck && npm test && npm run build
```

The platform suite covers authentication, MFA, refresh-token reuse, authorisation and tenant isolation,
hospital registration/verification, resource arithmetic and database constraints, duplicate and concurrent
updates, out-of-order events, staleness, doctor scheduling, API keys and idempotency, CSV imports, the HMIS
agent, geographic matching, referrals, consent, analytics privacy and audit immutability.

## Repository layout

```
backend/            FastAPI app: main.py + legacy modules, prana/ (v1 platform), migrations/ (Alembic)
frontend/           Web app (all five interfaces) + nginx config
integration-agent/  Outbound-only reference HMIS connector (standard-library Python)
infrastructure/     Monitoring (Prometheus config, alert rules)
scripts/            Database backup and restore drill
tests/              Legacy API tests + tests/api_v1 platform tests
docs/               PRD, architecture, database, API, integration, security, deployment, roadmap
```

## Documentation

[Product requirements](docs/PRD.md) · [Architecture](docs/ARCHITECTURE.md) · [Database & ER diagram](docs/DATABASE.md) ·
[API specification](docs/API_SPECIFICATION.md) · [Access, intake & bed holds](docs/ACCESS_AND_INTAKE.md) · [Integration guide](docs/INTEGRATION_GUIDE.md) ·
[Security & threat model](docs/SECURITY.md) · [Deployment](docs/DEPLOYMENT.md) · [Roadmap & risks](docs/ROADMAP.md)

## Status and limitations

- Pilot-ready engineering foundation; **not yet deployed with real hospitals.** Real integrations require
  each hospital's authorisation and a data-sharing agreement.
- SMS (MSG91) and email (SMTP) adapters are implemented but untested without live credentials; development
  uses clearly marked console providers that production configuration refuses.
- DPDP Act 2023, ABDM and state requirements need legal review before launch; technical controls alone do
  not equal compliance.
- The legacy `/api/*` emergency surface has weaker access controls than `/api/v1`; see
  [SECURITY.md](docs/SECURITY.md) for the list and migration plan.

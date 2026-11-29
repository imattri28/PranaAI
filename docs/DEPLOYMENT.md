# Prana AI — Deployment Guide

This guide covers local development, a single-host staging deployment with Docker Compose, and what must
change for production. Read `SECURITY.md` before exposing any environment to the internet.

## 1. Components

| Service | Image / command | Purpose |
|---|---|---|
| `postgres` | `postgis/postgis:16-3.4` | Primary database (PostGIS for geographic search) |
| `redis` | `redis:7.4-alpine` | Pub/sub for live updates, distributed rate limits |
| `prana-backend` | `backend/Dockerfile` → `alembic upgrade head && uvicorn main:app` | REST API (`/api/v1`, legacy `/api`), SSE, WebSockets |
| `prana-worker` | `python -m prana.worker` | Outbox publishing, referral expiry, stale alerts, hourly snapshots |
| `prana-frontend` | `frontend/Dockerfile` (nginx) | Web app + reverse proxy for `/api`, `/ws`, SSE |
| `prometheus`, `grafana` | profile `monitoring` | Metrics and alerting (`infrastructure/monitoring`) |
| `osrm` | profile `osrm` | Optional road routing for the legacy emergency module |

## 2. Local development

```bash
docker compose up -d postgres redis                  # data stores only
python -m venv .venv && .venv/Scripts/pip install -r backend/requirements-dev.txt   # Windows path shown
cd backend
alembic upgrade head                                  # apply migrations
python -m prana.cli seed-demo                         # SYNTHETIC demo data (refused in staging/production)
uvicorn main:app --reload --port 8000                 # API + interactive docs at /docs
cd ../frontend && npm ci && npm run dev               # web app at http://localhost:3000 (proxies /api)
```

Without `REDIS_URL` the API publishes its own outbox in-process (single instance only). With Redis, run the
worker too: `python -m prana.worker`.

Tests: `docker compose up -d postgres` then `pytest` from the repository root. The suite creates and
migrates its own `prana_test` database and refuses to run against any database whose name does not end in
`_test`. Frontend: `npm run typecheck && npm test && npm run build`.

## 3. Single-host staging with Docker Compose

```bash
cp .env.example .env            # then edit — at minimum the values below
docker compose up -d --build
docker compose exec prana-backend python -m prana.cli create-admin --email ops@your-org.in --name "Platform Ops"
```

Required `.env` values outside development (the API refuses to start otherwise):

| Variable | Requirement |
|---|---|
| `PRANA_ENV` | `staging` or `production` |
| `JWT_SECRET` | ≥ 32 random characters |
| `FIELD_ENCRYPTION_KEY` | Fernet key (encrypts TOTP secrets) |
| `COOKIE_SECURE` | `true` (HTTPS only) |
| `CORS_ORIGINS` | the public web origin(s) |
| `OTP_PROVIDER`, `SMS_PROVIDER` | `msg91` with `MSG91_API_KEY` and DLT `MSG91_OTP_TEMPLATE_ID` |
| `EMAIL_PROVIDER` | `smtp` with `SMTP_*` |
| `POSTGRES_PASSWORD` | strong, unique |
| Legacy: `AUTH_SECRET`, `PATIENT_SECRET`, `STAFF_PASSWORD`, `STAFF_SALT`, `CIRCLE_SECRET` | strong, unique |

Then: terminate TLS in front of `prana-frontend` (load balancer or a host nginx/Caddy), and remove the
`127.0.0.1:8000` port publish of `prana-backend` so the API is reachable only through the proxy.
`PRANA_REQUIRE_MFA` defaults to on in staging/production: every hospital administrator, authority and
platform operator must enrol TOTP at first sign-in (Account security page).

## 4. Production checklist

- **Database:** managed PostgreSQL 16 with PostGIS, private network only, encryption at rest, automated
  daily backups + point-in-time recovery, tested restores. Hosting region inside India (data localisation —
  confirm with legal review).
- **Secrets:** from a secret manager, never in images or the repository; rotate `JWT_SECRET` (forces
  re-login) and integration keys on a schedule.
- **Scaling:** run ≥ 2 API replicas behind the load balancer with `REDIS_URL` set (required for SSE fan-out
  and shared rate limits); run 1–2 worker replicas (jobs use `SKIP LOCKED`, so replicas are safe).
- **Migrations:** run `alembic upgrade head` once per release (the backend image does this on start; with
  several replicas prefer a one-off release job). CI checks `alembic check` for model drift.
- **Monitoring:** scrape `/api/v1/metrics`; alert rules in `infrastructure/monitoring/alerts.yml`
  (API down, 5xx rate, p95 latency > 500 ms, ingestion rejections). Ship JSON logs to your log platform;
  every response carries `X-Request-ID` for correlation.
- **Seed data:** never run `seed-demo` (it refuses in staging/production). Onboard real hospitals only through
  the registration + verification workflow and under signed data-sharing agreements.
- **SMS/email:** MSG91 and SMTP adapters are implemented but must be verified with your real accounts and DLT
  templates before go-live.

## 5. Backups and restore drill

```bash
scripts/backup_db.sh ./backups                 # pg_dump custom format + archive verification
scripts/restore_db.sh ./backups/prana-<stamp>.dump   # restores into prana_restore_check and prints row counts
```

A restore drill should be run and recorded at least monthly. Proposed targets for the pilot: RPO ≤ 24 h
(daily dump; lower with PITR), RTO ≤ 4 h — to be confirmed with the operating partner. The audit log is
append-only; backups are the only way to retain it across a database rebuild.

## 6. Releasing

1. CI green on `main` (lint, migrations up/down/check, backend + frontend tests, build, images).
2. Tag a release; build and push images to your registry.
3. Deploy to staging, run smoke checks: `GET /api/v1/health` (database/redis/migration), staff sign-in,
   a portal resource update visible in the command centre, a discovery search.
4. Promote to production with approval; keep the previous image tags for rollback. Database migrations in
   this repository are written to be backwards compatible within one release.

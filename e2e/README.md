# Prana AI browser tests (Playwright)

End-to-end tests of the main journeys against a **running stack**:

| Spec | Covers |
|---|---|
| `navigation` | one Find Care entry + SOS, `/emergency` → Find Care with call buttons before sign-in, portal redirects |
| `patient-sign-in` | phone code, wrong code, email code (and phone required for requests), Google button / unconfigured message |
| `find-care` | care mode (Hinglish intake → assessment, hospitals, map, road route, offline tiles), emergency mode, validation |
| `speech` | fake microphone (fixtures/speech-en.wav) → local Whisper → text → red-flag banner *(skips without the speech service)* |
| `hospital-flow` | patient asks for a bed → hospital confirms and holds it → patient sees it → released; cross-tenant refusal |
| `portals` | operator refused on Hospital & authority sign-in, operator sent to MFA enrolment, hospital admin refused on the operator page |

## Run locally

The stack must run in development mode with the code echo on and demo data seeded:

```bash
# .env: PRANA_ENV=development, OTP_DEV_ECHO=true, and for repeated runs RATE_LIMIT_ENABLED=false
docker compose up -d
docker compose exec prana-backend python -m prana.cli seed-demo
cd e2e && npm ci && npx playwright install chromium
npx playwright test                       # or: E2E_BROWSER_CHANNEL=msedge npx playwright test  (installed Edge)
```

`E2E_BASE_URL` (default `http://localhost:3000`) and `E2E_DEMO_PASSWORD` (default `Prana-Demo-2026!`) can be
overridden. With rate limiting on, the per-IP code limit (20 per hour) allows about two full runs an hour.

Notes: the suite runs serially against shared demo data and cleans up its bed hold. `page.waitForFunction` is
not used: the app's Content-Security-Policy blocks the `eval` it needs (see `waitForValue` in `tests/support.ts`).
CI runs this suite in the `e2e` job (`.github/workflows/ci.yml`) without OSRM, the local model or speech.

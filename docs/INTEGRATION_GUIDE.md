# Prana AI — Hospital Integration Guide

This guide is for hospital IT teams and HMIS vendors who send resource availability (beds, equipment) and service status to Prana AI.
It describes what the code in `backend/prana/integrations/`, `backend/prana/resources/` and `integration-agent/` does.
For endpoint shapes, see [API_SPECIFICATION.md](API_SPECIFICATION.md).

> **Important**
> * Prana AI records **reported** availability. Receiving an update is **not** proof that a bed, device or specialist is clinically available. Every public view labels the data as hospital-reported, and patients are told to confirm with the hospital. API responses include the note *"Accepted updates are reported availability, not clinical confirmation."*
> * A hospital integration is **not live** until three things are in place: the hospital's written authorisation, a signed data-sharing agreement, and successful end-to-end testing in a non-production environment. The reference agent is a reference implementation. It has not been certified against any HMIS product.

---

## 1. Integration options

| Option | Best for | Mechanism | Source label stored |
|---|---|---|---|
| **Hospital portal** | Small facilities, manual census | Staff edit counts in the web app (`PUT /hospitals/{id}/resources/{code}`) | `PORTAL` |
| **REST API** | Hospitals or vendors that can send HTTPS requests | `POST /api/v1/integrations/resource-events` with an API key | `API` |
| **CSV import** | Periodic bulk updates, first-time loading of doctors and rosters | Upload, validated preview, then commit | `CSV` |
| **Reference agent** | An HMIS that can already write a scheduled CSV export | `integration-agent/prana_agent.py` runs inside the hospital network, outbound only | `HMIS_AGENT` |

All four options pass through the same availability engine (`resources/service.py::apply_update`). Validation, deduplication, ordering, audit and real-time events behave the same whichever option you use.

## 2. Onboarding steps

1. **Register and verify the facility.** The applicant submits `POST /hospital-registrations`, or platform operations creates the record. A platform administrator moves it to `VERIFIED`, and the applicant is then emailed an invitation as `HOSPITAL_ADMIN`.
2. **Secure the admin account.** Accept the invitation, set a strong password and enrol TOTP MFA. MFA is mandatory for administrators in staging and production.
3. **Create an API key.** In Portal → Integrations, or with `POST /hospitals/{id}/integrations`:
   * choose `kind` (`REST_API` or `HMIS_AGENT`);
   * choose the **minimum** scopes (section 11);
   * set `expected_interval_minutes` to the interval your system will actually push at;
   * set `expires_in_days` (default 365, maximum 730).

   The full key (`prk_<12 hex>_<secret>`) appears **once** in the response. Prana stores only its SHA-256 hash and the 12-character lookup prefix.
4. **Test the key.** `GET /api/v1/integrations/me` with `X-Api-Key: prk_…` returns `{client_id, hospital_id, name, scopes}`. `401 API_KEY_INVALID` means the key is wrong. `401 API_KEY_REVOKED` means it was revoked or has expired.
5. **Push a test batch** in a non-production environment. Check each per-event result (section 5), then check **Sync health** and **Update history** (`GET /hospitals/{id}/resource-events`) in the portal.
6. **Optional read-back.** With the `resources:read` scope, `GET /api/v1/integrations/resources` returns the stored state for reconciliation.
7. **Go live** only after the agreements in the note at the top of this guide are in place.

The code does not stop an unverified hospital from creating keys or pushing data. Unverified hospitals are simply hidden from every public view (directory, availability, discovery). Platform operations should issue admin access only after verification.

## 3. Canonical resource event

Endpoint: `POST /api/v1/integrations/resource-events`. Requires the `resources:write` scope. Body: `{"events": [ … ]}` with **1–500** events.
Definition: `integrations/router.py::CanonicalResourceEvent`.

| Field | Type | Required | Validation and meaning |
|---|---|---|---|
| `event_id` | string, 1–128 | yes | Unique per source. Used for deduplication. Make it deterministic, for example the HMIS census row id plus a timestamp |
| `hospital_id` | UUID | no | If sent, must equal the key's hospital. A mismatch rejects the **whole request** (`422 HOSPITAL_MISMATCH`) |
| `resource_type` | string, 2–32, `^[A-Z0-9_]+$` | yes | Must be an active catalogue code (section 6). Unknown code → event `REJECTED` (`RESOURCE_TYPE_UNKNOWN`) |
| `total_capacity` | integer, 0–100000 | yes | Total units, including any out of service |
| `occupied` | integer, 0–100000 | yes | Units in use |
| `reserved` | integer, 0–100000 | no (0) | Units held, for example for an expected admission |
| `out_of_service` | integer, 0–100000 | no (0) | Units unusable (maintenance, no staff) |
| `available` | integer ≥ 0 | no | **Derived by Prana** as `total_capacity − out_of_service − occupied − reserved`. You may omit it. If you send it, it must equal the derived value, or the event is `REJECTED` (`RESOURCE_CONSTRAINT`, `details.fields.available`) |
| `source` | `HOSPITAL_API` \| `HOSPITAL_HMIS` \| `INTEGRATION_AGENT` | no (`HOSPITAL_API`) | If any event in a batch says `INTEGRATION_AGENT`, the whole batch is stored as `HMIS_AGENT`. Otherwise it is stored as `API` |
| `updated_at` | ISO-8601 datetime **with offset** | yes | When the count was true at the source. A missing offset rejects the whole request (`422 VALIDATION_ERROR`). More than **5 minutes** in the future → `REJECTED` (`TIMESTAMP_IN_FUTURE`) |
| `notes` | string ≤ 500 | no | Free text. **Never include patient information** |

Cross-field rules (`resources/service.py::validate_counts`; the same CHECK constraints exist in the database):

* All counts are non-negative integers. A negative value fails schema validation, which rejects the whole request.
* `occupied + reserved + out_of_service ≤ total_capacity`. A violation → event `REJECTED`, `RESOURCE_CONSTRAINT`.
* `operational_capacity = total_capacity − out_of_service` and `available` are generated columns. They can never be written directly.

### 3.1 Processing order for each event

Each event is applied in **its own transaction**, so one bad event never blocks the others:

1. Check that the resource type is known and active.
2. Validate the counts.
3. Validate the timestamp.
4. Lock the inventory row for this hospital and resource. Concurrent writers are serialised here.
5. **Deduplicate.** If the same `(hospital, stored source, event_id)` was already `APPLIED` or `OUTDATED`, the result is `DUPLICATE` and nothing changes.
6. **Ordering.** If `updated_at` is earlier than the stored `reported_at`, the result is `OUTDATED`. The newer state is kept and the event is logged. This includes the case where a portal edit happened after the HMIS snapshot.
7. Persist the update and increment `version`. Write the resource event, an audit row and an outbox event (`resource.updated`, pushed to the portal and the command centre by SSE).

A rejected `event_id` is **not** remembered for deduplication. Once the data is fixed, you can resend the same `event_id`.

## 4. Services endpoint

`PUT /api/v1/integrations/services`. Requires the `services:write` scope. Body: an array of 1–100 items:

| Field | Rule |
|---|---|
| `service_code` | `^[A-Z0-9_]+$`, ≤ 32 characters. Must be a catalogue service type, else `422 SERVICE_UNKNOWN` |
| `status` | `AVAILABLE`, `LIMITED` or `UNAVAILABLE` |
| `is_24x7` | boolean, default `false` |
| `notes` | ≤ 500 characters, no patient data |

Each item is committed separately. If an unknown code appears partway through, the items before it are kept. Because each write sets an absolute state, resending the whole array is safe.
Discovery excludes a hospital when a required service is missing or `UNAVAILABLE`, and scores it lower when the service is `LIMITED`.

Service codes: `EMERGENCY_DEPARTMENT`, `TRAUMA_CENTRE`, `AMBULANCE`, `INTENSIVE_CARE`, `NEONATAL_CARE`, `CARDIAC_CATH`, `STROKE_CARE`, `DIALYSIS`, `LABOUR_DELIVERY`, `CAESAREAN_SECTION`, `BURNS_CARE`, `SURGERY`, `OUTPATIENT`, `BLOOD_BANK`, `LABORATORY`, `PHARMACY`, `RADIOLOGY_IMAGING`.

## 5. Results and HTTP status

| Per-event `result` | Meaning | Action |
|---|---|---|
| `APPLIED` | The state was updated. The response includes the new `available` and `version` | None |
| `DUPLICATE` | This `event_id` from this source was already processed. No change | None. This is safe and expected on retries |
| `OUTDATED` | `updated_at` is older than the stored report. Logged, but not applied | Check the source clock and the ordering |
| `REJECTED` | Failed validation. `error.code`, `error.message` and `error.details` explain why | Fix the data and resend (the same `event_id` is allowed) |

| HTTP | Meaning |
|---|---|
| 200 | At least one event was not rejected. Always inspect `results[]` |
| 422 | Every event was rejected, or the whole request failed validation |
| 401 / 403 | Bad, revoked or expired key, or a missing scope (`SCOPE_MISSING`) |
| 409 | `IDEMPOTENCY_MISMATCH`: the key was reused with a different body |
| 429 | More than **600 requests per minute** per key. Honour `Retry-After` |

## 6. Resource type catalogue

These codes are seeded by `migrations/versions/20261129_0002_reference_catalogues.py`. They are never renamed, only deactivated.
Freshness defaults are provisional and will be confirmed with pilot hospitals. A hospital admin can override a threshold per resource (1–10080 minutes) with `PUT /hospitals/{id}/freshness/{code}`.
A report older than its threshold is shown as `STALE`. The worker also emits a `resource.stale` alert.

| Code | Name | Category | Default freshness (min) | Critical |
|---|---|---|---|---|
| `ICU_BED` | ICU bed | BED | 30 | yes |
| `EMERGENCY_BED` | Emergency bed | BED | 30 | yes |
| `HDU_BED` | High-dependency bed | BED | 60 | no |
| `NICU_BED` | NICU bed | BED | 60 | yes |
| `PICU_BED` | PICU bed | BED | 60 | yes |
| `GENERAL_BED` | General ward bed | BED | 120 | no |
| `MATERNITY_BED` | Maternity bed | BED | 120 | no |
| `ISOLATION_BED` | Isolation bed | BED | 120 | no |
| `BURN_BED` | Burns unit bed | BED | 120 | no |
| `PRIVATE_ROOM` | Private room | BED | 240 | no |
| `VENTILATOR` | Ventilator | EQUIPMENT | 30 | yes |
| `OXYGEN_SUPPORT` | Oxygen-supported bed / concentrator | EQUIPMENT | 60 | yes |
| `CARDIAC_MONITOR` | Cardiac monitor | EQUIPMENT | 120 | no |
| `DEFIBRILLATOR` | Defibrillator | EQUIPMENT | 720 | no |
| `DIALYSIS_MACHINE` | Dialysis machine | EQUIPMENT | 240 | no |
| `CATH_LAB` | Cardiac catheterisation lab | EQUIPMENT | 240 | yes |
| `OPERATION_THEATRE` | Operation theatre | EQUIPMENT | 120 | yes |
| `CT_SCAN` | CT scanner | EQUIPMENT | 720 | yes |
| `MRI` | MRI scanner | EQUIPMENT | 720 | no |
| `XRAY` | X-ray | EQUIPMENT | 720 | no |
| `ULTRASOUND` | Ultrasound | EQUIPMENT | 720 | no |

The live list is at `GET /api/v1/catalogue`. "Critical" types feed the command-centre shortage view, which flags a resource when 10% or less is available.

## 7. Idempotency and retries

* **Always send a deterministic `event_id`.** This is the main protection against double-applying an update. It works even when two requests run at the same time.
* **Send an `Idempotency-Key` header** (≤ 128 characters) on each batch, for example a hash of the body. Each key is scoped to your integration client.
  * A retry with the same key and body replays the original response (`Idempotent-Replayed: true`).
  * The same key with a different body → `409 IDEMPOTENCY_MISMATCH`.
* **Retry:** network errors and timeouts, `429` (wait for `Retry-After`), `500`, `502`, `503` and `504`. Use exponential backoff with jitter, for example 2 s doubling up to 60 s.
* **Do not retry unchanged:** `400`, `401`, `403`, `404`, `409` and `422`. These indicate a configuration or data problem. Fix the cause, then resend.
* **Partial success (200 with some `REJECTED` events):** resend only the corrected events.

## 8. Sync health

Computed on each read by `integrations/service.py::health` and shown in the portal and in `/admin/integrations`:

| State | Rule |
|---|---|
| `REVOKED` | The key's status is not `ACTIVE` |
| `NEVER_CONNECTED` | No batch has ever had a non-rejected event |
| `HEALTHY` | Last success ≤ 2 × `expected_interval_minutes` ago |
| `DELAYED` | Last success ≤ 6 × `expected_interval_minutes` ago |
| `SILENT` | Older than that |

* **Last success** is updated whenever a batch contains at least one `APPLIED`, `DUPLICATE` or `OUTDATED` event.
* `last_error` holds the most recent rejection as `CODE: message`.
* `events_24h` counts this key's events by result over the last 24 hours.
* An expired key keeps the `ACTIVE` status, so it ends up in `SILENT`.

## 9. CSV imports

| Step | What happens |
|---|---|
| Template | `GET /api/v1/imports/templates/{RESOURCES\|SERVICES\|DOCTORS\|SCHEDULES}` |
| Upload | `POST /hospitals/{id}/imports` (multipart `kind`, `file`). Requires the `imports.run` permission (hospital admin) |
| Preview | Every row is validated, and the rows and errors are returned. The batch status is `PREVIEWED` |
| Commit | `POST …/commit {"skip_invalid": bool}` applies the batch **all or nothing**. If there are invalid rows and `skip_invalid=false` → `409 IMPORT_HAS_ERRORS` |
| Discard | `POST …/discard` |

File rules:

* The file name must end in `.csv`.
* At most 2 MB and 5000 data rows.
* UTF-8 encoding (a BOM is accepted). NUL bytes are rejected.
* Header names are trimmed and are not case-sensitive. Codes are upper-cased. Free-text fields are cut to 500 characters.

The upload is parsed **in memory**. Only the parsed rows, the errors, the file name and a SHA-256 hash of the file are stored (`import_batches`). The file itself is not kept.

| Kind | Columns (* = required) | Row rules |
|---|---|---|
| RESOURCES | `resource_code`*, `total_capacity`*, `occupied`*, `reserved`, `out_of_service`, `notes` | Whole numbers only. `occupied + reserved + out_of_service ≤ total_capacity`. The code must be in the catalogue. Applied with source `CSV`, event id `import:<batch>:<line>`, timestamp = commit time |
| SERVICES | `service_code`*, `status`*, `is_24x7`, `notes` | `status` must be AVAILABLE, LIMITED or UNAVAILABLE. `is_24x7` accepts true/false/yes/no/1/0. The code must be in the catalogue |
| DOCTORS | `full_name`*, `registration_number`*, `specialty_code`*, `registration_council`, `qualification`, `phone`, `email`, `designation` | The specialty must be in the catalogue. At commit, a doctor already listed at the hospital fails the whole import (`DOCTOR_EXISTS`) |
| SCHEDULES | `registration_number`*, `kind`*, `starts_at`*, `ends_at`*, `registration_council`, `notes` | `kind` must be ON_DUTY, ON_CALL, EMERGENCY_COVER, LEAVE or UNAVAILABLE. Times are ISO-8601 **with an offset**, and `ends_at` must be after `starts_at`. The council defaults to `J&K Medical Council`. The doctor must be active at the hospital. Overlapping shifts fail the import |

Example RESOURCES template:

```csv
resource_code,total_capacity,occupied,reserved,out_of_service,notes
ICU_BED,20,14,1,2,
GENERAL_BED,120,96,0,4,
```

## 10. Reference agent (`integration-agent/prana_agent.py`)

The agent uses only the Python 3.9+ standard library and is **outbound only**. It reads a CSV file that your HMIS already exports, maps it to canonical events and pushes them over HTTPS.
Prana never connects into the hospital network.

**Configuration** (`agent.json`, starting from `agent.example.json`):

| Key | Default | Meaning |
|---|---|---|
| `api_base` | required | For example `https://prana.example.org`. Must be `https://` unless `allow_insecure_http` is set (local testing only) |
| `export_file` | required | Path to the HMIS census CSV |
| `mapping.name_column` | required | Column that holds the ward or equipment name |
| `mapping.total_column`, `occupied_column`, `reserved_column`, `out_of_service_column` | — | Source column for each count. Unmapped columns count as 0 |
| `mapping.resource_codes` | required | `{ "<HMIS name>": "<Prana code>" }`. Rows without a mapping are skipped with an `unmapped_row` warning |
| `interval_seconds` | 300 | Time between syncs |
| `spool_dir` | `./spool` | Where failed batches are stored |
| `source` | `INTEGRATION_AGENT` | Stored as `HMIS_AGENT` |

The API key is read **only** from the `PRANA_API_KEY` environment variable, and must start with `prk_`. Set `AGENT_DEBUG=1` for verbose logs.

**Behaviour:**
* `updated_at` is the export file's modification time, in UTC.
* `event_id` is `agent-` followed by a hash of the code, the counts and that time. An unchanged export therefore produces `DUPLICATE` results.
* `Idempotency-Key` is a hash of the request body.

**Mapping cautions:**
* A non-numeric count cell is read as **0**. Make sure the export contains whole numbers.
* Map each Prana code from **one** row only. Several rows mapped to the same code produce separate events with the same timestamp, and the last one wins. Aggregate in the HMIS export instead.

**Retries and spool:**
* A push is attempted up to 5 times, with backoff from 2 s doubling up to 60 s.
* `400`, `401`, `403`, `409` and `422` are not retried. All other errors are retried. The agent does not read `Retry-After`.
* After 5 failures, the batch is written to `spool_dir`. At the start of each sync, the agent sends spooled files oldest first and stops at the first failure.
* A spooled batch that is permanently rejected stays in the spool and blocks the files behind it. Monitor the spool directory and remove or fix such files.
* Rejected events are logged at ERROR level with their error code.

**Run it:**

```bash
python prana_agent.py --config agent.json --once      # one sync (use for testing)
python prana_agent.py --config agent.json             # loop forever
```

Run it as a Windows Scheduled Task (with `--once` on a schedule, or the loop at startup), or as a systemd service. In either case:
* use a dedicated low-privilege account with read access to the export file only;
* provide `PRANA_API_KEY` from a protected environment file, for example a systemd `EnvironmentFile=` readable only by that account, or the Windows credential store. Never put the key in `agent.json`.

## 11. Security requirements

| Requirement | Detail |
|---|---|
| HTTPS only | Never send keys over plain HTTP. The agent refuses `http://`. Production deployments terminate TLS in front of nginx |
| Key storage | Keep keys in a secret store or protected environment variable. Never commit them, log them or put them in URLs. Prana shows each key once and stores only its hash |
| Least privilege | Request only the scopes you use: `resources:write`, `resources:read`, `services:write` |
| Rotation | `POST …/integrations/{id}/rotate` invalidates the old key **immediately**, with no overlap period. Deploy the new key straight away and expect a brief run of `401` errors. Rotate at least annually; the default expiry is 365 days |
| Revocation | `POST …/integrations/{id}/revoke` takes effect on the next request. Revoke at once if a key may have leaked, and tell Prana platform operations |
| Suspension | While a hospital is SUSPENDED or REJECTED its keys are refused with `403 HOSPITAL_NOT_ACTIVE`; revoke keys separately if they may be compromised |
| No patient data | Resource and service feeds carry aggregate counts only. Never put names, identifiers, diagnoses or bed-level patient data in `notes`, `event_id` or any other field |
| Network | Outbound HTTPS from the hospital to the Prana API only. No inbound ports or VPNs are needed |
| Audit | Every applied update, rotation and revocation is written to the hash-chained audit log with the integration client as the actor |

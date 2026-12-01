# Demo guide

How to run a convincing, honest demonstration of Prana AI on a laptop: what to start, which accounts to use, a
10-minute walkthrough, what is real and what is simulated, and how to roll back if something breaks.

## 1. Before the demo (5 minutes)

1. Start Docker Desktop, then from the repo root:
   ```powershell
   docker compose up -d                    # everything; data, models and maps are kept in named volumes
   ```
   `.env` must contain `OTP_DEV_ECHO=true` (sign-in codes on screen) and `DEMO_SIMULATION_ENABLED=true` (the network
   stays live). Never run `docker compose down -v`: `-v` deletes the database and the downloaded models.
2. Rebuild the synthetic network so "today" in the data is today (about 40 seconds):
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/demo-reset.ps1
   ```
3. Open http://localhost:3000 and check: the home page map shows 53 connected hospitals and the "Live from
   hospitals" feed is updating; `docker compose ps` shows every service healthy.
4. Warm the models once (the first request loads them): describe a symptom in Find Care and record one short voice
   note.

## 2. Accounts

Password for every synthetic account: `Prana-Demo-2026!` (or `PRANA_DEMO_PASSWORD`).

| Who | Sign in at | Account |
|---|---|---|
| Patient | `/care/login` | any 10-digit mobile number (the code appears on screen) or an email address |
| Hospital admin, Jammu | `/sign-in` | `tims@prana.example`: Tawi Institute of Medical Sciences |
| Hospital admin, Srinagar | `/sign-in` | `cims@prana.example`: Chinar Institute of Medical Sciences |
| Hospital staff | `/sign-in` | `<key>.desk@prana.example`, e.g. `tims.desk@prana.example` |
| State authority | `/sign-in` | `state@prana.example` |
| District authority | `/sign-in` | `jammu.district@prana.example`, `srinagar.district@prana.example` |
| Platform operator | `/platform-admin/login` | `ops@prana.example` (enrol an authenticator app on first sign-in) |

Every hospital's key is in `backend/prana/demo/catalogue.py` (e.g. `dal-view`, `zabarwan`, `lidder-valley`).

## 3. A 10-minute walkthrough

1. **Home page (1 min).** The live map of the J&K network, connected hospitals reporting every few minutes, the real
   OpenStreetMap hospitals as grey dots, the live feed.
2. **Patient: Find care (3 min).** Sign in with a mobile number. Speak in Hindi, Urdu or English (e.g. *"papa ko seene
   mein dard ho raha hai"*). Show:
   - the safety rules running first;
   - the local model's structured summary;
   - the reply in the patient's own language, which can be listened to;
   - the ranked hospitals with real road distance and time on the offline map, each with the reasons.
   Send a request and ask for a bed to be held.
   **Real hospitals:** searching from Katra lists CHC Katra and *Shri Mata Vaishno Devi Narayana Superspeciality
   Hospital*. Both are real and come from OpenStreetMap, with name, phone and website checked against official sources
   (the card links them). They show **no bed figures**, because they are not connected: Prana AI never invents
   availability for a real hospital. When such a hospital joins, it **claims this listing** (`/register-hospital`,
   "claim") and starts reporting; the platform operator sees the claim in the review queue.
3. **Hospital (3 min).** Sign in as `tims@prana.example` in a second browser window. Show:
   - the request arriving in **Patient requests** with the patient's intake;
   - **confirming it with a bed hold**: the ICU count drops by one on the Overview;
   - the patient's screen updating.
   Then show **Beds** (each figure with its age and source), **Doctors** / **Duty schedules** (who is on duty now),
   **OPD visits** (today's token queue), **Analytics** (8 days of capacity history) and **Integrations** (the HMIS
   connector reporting every few minutes).
4. **Authority (2 min).** Sign in as `state@prana.example`. Show:
   - the **State overview**: ICU, emergency and ventilator availability, freshness, and referrals in the last 24 h;
   - **Shortages**;
   - the **Capacity map**;
   - **Reporting health**: Billawar and Kokernag stopped reporting a few hours ago, which is exactly what this
     screen is for.
5. **Platform operator (1 min, optional).** Show the three hospital applications waiting for review and the tamper-evident
   audit log.

## 4. What is real and what is simulated (say this plainly)

| Real | Simulated |
|---|---|
| The 337 hospitals listed from OpenStreetMap (names, locations) | The 53 *connected* hospitals: fictional names at real J&K towns |
| Road routing on the real J&K road network (OSRM, offline) | Their beds, equipment, doctors, rosters, patients, requests and visits |
| The offline J&K map | The activity: the worker's simulator plays hospital staff, HMIS agents and patients |
| Speech recognition and the symptom model, running locally | Seeded intakes replay *recorded* model output for synthetic texts |
| The safety rules, matching, bed holds, audit log, security | |

The public footer states this once. Patients' own requests are never touched by the simulator, and it never
sends SMS. Do not describe the 53 hospitals as onboarded partners.

## Known model limitations (be ready to explain)

The local symptom model (qwen2.5:3b) is small. It sometimes picks an implausible type of care: in our recordings
"blood pressure check and medicine refill" came back as *needs ICU care*, and "abdominal pain" as *sick newborn*.
The safety design contains this:
- the rules decide first;
- a model may raise urgency by only one level and never to emergency on its own;
- emergency-only care types are ignored without a red flag;
- when the model alone thinks it is an emergency, the patient is told to call 112/108 if worried.
The demo seed leaves out the one recorded intake whose model output was implausible
(`NOT_SEEDED` in `backend/prana/demo/profiles.py`). Live input is never filtered. The reply templates in Hindi,
Urdu and Punjabi await native-speaker clinical review, and the screen says so.

## 5. Checkpoints and rollback

Each stable state is tagged in git:

| Tag | State |
|---|---|
| `checkpoint/01-before-demo-data` | All features up to OPD visits, CI green |
| `checkpoint/02-synthetic-network` | + synthetic network and live simulator |
| `checkpoint/03-home-page` | + new home page with the live network map |
| `checkpoint/04-voice-reply` | + spoken reply in the patient's language |
| `checkpoint/05-real-hospitals` | + real hospital directory cleaned and verified (Narayana etc.), CI green |

To go back: `git switch -c rollback checkpoint/03-home-page`, then rebuild the changed services
(`docker compose up -d --build prana-frontend speech`). A database backup taken before the first reseed is in
`backups/` (not committed):
`Get-Content backups\<file>.sql | docker compose exec -T postgres psql -U prana -d prana`, after emptying the database.

## 6. If something goes wrong

| Symptom | Fix |
|---|---|
| Figures show "Out of date" everywhere | The worker is stopped or the simulator is off: `docker compose up -d prana-worker`; check `DEMO_SIMULATION_ENABLED=true` |
| Sign-in code not shown | `OTP_DEV_ECHO=true` in `.env`, then `docker compose up -d prana-backend` |
| "Too many requests" while rehearsing | Wait a minute, or `docker compose exec redis redis-cli FLUSHDB` (development only) |
| Voice input or reply silent | `docker compose ps speech` must be healthy; allow the microphone in the browser |
| Routes show "straight-line estimate" | The road graph is missing: run `scripts/prepare_maps.sh` once |
| Laptop slow | `docker compose stop ollama speech` when not demonstrating voice and the model |

## Appendix: every hospital login

All use the password `Prana-Demo-2026!`. Every hospital here is fictional (synthetic data).

| Hospital | Town (district) | Admin login | Staff login | Reports via |
|---|---|---|---|---|
| Tawi Institute of Medical Sciences | Jammu (Jammu) | `tims@prana.example` | `tims.desk@prana.example` | HMIS connector |
| Trikuta Heart & Vascular Institute | Jammu (Jammu) | `trikuta-heart@prana.example` | `trikuta-heart.desk@prana.example` | HMIS connector |
| Bahu Fort Multispeciality Hospital | Jammu (Jammu) | `bahu-fort@prana.example` | `bahu-fort.desk@prana.example` | staff portal |
| Channi Mother & Child Hospital | Jammu (Jammu) | `channi-mch@prana.example` | `channi-mch.desk@prana.example` | REST API |
| Nagrota Highway Trauma Centre | Nagrota (Jammu) | `nagrota-trauma@prana.example` | `nagrota-trauma.desk@prana.example` | staff portal |
| Akhnoor Riverside Hospital | Akhnoor (Jammu) | `akhnoor@prana.example` | `akhnoor.desk@prana.example` | staff portal |
| Suchetgarh Border Health Centre | R.S. Pura (Jammu) | `suchetgarh@prana.example` | `suchetgarh.desk@prana.example` | staff portal |
| Samba Valley Hospital | Samba (Samba) | `samba-valley@prana.example` | `samba-valley.desk@prana.example` | staff portal |
| Vijaypur Care Centre | Vijaypur (Samba) | `vijaypur@prana.example` | `vijaypur.desk@prana.example` | staff portal |
| Ravi Lifeline Hospital | Kathua (Kathua) | `ravi-lifeline@prana.example` | `ravi-lifeline.desk@prana.example` | REST API |
| Billawar Hill Health Centre | Billawar (Kathua) | `billawar@prana.example` | `billawar.desk@prana.example` | stopped reporting (shows as out of date) |
| Hiranagar Sewa Sadan | Hiranagar (Kathua) | `hiranagar@prana.example` | `hiranagar.desk@prana.example` | staff portal |
| Devika Multispeciality Hospital | Udhampur (Udhampur) | `devika@prana.example` | `devika.desk@prana.example` | staff portal |
| Chenani Highway Care Centre | Chenani (Udhampur) | `chenani@prana.example` | `chenani.desk@prana.example` | staff portal |
| Ramnagar Health Centre | Ramnagar (Udhampur) | `ramnagar@prana.example` | `ramnagar.desk@prana.example` | staff portal |
| Trikuta Foothills Hospital | Katra (Reasi) | `trikuta-foothills@prana.example` | `trikuta-foothills.desk@prana.example` | HMIS connector |
| Chenab Bridge Hospital | Reasi (Reasi) | `chenab-bridge@prana.example` | `chenab-bridge.desk@prana.example` | staff portal |
| Pir Panjal Medical Centre | Rajouri (Rajouri) | `pir-panjal@prana.example` | `pir-panjal.desk@prana.example` | staff portal |
| Nowshera Frontier Hospital | Nowshera (Rajouri) | `nowshera@prana.example` | `nowshera.desk@prana.example` | staff portal |
| Sunderbani Health Centre | Sunderbani (Rajouri) | `sunderbani@prana.example` | `sunderbani.desk@prana.example` | staff portal |
| Poonch Valley Hospital | Poonch (Poonch) | `poonch-valley@prana.example` | `poonch-valley.desk@prana.example` | staff portal |
| Mendhar Care Centre | Mendhar (Poonch) | `mendhar@prana.example` | `mendhar.desk@prana.example` | staff portal |
| Chenab Valley Hospital | Doda (Doda) | `chenab-valley@prana.example` | `chenab-valley.desk@prana.example` | staff portal |
| Bhaderwah Mountain Health Centre | Bhaderwah (Doda) | `bhaderwah@prana.example` | `bhaderwah.desk@prana.example` | staff portal |
| Banihal Highway Trauma Centre | Banihal (Ramban) | `banihal@prana.example` | `banihal.desk@prana.example` | staff portal |
| Ramban Riverside Health Centre | Ramban (Ramban) | `ramban@prana.example` | `ramban.desk@prana.example` | staff portal |
| Chowgan Hospital | Kishtwar (Kishtwar) | `chowgan@prana.example` | `chowgan.desk@prana.example` | staff portal |
| Chinar Institute of Medical Sciences | Srinagar (Srinagar) | `cims@prana.example` | `cims.desk@prana.example` | HMIS connector |
| Dal View Super Speciality Hospital | Srinagar (Srinagar) | `dal-view@prana.example` | `dal-view.desk@prana.example` | HMIS connector |
| Zabarwan Trauma & Orthopaedic Centre | Srinagar (Srinagar) | `zabarwan@prana.example` | `zabarwan.desk@prana.example` | REST API |
| Hazratbal Children's Hospital | Srinagar (Srinagar) | `hazratbal-children@prana.example` | `hazratbal-children.desk@prana.example` | staff portal |
| Nishat Women & Maternity Hospital | Srinagar (Srinagar) | `nishat-maternity@prana.example` | `nishat-maternity.desk@prana.example` | staff portal |
| Jhelum Valley Multispeciality Hospital | Srinagar (Srinagar) | `jhelum-valley@prana.example` | `jhelum-valley.desk@prana.example` | staff portal |
| Shalimar Community Hospital | Srinagar (Srinagar) | `shalimar@prana.example` | `shalimar.desk@prana.example` | staff portal |
| Sindh Valley Hospital | Ganderbal (Ganderbal) | `sindh-valley@prana.example` | `sindh-valley.desk@prana.example` | staff portal |
| Sonamarg Mountain Aid Centre | Sonamarg (Ganderbal) | `sonamarg@prana.example` | `sonamarg.desk@prana.example` | staff portal |
| Karewa Hospital | Budgam (Budgam) | `karewa@prana.example` | `karewa.desk@prana.example` | staff portal |
| Charar-e-Sharif Health Centre | Charar-e-Sharif (Budgam) | `charar@prana.example` | `charar.desk@prana.example` | staff portal |
| Lidder Valley Hospital | Anantnag (Anantnag) | `lidder-valley@prana.example` | `lidder-valley.desk@prana.example` | HMIS connector |
| Pahalgam Pilgrim Care Centre | Pahalgam (Anantnag) | `pahalgam@prana.example` | `pahalgam.desk@prana.example` | staff portal |
| Kokernag Health Centre | Kokernag (Anantnag) | `kokernag@prana.example` | `kokernag.desk@prana.example` | stopped reporting (shows as out of date) |
| Veshaw Valley Hospital | Kulgam (Kulgam) | `veshaw@prana.example` | `veshaw.desk@prana.example` | staff portal |
| Apple Valley Hospital | Shopian (Shopian) | `apple-valley@prana.example` | `apple-valley.desk@prana.example` | staff portal |
| Pampore Saffron City Hospital | Pampore (Pulwama) | `pampore@prana.example` | `pampore.desk@prana.example` | staff portal |
| Rajpora Road Hospital | Pulwama (Pulwama) | `rajpora@prana.example` | `rajpora.desk@prana.example` | staff portal |
| Tral Health Centre | Tral (Pulwama) | `tral@prana.example` | `tral.desk@prana.example` | staff portal |
| Jhelum Gate Hospital | Baramulla (Baramulla) | `jhelum-gate@prana.example` | `jhelum-gate.desk@prana.example` | REST API |
| Sopore Valley Hospital | Sopore (Baramulla) | `sopore@prana.example` | `sopore.desk@prana.example` | staff portal |
| Uri Frontier Health Centre | Uri (Baramulla) | `uri@prana.example` | `uri.desk@prana.example` | staff portal |
| Gulmarg Snow Care Clinic | Gulmarg (Baramulla) | `gulmarg@prana.example` | `gulmarg.desk@prana.example` | staff portal |
| Lolab Valley Hospital | Kupwara (Kupwara) | `lolab@prana.example` | `lolab.desk@prana.example` | staff portal |
| Handwara Health Centre | Handwara (Kupwara) | `handwara@prana.example` | `handwara.desk@prana.example` | staff portal |
| Wular Lake Hospital | Bandipora (Bandipora) | `wular@prana.example` | `wular.desk@prana.example` | staff portal |

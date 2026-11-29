# Prana AI reference integration agent

An **outbound-only** connector that a hospital's IT team can run next to its HMIS. It reads a scheduled
CSV export that the HMIS already produces, maps it to the Prana canonical resource schema and pushes it
with the hospital's scoped API key. Prana never connects into the hospital network or database.

* Standard-library Python 3.9+; no installation step.
* Reads only the mapped columns (no patient data).
* Deterministic event ids + `Idempotency-Key` ⇒ safe retries; failed batches are spooled and retried.

```bash
cp agent.example.json agent.json      # edit the export path and column/ward mapping
export PRANA_API_KEY=prk_...          # created in Hospital portal → Integrations (scope resources:write)
python prana_agent.py --config agent.json --once   # test a single sync
python prana_agent.py --config agent.json          # run every interval_seconds
```

Run it as a Windows scheduled task or a systemd service. Deploying it at a hospital requires that
hospital's written authorisation and a data-sharing agreement; it is a reference implementation and has
not been certified against any specific HMIS product.

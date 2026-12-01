#!/usr/bin/env sh
# Rebuild the SYNTHETIC demo network from scratch (development only), then keep it live.
#   sh scripts/demo_reset.sh
# Removes ALL users, hospitals, requests and visits (refuses if a real hospital or staff account exists), then seeds
# about 50 fictional hospitals with history. Catalogues, the OpenStreetMap directory and the audit log are kept.
set -eu
cd "$(dirname "$0")/.."
echo "Stopping the worker (so the live simulator does not run during the reseed)..."
docker compose stop prana-worker >/dev/null
status=0
docker compose exec -T prana-backend python -m prana.cli seed-demo --fresh || status=$?
echo "Starting the worker again..."
docker compose start prana-worker >/dev/null
[ "$status" -eq 0 ] && echo "Done. Open http://localhost:3000"
exit "$status"

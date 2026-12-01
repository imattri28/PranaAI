# Rebuild the SYNTHETIC demo network from scratch (development only), then keep it live.
#   powershell -ExecutionPolicy Bypass -File scripts/demo-reset.ps1
# Removes ALL users, hospitals, requests and visits (refuses if a real hospital or staff account exists), then seeds
# about 50 fictional hospitals with history. Catalogues, the OpenStreetMap directory and the audit log are kept.
# Run it shortly before a demonstration so "today" in the data is today.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
Write-Host "Stopping the worker (so the live simulator does not run during the reseed)..."
docker compose stop prana-worker | Out-Null
try {
    docker compose exec -T prana-backend python -m prana.cli seed-demo --fresh
    if ($LASTEXITCODE -ne 0) { throw "seed-demo failed" }
}
finally {
    Write-Host "Starting the worker again..."
    docker compose start prana-worker | Out-Null
}
Write-Host "Done. Open http://localhost:3000"

#!/usr/bin/env sh
# Logical backup of the Prana PostgreSQL database (custom format, compressed).
# Usage: scripts/backup_db.sh [output_dir]       (uses the compose "postgres" service)
set -eu
OUT_DIR="${1:-./backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$OUT_DIR"
FILE="$OUT_DIR/prana-$STAMP.dump"
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-prana}" -d "${POSTGRES_DB:-prana}" -Fc --no-owner > "$FILE"
# Verify the archive is readable before declaring success.
docker compose exec -T postgres pg_restore --list < "$FILE" > /dev/null
echo "Backup written: $FILE ($(wc -c < "$FILE") bytes)"

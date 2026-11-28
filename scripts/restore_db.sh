#!/usr/bin/env sh
# Restore a backup into a NEW database and verify it, without touching the live one.
# Usage: scripts/restore_db.sh backups/prana-YYYYmmddTHHMMSSZ.dump [target_db]
set -eu
FILE="$1"
TARGET="${2:-prana_restore_check}"
U="${POSTGRES_USER:-prana}"
docker compose exec -T postgres psql -U "$U" -d postgres -c "DROP DATABASE IF EXISTS \"$TARGET\";" -c "CREATE DATABASE \"$TARGET\";"
docker compose exec -T postgres pg_restore -U "$U" -d "$TARGET" --no-owner < "$FILE"
docker compose exec -T postgres psql -U "$U" -d "$TARGET" -tAc \
  "SELECT 'hospitals=' || count(*) FROM hospitals UNION ALL SELECT 'audit_logs=' || count(*) FROM audit_logs UNION ALL SELECT 'migration=' || version_num FROM alembic_version;"
echo "Restored into database '$TARGET'. Point DATABASE_URL at it only after verifying the counts above."

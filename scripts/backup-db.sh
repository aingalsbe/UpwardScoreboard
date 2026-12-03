#!/usr/bin/env bash
# Repeatable PostgreSQL backup for UpwardScoreboard (Docker Compose or direct pg_dump).
# Usage: ./scripts/backup-db.sh [output_dir]
# Keeps the last 30 backups automatically.
set -euo pipefail

OUT_DIR="${1:-./backups}"
KEEP="${BACKUP_KEEP:-30}"
mkdir -p "$OUT_DIR"

STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="$OUT_DIR/upward-scoreboard-$STAMP.sql.gz"

if [[ -n "${DATABASE_URL:-}" ]] && command -v pg_dump >/dev/null 2>&1; then
  echo "Dumping from DATABASE_URL -> $FILE"
  pg_dump --no-owner --no-privileges "$DATABASE_URL" | gzip -c > "$FILE"
else
  DB_SERVICE="${DB_SERVICE:-db}"
  DB_USER="${POSTGRES_USER:-scoreboard}"
  DB_NAME="${POSTGRES_DB:-scoreboard}"
  echo "Dumping from docker compose service '$DB_SERVICE' ($DB_NAME) -> $FILE"
  docker compose exec -T "$DB_SERVICE" pg_dump -U "$DB_USER" --no-owner --no-privileges "$DB_NAME" | gzip -c > "$FILE"
fi

if [[ ! -s "$FILE" ]]; then
  rm -f "$FILE"
  echo "ERROR: backup file was empty" >&2
  exit 1
fi

SIZE="$(du -h "$FILE" | cut -f1)"
echo "Backup complete: $FILE ($SIZE)"

# Prune older backups beyond $KEEP
ls -1t "$OUT_DIR"/upward-scoreboard-*.sql.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f

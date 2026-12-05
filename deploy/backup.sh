#!/usr/bin/env bash
#
# Backs up the two things that cannot be regenerated from each other:
#   - a custom-format pg_dump of the index, sessions and play history;
#   - the library tree (the payload).
#
# Usage, from deploy/ with the stack running:
#   ./backup.sh                 # writes backups/<UTC timestamp>/
#   BACKUP_DIR=/mnt/nas/berry ./backup.sh
#
# Restore (RUNBOOK §5): restore library.tar.gz into ./data, then
#   docker compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" < db.dump
# A library restore with an empty database is valid: run `cli rescan`.

set -euo pipefail

cd "$(dirname "$0")"
set -a
# shellcheck disable=SC1091
source .env
set +a

: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD missing from deploy/.env}"
: "${POSTGRES_USER:=berrydisco}"
: "${POSTGRES_DB:=berrydisco}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${BACKUP_DIR:-./backups}/${STAMP}"
mkdir -p "$OUT"

echo "==> pg_dump to $OUT/db.dump"
docker compose exec -T postgres \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner \
  > "$OUT/db.dump"

echo "==> library to $OUT/library.tar.gz"
tar -C ./data -czf "$OUT/library.tar.gz" library

echo "==> checksums"
(cd "$OUT" && sha256sum db.dump library.tar.gz > SHA256SUMS)

echo "Backup complete: $OUT"
echo "Copy it off this host; a backup on the same disk is a second copy of the failure."

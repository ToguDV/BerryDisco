#!/usr/bin/env bash
# Starts a disposable Postgres for integration tests on localhost:55432.
# CI uses a service container instead; this is the local convenience path.
set -euo pipefail

NAME="${TEST_DB_CONTAINER:-berrydisco-test-db}"
PORT="${TEST_DB_PORT:-55432}"
USER="${TEST_DB_USER:-berrydisco}"
PASSWORD="${TEST_DB_PASSWORD:-test}"
DB="${TEST_DB_NAME:-berrydisco_test}"

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" \
  -e POSTGRES_USER="$USER" -e POSTGRES_PASSWORD="$PASSWORD" -e POSTGRES_DB="$DB" \
  -p "127.0.0.1:${PORT}:5432" postgres:16-alpine >/dev/null

for _ in $(seq 1 30); do
  if docker exec "$NAME" pg_isready -U "$USER" -d "$DB" >/dev/null 2>&1; then
    echo "Postgres ready: postgres://${USER}:${PASSWORD}@127.0.0.1:${PORT}/${DB}"
    exit 0
  fi
  sleep 1
done

echo "Postgres did not become ready" >&2
exit 1

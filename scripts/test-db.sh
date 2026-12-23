#!/usr/bin/env bash
# Starts (or reuses) a disposable Postgres for integration tests on localhost:55432.
# CI uses a service container instead; this is the local convenience path.
# If a Postgres container already publishes the port — e.g. `berrydisco-dev-db` from
# `pnpm dev:desktop` — it is reused and this script only ensures the test database exists,
# instead of failing to bind the port.
set -euo pipefail

NAME="${TEST_DB_CONTAINER:-berrydisco-test-db}"
PORT="${TEST_DB_PORT:-55432}"
USER="${TEST_DB_USER:-berrydisco}"
PASSWORD="${TEST_DB_PASSWORD:-test}"
DB="${TEST_DB_NAME:-berrydisco_test}"

existing=$(docker ps --format '{{.Names}} {{.Ports}}' | awk -v p=":${PORT}->" 'index($0, p) { print $1; exit }')

if [ -n "$existing" ]; then
  if ! docker exec -e PGPASSWORD="$PASSWORD" "$existing" \
    psql -h 127.0.0.1 -U "$USER" -d postgres -tAc 'SELECT 1' >/dev/null 2>&1; then
    echo "Port ${PORT} is published by container '${existing}', but user '${USER}' with TEST_DB_PASSWORD cannot connect." >&2
    echo "Set TEST_DB_USER/TEST_DB_PASSWORD to that container's credentials, or stop it and re-run." >&2
    exit 1
  fi
  if ! docker exec -e PGPASSWORD="$PASSWORD" "$existing" \
    psql -h 127.0.0.1 -U "$USER" -d postgres -tAc \
    "SELECT 1 FROM pg_database WHERE datname = '${DB}'" | grep -q 1; then
    docker exec -e PGPASSWORD="$PASSWORD" "$existing" createdb -h 127.0.0.1 -U "$USER" "$DB"
  fi
  echo "Postgres ready (reused container ${existing}): postgres://${USER}:${PASSWORD}@127.0.0.1:${PORT}/${DB}"
  exit 0
fi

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

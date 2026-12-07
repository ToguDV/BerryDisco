#!/usr/bin/env bash
# One command to run a client against a working local stack.
#
#   pnpm dev:mobile     DB + migrations + API + worker, then Metro (Expo Go QR)
#   pnpm dev:desktop    the same stack, then Electron + Vite
#   pnpm dev:stack      only the backend; prints the URLs
#   pnpm dev:stop       stops the API and the worker this script started
#
# It is idempotent: an already-running Postgres, API or worker is reused, not restarted.
# The API and worker run detached with logs under /tmp/berrydisco-dev so Ctrl-C on Metro
# does not kill them and the next run starts in a second.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
STATE=${BERRYDISCO_DEV_STATE:-/tmp/berrydisco-dev}
cd "$ROOT"

log() { printf '\033[2m[dev]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[dev]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31m[dev]\033[0m %s\n' "$*" >&2; exit 1; }

getenv() { [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true; }

stop_stack() {
  for process in api worker; do
    file="$STATE/$process.pid"
    if [ -f "$file" ]; then
      pid=$(cat "$file")
      if kill -0 "$pid" 2>/dev/null; then
        # The process is a session leader (setsid), so signal the whole group.
        kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
        log "stopped $process"
      fi
      rm -f "$file"
    fi
  done
  # Anything started outside this script.
  pkill -f "[a]pps/api/src/server.ts" 2>/dev/null || true
  pkill -f "[a]pps/worker/src/worker.ts" 2>/dev/null || true
  exit 0
}

[ "${1:-}" = "stop" ] && { mkdir -p "$STATE"; stop_stack; }

[ -f .env ] || die "No .env. Run: cp .env.example .env  then fill JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD and DATABASE_URL."

DATABASE_URL=$(getenv DATABASE_URL)
DATABASE_URL=${DATABASE_URL:-postgres://berrydisco:test@127.0.0.1:55432/berrydisco_dev}
API_PORT=$(getenv PORT)
API_PORT=${API_PORT:-8080}
API_HOST=$(getenv HOST)
API_HOST=${API_HOST:-0.0.0.0}
ADMIN_EMAIL=$(getenv ADMIN_EMAIL)
ADMIN_PASSWORD=$(getenv ADMIN_PASSWORD)

read -r DB_USER DB_PASS DB_HOST DB_PORT DB_NAME <<<"$(node -e '
const url = new URL(process.argv[1]);
const parts = [
  decodeURIComponent(url.username),
  decodeURIComponent(url.password),
  url.hostname,
  url.port || "5432",
  url.pathname.replace(/^\//, ""),
];
console.log(parts.join(" "));
' "$DATABASE_URL")"
[ -n "$DB_NAME" ] || die "DATABASE_URL has no database name: $DATABASE_URL"

command -v docker >/dev/null || die "docker is required (the local Postgres runs in a container)."
docker info >/dev/null 2>&1 || die "the docker daemon is not running."

# --- 1. Postgres --------------------------------------------------------------
CONTAINER=$(docker ps --format '{{.Names}} {{.Ports}}' | awk -v port=":$DB_PORT->" 'index($0, port) { print $1; exit }')
if [ -z "$CONTAINER" ]; then
  log "starting Postgres on 127.0.0.1:$DB_PORT"
  docker run -d --name berrydisco-dev-db \
    -e POSTGRES_USER="$DB_USER" \
    -e POSTGRES_PASSWORD="$DB_PASS" \
    -e POSTGRES_DB="$DB_NAME" \
    -p "127.0.0.1:$DB_PORT:5432" \
    postgres:16-alpine >/dev/null
  CONTAINER=berrydisco-dev-db
  for _ in $(seq 1 40); do
    docker exec "$CONTAINER" pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1 && break
    sleep 1
  done
else
  log "Postgres already on :$DB_PORT ($CONTAINER)"
fi

EXISTS=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -tAc \
  "select 1 from pg_database where datname = '$DB_NAME'" 2>/dev/null || true)
if [ "$EXISTS" != "1" ]; then
  log "creating database $DB_NAME"
  docker exec "$CONTAINER" createdb -U "$DB_USER" "$DB_NAME"
fi

# --- 2. Migrations ------------------------------------------------------------
log "applying migrations"
pnpm db:migrate >/dev/null

# --- 3. API -------------------------------------------------------------------
health() { curl -fsS --max-time 2 "http://127.0.0.1:$API_PORT/api/v1/health" >/dev/null 2>&1; }

mkdir -p "$STATE"
if health; then
  log "API already up on :$API_PORT"
else
  if ss -ltn 2>/dev/null | grep -q ":$API_PORT "; then
    die "port $API_PORT is taken by something that is not BerryDisco. Stop it or change PORT in .env."
  fi
  log "starting API on :$API_PORT"
  setsid nohup pnpm start:api >"$STATE/api.log" 2>&1 </dev/null &
  echo $! >"$STATE/api.pid"
fi

# --- 4. Worker ----------------------------------------------------------------
if [ -f "$STATE/worker.pid" ] && kill -0 "$(cat "$STATE/worker.pid")" 2>/dev/null; then
  log "worker already running"
elif pgrep -f "[a]pps/worker/src/worker.ts" >/dev/null 2>&1; then
  log "worker already running (started outside this script)"
else
  log "starting worker"
  setsid nohup pnpm start:worker >"$STATE/worker.log" 2>&1 </dev/null &
  echo $! >"$STATE/worker.pid"
fi

for _ in $(seq 1 30); do health && break; sleep 1; done
health || { tail -20 "$STATE/api.log" 2>/dev/null; die "the API did not come up; see $STATE/api.log"; }

LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}')
log "backend    http://127.0.0.1:$API_PORT/api/v1"
[ -n "${LAN_IP:-}" ] && log "from phone http://$LAN_IP:$API_PORT"
log "logs       $STATE/api.log  $STATE/worker.log"
if [ "$API_HOST" != "0.0.0.0" ]; then
  warn "HOST=$API_HOST: the phone cannot reach the API. Set HOST=0.0.0.0 in .env and run pnpm dev:stop."
fi
[ -n "$ADMIN_EMAIL" ] && log "login      $ADMIN_EMAIL (password in .env)"

# --- 5. Client ----------------------------------------------------------------
case "${1:-stack}" in
  mobile)
    if [ ! -d apps/mobile/node_modules ]; then
      log "installing apps/mobile (separate workspace)"
      pnpm --dir apps/mobile install
    fi
    log "Metro: scan the QR with Expo Go, then Connect to http://${LAN_IP:-127.0.0.1}:$API_PORT"
    # Dev sign-in defaults: the app fills both forms and signs in on its own, once per launch
    # (`src/core/config/devDefaults.ts`). Expo inlines EXPO_PUBLIC_* at transform time, so
    # changing them needs a Metro restart; unset, the app behaves as if this feature did not exist.
    export EXPO_PUBLIC_BERRYDISCO_DEV_SERVER="http://${LAN_IP:-127.0.0.1}:$API_PORT"
    export EXPO_PUBLIC_BERRYDISCO_DEV_EMAIL="$ADMIN_EMAIL"
    export EXPO_PUBLIC_BERRYDISCO_DEV_PASSWORD="$ADMIN_PASSWORD"
    [ -n "$ADMIN_EMAIL" ] && log "autofill   $ADMIN_EMAIL on http://${LAN_IP:-127.0.0.1}:$API_PORT"
    exec pnpm --dir apps/mobile start
    ;;
  desktop)
    # Same defaults for the renderer (`src/renderer/src/lib/dev-credentials.ts`); Vite exposes
    # only VITE_-prefixed variables, and `electron-vite dev` is the only build where they apply.
    export VITE_BERRYDISCO_DEV_SERVER="http://127.0.0.1:$API_PORT"
    export VITE_BERRYDISCO_DEV_EMAIL="$ADMIN_EMAIL"
    export VITE_BERRYDISCO_DEV_PASSWORD="$ADMIN_PASSWORD"
    [ -n "$ADMIN_EMAIL" ] && log "autofill   $ADMIN_EMAIL on http://127.0.0.1:$API_PORT"
    log "Electron + Vite"
    exec pnpm --filter @berrydisco/desktop dev
    ;;
  stack)
    log "backend only; pnpm dev:stop when you are done"
    ;;
  *)
    die "usage: dev-stack.sh [mobile|desktop|stack|stop]"
    ;;
esac

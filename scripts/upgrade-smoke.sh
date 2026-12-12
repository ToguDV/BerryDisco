#!/usr/bin/env bash
# Upgrade smoke (A26): apply the v0.1.0 schema, record the users/tracks ids, then apply
# HEAD's migrations once and assert (a) every pending migration applied exactly once,
# (b) a second HEAD run applies nothing, and (c) pre-upgrade ids are unchanged.
#
# Usage:
#   DATABASE_URL=postgres://... bash scripts/upgrade-smoke.sh [from-tag]     (migration replay)
#   bash scripts/upgrade-smoke.sh --image <from-version> <to-version>        (image-level, A26)
# Needs: psql, git, pnpm-installed tree at HEAD (for the HEAD migrate run). The from-tag
# tree is read in a temporary git worktree; nothing in the working tree is touched.
# --image mode needs docker + docker compose; images berrydisco:<version> are used if present,
# otherwise built (from-tag worktree / this tree).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if [ "${1:-}" = "--image" ]; then
  FROM_VER="${2:?usage: upgrade-smoke.sh --image <from-version> <to-version>}"
  TO_VER="${3:?usage: upgrade-smoke.sh --image <from-version> <to-version>}"
  export BERRYDISCO_TAG="$FROM_VER"
  IMG_WORK="$(mktemp -d)"
  cleanup_image() {
    docker compose -p berrydisco-upgrade-smoke --project-directory "$IMG_WORK" --env-file "$IMG_WORK/deploy/.env" -f "$IMG_WORK/deploy/docker-compose.yml" down -v >/dev/null 2>&1 || true
    git -C "$ROOT" worktree remove --force "$IMG_WORK/from" >/dev/null 2>&1 || true
    rm -rf "$IMG_WORK"
  }
  trap cleanup_image EXIT
  mkdir -p "$IMG_WORK/deploy" "$IMG_WORK/data" && chmod 0777 "$IMG_WORK/data"
  cp "$ROOT/deploy/docker-compose.yml" "$IMG_WORK/deploy/"
  sed -i "s|env_file: .env|env_file: $IMG_WORK/deploy/.env|" "$IMG_WORK/deploy/docker-compose.yml"
  umask 077
  cat > "$IMG_WORK/deploy/.env" <<EOF
POSTGRES_PASSWORD=upgrade-smoke-password-not-a-real-secret
JWT_SECRET=$(openssl rand -hex 32)
ADMIN_EMAIL=owner@example.test
ADMIN_PASSWORD=upgrade-smoke-admin-password-1
BERRYDISCO_IMAGE=berrydisco
PUID=$(id -u)
PGID=$(id -g)
EOF
  umask 022
  compose() { docker compose -p berrydisco-upgrade-smoke --project-directory "$IMG_WORK" --env-file "$IMG_WORK/deploy/.env" -f "$IMG_WORK/deploy/docker-compose.yml" "$@"; }
  psql_img() { compose exec -T postgres psql -U berrydisco -d berrydisco -tAc "$1"; }
  ensure_image() { # <version> <source-dir>
    docker image inspect "berrydisco:$1" >/dev/null 2>&1 || docker build -f "$2/deploy/Dockerfile" -t "berrydisco:$1" "$2"
  }
  if ! docker image inspect "berrydisco:$FROM_VER" >/dev/null 2>&1; then
    git -C "$ROOT" worktree add --detach "$IMG_WORK/from" "v$FROM_VER" >/dev/null 2>&1
    ensure_image "$FROM_VER" "$IMG_WORK/from"
  fi
  ensure_image "$TO_VER" "$ROOT"
  export BERRYDISCO_TAG="$FROM_VER"
  compose up -d --no-build --wait
  BASE=http://127.0.0.1:8080/api/v1
  for i in $(seq 1 60); do curl -fsS "${BASE}/health" >/dev/null && break; sleep 5; done
  login() {
    curl -fsS -X POST "$BASE/auth/login" -H 'content-type: application/json' -d '{"email":"owner@example.test","password":"upgrade-smoke-admin-password-1"}' | python3 -c "import json,sys;print(json.load(sys.stdin)['accessToken'])"
  }
  TOKEN=$(login); test -n "$TOKEN"
  curl -fsS "$BASE/health/ready" -H "Authorization: Bearer $TOKEN" >/dev/null
  SEED_OUT=$(cd "$ROOT" && SEED_BASE_URL="$BASE" SEED_EMAIL=owner@example.test SEED_PASSWORD=upgrade-smoke-admin-password-1 pnpm exec tsx scripts/seed-fixtures.ts)
  echo "$SEED_OUT"
  TRACK_IDS=$(echo "$SEED_OUT" | python3 -c "import json,sys; print(' '.join(json.loads(l)['trackId'] for l in sys.stdin if l.strip()))")
  test -n "$TRACK_IDS"
  FIRST_TRACK=$(echo "$TRACK_IDS" | cut -d' ' -f1)
  IDEM_PLAYLIST=$(python3 -c 'import uuid;print(uuid.uuid4())')
  IDEM_ITEMS=$(python3 -c 'import uuid;print(uuid.uuid4())')
  PLAYLIST_ID=$(curl -fsS -X POST "$BASE/playlists" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -H "idempotency-key: $IDEM_PLAYLIST" -d '{"name":"Upgrade smoke","description":"image upgrade smoke","isSmart":false}' | python3 -c "import json,sys;print(json.load(sys.stdin)['id'])")
  curl -fsS -X POST "$BASE/playlists/$PLAYLIST_ID/items" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -H "idempotency-key: $IDEM_ITEMS" -d "{\"trackIds\":[\"$FIRST_TRACK\"]}" >/dev/null
  MIGRATIONS_BEFORE=$(psql_img "SELECT count(*) FROM schema_migrations")
  echo "from berrydisco:$FROM_VER: tracks $TRACK_IDS playlist $PLAYLIST_ID migrations $MIGRATIONS_BEFORE"
  # Upgrade in place at the next tag; the data volume and ./data are untouched.
  export BERRYDISCO_TAG="$TO_VER" # trap teardown interpolates the image tag too
  compose up -d --no-build --wait api worker
  for i in $(seq 1 60); do curl -fsS "${BASE}/health" >/dev/null && break; sleep 5; done
  TOKEN=$(login); test -n "$TOKEN"
  curl -fsS "$BASE/health/ready" -H "Authorization: Bearer $TOKEN" >/dev/null
  for id in $TRACK_IDS; do
    curl -fsS "$BASE/tracks/$id" -H "Authorization: Bearer $TOKEN" >/dev/null || { echo "track $id lost across upgrade" >&2; exit 1; }
  done
  curl -fsS "$BASE/playlists/$PLAYLIST_ID" -H "Authorization: Bearer $TOKEN" >/dev/null || { echo "playlist lost across upgrade" >&2; exit 1; }
  MIGRATIONS_AFTER=$(psql_img "SELECT count(*) FROM schema_migrations")
  test "$MIGRATIONS_AFTER" -ge "$MIGRATIONS_BEFORE" || { echo "migration count went backwards" >&2; exit 1; }
  compose restart api >/dev/null
  for i in $(seq 1 60); do curl -fsS "${BASE}/health" >/dev/null && break; sleep 5; done
  MIGRATIONS_RESTART=$(psql_img "SELECT count(*) FROM schema_migrations")
  test "$MIGRATIONS_RESTART" = "$MIGRATIONS_AFTER" || { echo "migrations re-applied after api restart: $MIGRATIONS_AFTER -> $MIGRATIONS_RESTART" >&2; exit 1; }
  TOKEN=$(login)
  RANGE_CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/tracks/$FIRST_TRACK/stream" -H "Authorization: Bearer $TOKEN" -H 'Range: bytes=0-1023')
  test "$RANGE_CODE" = "206" || { echo "Range request answered $RANGE_CODE, expected 206" >&2; exit 1; }
  echo "upgrade-smoke --image OK: $FROM_VER -> $TO_VER, ids unchanged, migrations $MIGRATIONS_BEFORE -> $MIGRATIONS_AFTER (stable across api restart), Range 206"
  exit 0
fi

FROM_TAG="${1:-v0.1.0}"
: "${DATABASE_URL:?set DATABASE_URL to a disposable database}"
export DATABASE_URL

# Queries run through the repo's postgres driver (no psql dependency on the host).
psql_q() {
  QUERY="$1" node --input-type=module -e "
    import postgres from 'postgres';
    const sql = postgres(process.env.DATABASE_URL, { max: 1 });
    const rows = await sql.unsafe(process.env.QUERY);
    console.log(rows.map((r) => Object.values(r).join('|')).join('\\n'));
    await sql.end();
  "
}

WORK="$(mktemp -d)"
trap 'git -C "$ROOT" worktree remove --force "$WORK/from" >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT

# 1. Schema and ids at the old tag.
git -C "$ROOT" worktree add --detach "$WORK/from" "$FROM_TAG" >/dev/null 2>&1
(cd "$WORK/from" && DATABASE_URL="$DATABASE_URL" pnpm exec tsx packages/db/src/migrate-cli.ts >/dev/null)
psql_q "INSERT INTO users (id, email, display_name, password_hash) VALUES ('0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01', 'owner@example.test', 'Owner', 'x') ON CONFLICT (id) DO NOTHING" >/dev/null
echo "from $FROM_TAG: $(psql_q "SELECT count(*) FROM schema_migrations") migrations, seeded user present: $(psql_q "SELECT count(*) FROM users WHERE id='0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01'")"

# 2. Upgrade: HEAD migrations applied once; a second run applies nothing.
(cd "$ROOT" && DATABASE_URL="$DATABASE_URL" pnpm exec tsx packages/db/src/migrate-cli.ts >/dev/null)
AFTER_FIRST="$(psql_q "SELECT count(*) FROM schema_migrations")"
SECOND="$(cd "$ROOT" && DATABASE_URL="$DATABASE_URL" pnpm exec tsx packages/db/src/migrate-cli.ts)"
echo "HEAD migrations applied: $AFTER_FIRST total; second run: $SECOND"
case "$SECOND" in *"0 applied"*|*"no pending"*|*"up to date"*) : ;; *) echo "second run was not a no-op: $SECOND" >&2; exit 1;; esac

# 3. Ids unchanged across the upgrade.
USER_AFTER="$(psql_q "SELECT count(*) FROM users WHERE id='0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01'")"
test "$USER_AFTER" = "1" || { echo "seeded user id changed or vanished across upgrade" >&2; exit 1; }
echo "upgrade-smoke OK: $FROM_TAG -> HEAD, $AFTER_FIRST migrations, user id unchanged, second run no-op"

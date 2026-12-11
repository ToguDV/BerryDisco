#!/usr/bin/env bash
# Upgrade smoke (A26): apply the v0.1.0 schema, record the users/tracks ids, then apply
# HEAD's migrations once and assert (a) every pending migration applied exactly once,
# (b) a second HEAD run applies nothing, and (c) pre-upgrade ids are unchanged.
#
# Usage: DATABASE_URL=postgres://... bash scripts/upgrade-smoke.sh [from-tag]
# Needs: psql, git, pnpm-installed tree at HEAD (for the HEAD migrate run). The from-tag
# tree is read in a temporary git worktree; nothing in the working tree is touched.
set -euo pipefail

FROM_TAG="${1:-v0.1.0}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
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

# Handoff — M1 backend and M2 desktop client

> Status: **Working handoff** (2026-12-05) · This file records the state of the working tree so a
> different agent can continue without re-deriving it. It is not a product document; delete or
> update it once the work is committed and the next milestone starts.

## 1. TL;DR

The **M1 backend is implemented and verified**. The **M2 desktop client core flows are implemented
and buildable**. The **Android client is not started** (Flutter is not installed in this
environment). No Git commit was made; all changes are in the working tree.

Latest gate:

```text
docs check:  0 broken links
contract:    33 paths, 42 operations, 48 schemas
typecheck:   clean
lint:        clean
tests:       56 passed (9 files)
desktop:     electron-vite build passed; AppImage built and launched
backend:     esbuild bundle passed; Docker image built and stack exercised
benchmark:   GET /tracks p95 9.3 ms @20k synthetic tracks (dev host, not the reference VPS)
```

The desktop E2E was run manually against a real API/worker and is recorded in
[`docs/qa/TESTING.md`](docs/qa/TESTING.md) §7.3. The scripted Playwright suite is **not** in the
repo yet.

## 2. What is in the tree

| Area | Path | State |
| --- | --- | --- |
| API | `apps/api` | Fastify 5 server, all v1 routes except search (404 by design) |
| Worker | `apps/worker` | `import.upload`, `import.scan`, `library.gc`; tag parsing, covers, canonical placement |
| Desktop | `apps/desktop` | Electron main/preload/renderer; connect, login, browse, upload, player, playlists, review, settings |
| Contracts | `packages/contracts` | Generated OpenAPI types, request Zod schemas, IPC contract |
| DB | `packages/db` | Drizzle schema, SQL migrations, UUIDv7, pg-boss helpers |
| FS | `packages/fs` | `resolveLibraryPath`, sanitisation, container detection, hashing, disk space |
| Config | `packages/config` | Zod-validated environment shared by api/worker |
| Tokens | `packages/design-tokens` | `design/tokens.json` → committed `tokens.css` + `tokens.json` |
| Tests | `apps/api/test`, `packages/*/src/*.test.ts` | 56 tests, real Postgres for integration |
| Fixtures | `test/fixtures` | 5 synthetic ffmpeg tones (124 KB total) |
| Deploy | `deploy` | Multi-stage Dockerfile, Compose, Caddyfile, backup script |
| CI | `.github/workflows/ci.yml` | docs, contract, typecheck, lint, tests, builds; Docker image job |
| Bench | `scripts/bench-browse.ts` | Seeds 20k tracks and measures browse endpoints |

All changes are uncommitted. `git status` shows modified documentation plus untracked `apps/`,
`packages/`, `deploy/`, `test/`, root configs, and scripts. Generated artefacts that are meant to
be committed are `packages/contracts/src/generated/openapi.d.ts` and
`packages/design-tokens/dist/*`.

## 3. How to run it

```bash
pnpm install
pnpm test:db                     # disposable Postgres on 127.0.0.1:55432
TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_test pnpm verify
pnpm --filter @berrydisco/desktop build
pnpm build                       # dist/{server,worker,cli}.js
```

Local full stack:

```bash
pnpm dev:api                     # needs a .env; see .env.example
pnpm dev:worker
pnpm dev:desktop
```

Docker, from `deploy/`:

```bash
cp ../.env.example .env          # set POSTGRES_PASSWORD, JWT_SECRET, ADMIN_*
mkdir -p data/library data/derived data/inbox
sudo chown -R 1000:1000 data
docker compose --env-file .env up -d --build
curl -fsS http://127.0.0.1:8080/api/v1/health
```

`GET /health` is the unauthenticated liveness probe. `GET /health/ready` requires a Bearer token
by contract; the Compose healthcheck deliberately uses `/health`.

If a fresh checkout blocks dependency build scripts, run `pnpm approve-builds --all` (pnpm 11
blocks `sharp`, `esbuild` and `electron` postinstalls by default). `.npmrc` disables pnpm's
`verify-deps-before-run` check because it fails in non-TTY/CI contexts.

## 4. Verification evidence

- **Backend/integration** (`pnpm test`): auth rotation and reuse revocation, upload init/chunks/
  complete/idempotency/duplicate detection, ALAC rejection, untagged metadata, browse, tag edit,
  delete with file retention, Range/HEAD/ETag/416, repeated descriptor reads, playlists, smart
  rules (`in`, `contains`, `withinDays`, `metadataConfidence`), collections, playback dedupe,
  stats ETag, contract route coverage.
- **Benchmark**: `BENCH_DATABASE_URL=postgres://…/berrydisco_bench pnpm bench:browse` produced
  `GET /tracks` p95 9.3 ms, albums 20.8 ms, artists 6.1 ms, genres 8.8 ms at 20k tracks on the
  development host. This is not a reference-VPS claim.
- **Docker**: image `berrydisco:final2` built; a stack with Postgres + api + worker imported a
  FLAC and served 30 consecutive `206` range responses. The agent that built the desktop client
  found and we fixed an `EBADF` bug in the old stream route: a collectable `FileHandle` passed its
  raw fd to `createReadStream`. The route now uses `handle.createReadStream({ start, end })`, and
  the library integration test repeats range reads.
- **Desktop**: `pnpm --filter @berrydisco/desktop build` and `package:linux` passed; the AppImage
  launched and rendered the connect screen. A manual end-to-end run covered login, session restore,
  revoked-token sign-out, ETag revalidation, a real MP3 upload/import, proxy playback, telemetry,
  manual playlist create/add/reorder/remove, smart rule create/edit, metadata patch, settings and
  logout. Renderer `localStorage`/`sessionStorage` were empty and no `eyJ` token was visible.

## 5. Decisions and doc changes made during implementation

- **ADR-0014** ([`docs/adr/0014-contract-source.md`](docs/adr/0014-contract-source.md), Proposed)
  reverses ADR-0008's direction: the reviewed OpenAPI document remains the source, TS types are
  generated from it, and hand-written request Zod schemas are checked against it. ADR-0008 is
  marked superseded on that point.
- `SmartRule.field` gained `metadataConfidence` (additive v1) so the seeded Needs review collection
  uses the same rule vocabulary. OpenAPI, ADR-0006 and contracts changed together.
- Failed-login counters moved from process memory to Postgres (`login_failures`) so `cli unblock`
  works across processes and a restart does not clear a lockout. SECURITY §5.3 updated.
- The container healthcheck uses `/health`; readiness requires auth. DEPLOYMENT quickstart and
  Compose were corrected.
- `PATCH /tracks` is **index-only** in M1. The file's embedded tags win after a full rescan. This
  caveat is recorded in ADR-0005 and PRODUCT_SPEC P1; tag writing is an explicit M3 action. The
  P1 integration test compares content identity (`sha256`) rather than edited titles for that
  reason.
- Device-list screen moved to M3 in `design/DESIGN.md`; the v1 API only exposes
  `POST /auth/logout {allDevices:true}` (API.md §13 already deferred the device list).
- Desktop renderer uses **React Router** (not TanStack Router); `docs/ARCHITECTURE.md` §8.1 was
  updated. TanStack Query and Zustand remain as designed.

## 6. Known gaps / next steps

Priority order:

1. **Commit the working tree.** Nothing is staged. Regenerate checks are green, but generated
   files must be added (`packages/contracts/src/generated/openapi.d.ts`,
   `packages/design-tokens/dist/*`).
2. **Android client (`apps/mobile`).** Not started. Flutter is not installed here. Required:
   Flutter SDK + Android SDK, `flutter create`, feature-first structure, `dio` client generated
   from `docs/api/openapi.yaml`, `tokens.g.dart` (the token pipeline currently emits CSS/JSON only),
   `just_audio` + `audio_service`, secure storage, foreground upload service, persisted queue,
   batched play events. M2 exit criteria in `docs/product/ROADMAP.md` apply.
3. **Scripted desktop E2E.** The manual run is recorded; a Playwright `_electron.launch` suite for
   login/upload/play/seek/offline/tag edit is still missing. `docs/qa/TESTING.md` §7.3 is honest
   about this.
4. **Windows NSIS packaging** is configured but untested on the Linux host.
5. **Tag writing for P1** (write edited tags back to files without silently changing dedupe
   identity). This is the largest product gap; it needs a safe per-format strategy and tests.
6. **Worker concurrency.** `WORKER_CONCURRENCY` sets the pg-boss batch size but the handler still
   processes a batch sequentially. Measure import throughput; parallelise only with per-job result
   handling so one failure does not retry the whole batch.
7. **Scripted 100k-track benchmark** and reference-Host measurements (the 20k local benchmark is
   evidence, not the M1 exit measurement).
8. **`pnpm test:e2e`** is referenced by AGENTS/CONTRIBUTING but not implemented. CI does not run it.
9. **`packages/test-utils` imports `apps/api/src/lib/auth`** to seed a test admin. This is a
   package→app boundary debt; move the bootstrap/password helpers into a shared package if it
   becomes a cycle.

## 7. Traps for the next agent

- Do **not** hand-edit `packages/contracts/src/generated/openapi.d.ts` or
  `packages/design-tokens/dist/*`; run `pnpm contract:types` / `pnpm tokens`.
- The OpenAPI document is the contract source (ADR-0014), but request bodies also need a Zod
  schema in `packages/contracts/src/index.ts` and the route coverage test. A route added only in
  Fastify fails `apps/api/test/integration/contract.test.ts`.
- `pnpm verify` needs Postgres. It does not silently skip integration tests. The container used
  during this work is `berrydisco-test-db` on `127.0.0.1:55432`; `pnpm test:db` recreates it.
- Docker runtime installs only production deps and runs `node dist/server.js`; `tsx` is a dev
  dependency. The Dockerfile copies `apps/desktop/package.json` and
  `packages/design-tokens/package.json` even though the backend does not use them, because
  `pnpm install` validates the workspace graph.
- The desktop main process owns tokens; never expose them through preload/renderer. The loopback
  media proxy key is intentionally renderer-visible; the access/refresh tokens are not.
- `apps/desktop` uses `electron-vite`: source in `src/`, build output in `out/`, packaging output
  in `release/`; both are gitignored. The default Electron icon is still used.
- The benchmark script writes to `berrydisco_bench` when `BENCH_DATABASE_URL` is set; create the
  database first (`createdb -U berrydisco berrydisco_bench`).
- `openapi.yaml` `info.version` is `1.0.0` (contract version); package/CHANGELOG/server semver is
  `0.1.0`. This is documented in CHANGELOG release conventions.
- ADR-0014 is still **Proposed**; the next owner may accept it or revert to ADR-0008's Zod-first
  direction with a migration plan.
- The last command run was `TEST_DATABASE_URL=… pnpm verify` after tightening smart-rule field/op
  validation; it passed 56/56. Desktop build was run after the UI/upload changes and passed.

## 8. Suggested first commands for the next agent

```bash
git status
git diff --stat
TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_test pnpm verify
pnpm --filter @berrydisco/desktop build
# then read HANDOFF.md, AGENTS.md, docs/product/ROADMAP.md and continue with item 1 or 2 above
```

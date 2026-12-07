# Handoff — M1 backend and M2 clients

> Status: **Working handoff** (2026-12-06) · Records the state of the tree so a different agent can
> continue without re-deriving it. Not a product document: delete or replace it when the next
> milestone starts.

## 1. TL;DR

**M1 (backend) and M2 (desktop + Android) are implemented, committed and verified on this host.**
The working tree is clean except for this file. Latest full gate, run after the last commit:

```text
pnpm verify        0 warnings, 330 links; 33 paths / 42 operations / 48 schemas;
                   304 tests in 37 files; typecheck + lint clean;
                   contract types and token artefacts regenerate with no diff
desktop E2E        9/9 Playwright specs against the packaged app (~27 s)
mobile             51 Jest suites, tsc clean, 17-screen design gate green,
                   4 Android mockup reference frames captured, generated artefacts in sync,
                   merged-manifest gate blocking in CI (`manifest` job)
pnpm build         dist/{server,worker,cli}.js
```

M2 exit criteria that are **not** met and cannot be met here are listed in §6; the honest ones are
the 30-day dogfood, the reference-VPS timings, and everything that needs a physical phone.

## 2. What is in the tree

| Area | Path | State |
| --- | --- | --- |
| API | `apps/api` (32 files) | Fastify 5. Auth, library reads, `PATCH /tracks` with tag write-back, uploads, import status, Range streaming, playlists + smart collections, `/playback/events`, `/health`, `/health/ready`, `/server/{info,stats}`. Search is 404 by design (M3). |
| Worker | `apps/worker` (14 files) | `import.upload`, `import.scan`, `tags.write`, `library.gc`; batch handler with per-job results and a 1 s stale-tag reaper; tag writers for ID3v2.3/2.4, FLAC and non-fragmented MP4. |
| Desktop | `apps/desktop` (55 files) | Electron 45 + React 19. `app://berrydisco` protocol, sandbox, single-sourced CSP, token custody in main (`safeStorage`), upload engine, browser, player, playlists, review, settings. |
| Mobile | `apps/mobile` (Expo SDK 58 / React Native 0.88) | expo-router routes, generated contract types (`schema.g.ts`) and tokens (`tokens.g.ts`), TanStack Query + Zustand, auth with single-flight rotation and the access token in memory, library browsing + covers, `expo-audio` player with per-source bearer headers, playlists + smart rules, `expo-sqlite` upload queue with resume, batched telemetry (10 events / 30 s), Playwright design gate on the web export. |
| Contracts | `packages/contracts` | `docs/api/openapi.yaml` is the source (ADR-0014); `openapi.d.ts` generated; request Zod schemas checked against the document. |
| DB | `packages/db` | Drizzle schema, migrations 0001–0005, UUIDv7, pg-boss helpers, `track_content_hashes`. |
| FS | `packages/fs` | Path resolution, sanitisation, codec detection, hashing, disk space, typed `PathRejected`. |
| Tokens | `packages/design-tokens` | `design/tokens.json` → `tokens.css`, `tokens.json`, `apps/mobile/src/design/tokens.g.ts`. |
| Tests | `apps/api/test`, `apps/worker/test`, `packages/*/src/*.test.ts`, `apps/mobile/src/**/*.test.ts(x)`, `apps/mobile/e2e`, `apps/desktop/e2e` | 304 Vitest, 53 Jest suites, 9 desktop Playwright + 18 design-gate Playwright tests (17 screens and the reference-frame capture), including the 87-case security suite in `apps/api/test/security/`. |
| Deploy | `deploy`, `.github/workflows/ci.yml` | Multi-stage image, Compose, Caddy TLS profile, backup script; CI: `changes`, `verify`, `image`, `desktop-e2e`, `mobile`, `manifest`, `apk`, `apk-release`. |

ADRs 0001–0018. 0018 (React Native client) supersedes 0016 (Dart client generation) and records
why the Android client moved off Flutter; 0014 (contract source) and 0015 (tag write-back) were
accepted during this work. 0001 carries the no-task-runner amendment and 0007 a "what the clients
actually ship" amendment; 0008 is superseded by 0014, not amended. Read the ADR, not this line,
before relying on any of them.

## 3. How to run it

```bash
pnpm install
pnpm test:db                        # disposable Postgres on 127.0.0.1:55432
TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_test pnpm verify
DISPLAY=:0 pnpm test:e2e:desktop    # packages the app, owns its own stack on :18080
pnpm --filter @berrydisco/desktop build
pnpm build
```

Android (React Native / Expo; there is **no emulator** and this host cannot afford one). The app
is its own pnpm workspace with a hoisted `node_modules`, so it is installed separately:

```bash
cd apps/mobile && pnpm install
pnpm typecheck                               # tsc --noEmit
pnpm exec jest --ci --runInBand              # jest-expo, 53 suites / 743 cases
pnpm test:e2e:design                         # export + 17 screenshots + 4 mockup frames
pnpm exec expo prebuild --platform android --no-install
(cd android && ./gradlew :app:processDebugManifest --no-daemon) && pnpm check:manifest
```

The native APK build needs JDK 21 and `~/Android/Sdk`; it is a CI job, not the local gate.

Docker, from `deploy/`: copy `../.env.example` to `.env`, set `POSTGRES_PASSWORD`, `JWT_SECRET`
(≥32 bytes), `ADMIN_*`, then `docker compose --env-file .env up -d --build`. `GET /health` is the
unauthenticated probe; `/health/ready` requires a bearer token by contract.

If a fresh checkout blocks dependency build scripts: `pnpm approve-builds --all` (pnpm 11 blocks
`sharp`, `esbuild`, `electron`). `.npmrc` disables `verify-deps-before-run` for non-TTY contexts.

## 4. Verification evidence (measured, not claimed)

- **`pnpm verify`** — the chain is now `docs:check && contract:check && typecheck && lint && test`
  **plus** the two artefact diffs (`contract:types`, `tokens`), so a stale generated file fails the
  local gate as well as CI. 304 tests / 37 files, including 87 security cases
  (`apps/api/test/security/`) covering token forgery, rotation/reuse, lockout, upload caps and
  traversal, Range abuse, path containment, idempotency, CORS, log redaction and a 39-route
  auth sweep.
- **Desktop E2E** — `pnpm test:e2e:desktop` runs 9 specs against `electron-builder --dir` output:
  `login`, `upload` (byte-identical duplicate), `play`, `seek` (Range), `offline`, `tag-edit`
  (path unchanged, embedded tags equal the index, `tagWriteStatus` polled to settled) and
  `hardening` (app origin, CSP parity, navigation denial, no `openExternal` for a foreign URL).
- **Worker concurrency** — `JOBS=24 CONCURRENCY=1,2,4 pnpm exec tsx scripts/bench-import.ts`:
  ~42 → ~90 imports/s, p95 per job flat (~34 ms), pool never saturated at N≤4.
- **Tag write-back** — 20 tests (11 integration, 9 writer): pending → written, dedupe across
  re-imports via `track_content_hashes`, `unsupported` containers reported, read-only file, crash
  adoption, rescan keeps the edit.
- **Mobile** — 48 Jest suites: upload engine, queue contract and the resume-after-kill audit, the
  controller that drains the queue, telemetry batching, the player state machine and its lock-screen
  registration, playlist reorder rollback, smart-rule validation, failure copy, covers, auth
  refresh, the i18n table, and the screens; `tsc` clean, and the 17-screen design gate green (17
  PNGs plus the four mockup reference frames at 390 × 844). The shell's pump/teardown test lives in
  `__tests__/rootLayout.test.tsx`, which `pnpm test` collects, and `__tests__/routeTree.test.ts`
  fails if a test or a non-route module is put back under `app/` — `expo-router` bundles every file
  there, which is what broke `pnpm dev:mobile` and the Android export. The merged Android
  manifest is asserted by `pnpm check:manifest` over AGP's `processDebugManifest` output, blocking
  in the `manifest` job; the APK jobs are advisory and have not run on this host. What this host
  cannot prove is listed in TESTING §8.4.
- **Not measured / not verified here**: Docker image and Compose stack, Caddy TLS, restic restore,
  Windows NSIS, macOS DMG, Physical Android behaviour, the reference-VPS latency targets and the
  30-day dogfood.

## 5. Decisions taken during this round (all recorded in ADRs or product docs)

- **ADR-0014 accepted**: `openapi.yaml` is the reviewed source; TypeScript types for the API,
  worker, desktop and mobile are generated from it; request Zod schemas are checked against it.
  AGENTS §2.3/§3/§4 were rewritten to match.
- **ADR-0015 accepted**: `PATCH /tracks` writes the edit into the file atomically (temp + fsync +
  read-back + rename, never moving it), through a `tags.write` job. `tracks.sha256` follows the
  current bytes; superseded digests live in `track_content_hashes` so re-imports still resolve to
  one row. Containers without a writer report `tagWriteStatus: unsupported` — never silent success.
  Supported: MP3 (ID3v2.3/2.4), FLAC (Vorbis comments), MP4/M4A (non-fragmented `ilst`).
- **ADR-0016 superseded by ADR-0018**: the Android client is React Native, so the generated Dart
  client is gone; both clients consume generated TypeScript types, and the mobile app has its own
  `src/api/schema.g.ts` generated by the same `pnpm contract:types` run.
- **`WORKER_CONCURRENCY`** now means concurrent import handlers per process, clamped to 4 (~70 MB
  per in-flight import, ~300 MB worst case). Batches use `perJobResults`, so one bad file no longer
  retries its siblings.
- **Desktop renderer** moved from `file://` to a privileged `app://berrydisco` protocol with the
  sandbox enabled; the CSP lives in one file and is served both as a meta tag and as a header.
- **Android (React Native, ADR-0018)** denies cleartext everywhere; the loopback proxy and its
  exception are gone because the player passes the bearer header to `expo-audio`. The old Flutter
  client shipped `usesCleartextTraffic=false` with a loopback-only exception for the player's
  local proxy, `allowBackup=false`, `FLAG_SECURE` on login and tapjacking guards; the manifest
  controls are asserted by [`src/design/appConfig.test.ts`](apps/mobile/src/design/appConfig.test.ts)
  (from `app.config.js`) and, for the merged manifest, by
  [`scripts/check-generated-manifest.mjs`](apps/mobile/scripts/check-generated-manifest.mjs)
  (`pnpm check:manifest`) in the blocking `manifest` CI job. `check:manifest` has its own Jest
  coverage in [`manifestScript.test.ts`](apps/mobile/src/design/manifestScript.test.ts).
- **Playlist/collection scope** stayed in M2 (owner decision, 2026-12-05): manual playlists and
  smart rules shipped on both clients instead of M3.

## 6. Known gaps, in priority order

1. **One physical-phone pass** (Android): foreground service across a 500 MB upload with the screen
   off, the media notification and lock-screen transport, playback past the three minutes Android
   allows without `setActiveForLockScreen`, audio focus and interruption, and the real
   `expo-sqlite` round-trip. Nothing here proves any of it (TESTING §8.4).
2. **Reference-host measurement**: M1 exit criterion 8 (browse p95 < 150 ms at 20k tracks) and M2's
   five-minute clean-install target are dev-host numbers today. `scripts/bench-browse.ts` and
   `scripts/bench-import.ts` exist; the 100k-track run and the VPS do not.
3. **Docker/Compose/Caddy/restic** are unverified on this machine (RAM). The image builds in CI
   (`image` job) but only runs `node --version` there.
4. **Windows NSIS and macOS DMG** are configured, never built. Auto-update is deferred to M3 and
   there is no updater code, only the channel decision.
5. **Security cases not written**: SEC-23 (cover bomb — needs a fixture and a container RSS cap) and
   the timing half of SEC-27 (not falsifiable in shared CI). TLS/HSTS and container controls live
   outside the test suite by nature.
6. **`media.derivative`** queue name exists, nothing produces or consumes it (moved to M4 in the
   roadmap). ALAC/APE/WMA/DSD/DSP transcoding therefore has no path yet.
7. **Coverage floors** in TESTING §2 are targets, not measurements: no coverage tool is configured.
8. **Desktop main process has no logger** to redact through (API and worker do). A shared
   `apps/desktop` logger is a follow-up; the boot error path serialises `{name, code, message}`
   instead.
9. **`packages/test-utils` imports `apps/api/src/lib/auth`** — package→app boundary debt.
10. **`apps/desktop` has no generated API client** (hand-written `fetch` paths in
    `main/api-client.ts`), so contract drift for the desktop is only caught by types it does not
    import. TS responses are generated for both clients; the desktop's request paths are not.

## 7. Traps for the next agent

- Do **not** hand-edit `packages/contracts/src/generated/openapi.d.ts`,
  `packages/design-tokens/dist/*`, `apps/mobile/src/api/schema.g.ts` or
  `apps/mobile/src/design/tokens.g.ts`; run `pnpm contract:types` and `pnpm tokens`. `pnpm verify`
  regenerates and diffs both mobile artefacts.
- A route added only in Fastify fails `apps/api/test/integration/contract.test.ts`; a schema change
  without `docs/api/openapi.yaml` fails `pnpm contract:check`.
- `pnpm verify` needs Postgres and does not skip integration tests. `pnpm test:db` recreates the
  container `berrydisco-test-db` on `127.0.0.1:55432`; the E2E suite uses the separate
  `berrydisco_e2e` database and refuses to start if port 18080 is occupied.
- The desktop main process owns the tokens. The loopback media proxy key is renderer-visible; the
  access and refresh tokens are not, and the CSP forbids any origin but `app://` and the loopback
  media proxy.
- Tag write-back only refuses what it can detect: symlinked files are refused `O_NOFOLLOW`, but a
  fragmented MP4, an unsupported container or a read-only volume is reported through
  `tagWriteStatus`, not raised as a 5xx. A `pending` row may carry a transient `tagWriteError`.
- The reader is `music-metadata`; the writer is ours. If you change one, change the verify step in
  `apps/worker/src/tags/write.ts` — it reads the file back before `rename()`.
- Android: `android/` is generated by `expo prebuild` and gitignored; `app.config.js` is the
  authority. `pnpm --dir apps/mobile check:manifest` asserts the **merged** manifest (permissions,
  exports, cleartext, backups, no deep links) and therefore needs Gradle to have folded the library
  fragments in first: prebuild -> `:app:processDebugManifest` -> `check:manifest`. It refuses to
  read the prebuild input, so a bare prebuild leaves it failing, not silently passing. There is no
  loopback cleartext exception any more: the player passes the bearer header to `expo-audio`
  directly.
- Docker runtime installs production deps only and runs `node dist/server.js`; `tsx` is a dev
  dependency. The Dockerfile copies `apps/desktop/package.json` and
  `packages/design-tokens/package.json` because `pnpm install` validates the workspace graph, and
  `apps/mobile` is deliberately absent from `pnpm-workspace.yaml` (it has its own hoisted
  workspace).
- `openapi.yaml` `info.version` is `1.0.0` (contract version); package/CHANGELOG/server semver is
  `0.1.0`.

## 8. Suggested first commands

```bash
git status && git log --oneline | head -20
TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_test pnpm verify
DISPLAY=:0 pnpm test:e2e:desktop
cd apps/mobile && pnpm install && pnpm typecheck && pnpm exec jest --ci --runInBand
pnpm test:e2e:design
# then pick from §6: the physical-phone pass, or the reference-host measurements
```

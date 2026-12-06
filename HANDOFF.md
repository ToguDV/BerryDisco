# Handoff — M1 backend and M2 clients

> Status: **Working handoff** (2026-12-05) · Records the state of the tree so a different agent can
> continue without re-deriving it. Not a product document: delete or replace it when the next
> milestone starts.

## 1. TL;DR

**M1 (backend) and M2 (desktop + Android) are implemented, committed and verified on this host.**
The working tree is clean except for this file. Latest full gate, run after the last commit:

```text
pnpm verify        0 warnings, 330 links; 33 paths / 42 operations / 48 schemas;
                   192 tests in 26 files; typecheck + lint clean;
                   contract types and token artefacts regenerate with no diff
desktop E2E        9/9 Playwright specs against the packaged app (~27 s)
mobile             131 tests, flutter analyze --fatal-infos clean,
                   swagger_parser regeneration in sync, dart format gate idempotent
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
| Mobile | `apps/mobile` (190 Dart files, 91 generated) | Flutter 3.50.2. Generated client (swagger_parser), `tokens.g.dart`, auth with rotation in Keystore, library browsing + covers, `just_audio`/`audio_service` player behind a loopback proxy, playlists + smart rules, SQLite upload queue with resume, batched telemetry (10 events / 30 s). |
| Contracts | `packages/contracts` | `docs/api/openapi.yaml` is the source (ADR-0014); `openapi.d.ts` generated; request Zod schemas checked against the document. |
| DB | `packages/db` | Drizzle schema, migrations 0001–0005, UUIDv7, pg-boss helpers, `track_content_hashes`. |
| FS | `packages/fs` | Path resolution, sanitisation, codec detection, hashing, disk space, typed `PathRejected`. |
| Tokens | `packages/design-tokens` | `design/tokens.json` → `tokens.css`, `tokens.json`, `apps/mobile/lib/design/tokens.g.dart`. |
| Tests | `apps/api/test`, `apps/worker/test`, `packages/*/src/*.test.ts`, `apps/mobile/test`, `apps/desktop/e2e` | 192 Vitest, 131 Flutter, 9 Playwright, including the 87-case security suite in `apps/api/test/security/`. |
| Deploy | `deploy`, `.github/workflows/ci.yml` | Multi-stage image, Compose, Caddy TLS profile, backup script; CI: `changes`, `verify`, `image`, `desktop-e2e`, `mobile`, `apk-release`. |

ADRs 0001–0016; 0014 (contract source) and 0015 (tag write-back) were **accepted** during this
work, and 0001/0007/0008 were amended in place rather than left contradicting the code.

## 3. How to run it

```bash
pnpm install
pnpm test:db                        # disposable Postgres on 127.0.0.1:55432
TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_test pnpm verify
DISPLAY=:0 pnpm test:e2e:desktop    # packages the app, owns its own stack on :18080
pnpm --filter @berrydisco/desktop build
pnpm build
```

Flutter (installed at `~/.local/flutter`, JDK 21 at `~/.local/jdk21`, SDK at `~/Android/Sdk`; there
is **no emulator** and this host cannot afford one):

```bash
export PATH="$HOME/.local/flutter/bin:$HOME/.local/jdk21/bin:$HOME/Android/Sdk/cmdline-tools/latest/bin:$PATH"
export JAVA_HOME=$HOME/.local/jdk21 ANDROID_HOME=$HOME/Android/Sdk
cd apps/mobile && flutter pub get && flutter analyze --fatal-infos && flutter test
bash scripts/check-mobile-format.sh          # format gate, 119 hand-written files
cd apps/mobile && flutter build apk --debug  # ~230 MB, all ABIs
```

Docker, from `deploy/`: copy `../.env.example` to `.env`, set `POSTGRES_PASSWORD`, `JWT_SECRET`
(≥32 bytes), `ADMIN_*`, then `docker compose --env-file .env up -d --build`. `GET /health` is the
unauthenticated probe; `/health/ready` requires a bearer token by contract.

If a fresh checkout blocks dependency build scripts: `pnpm approve-builds --all` (pnpm 11 blocks
`sharp`, `esbuild`, `electron`). `.npmrc` disables `verify-deps-before-run` for non-TTY contexts.

## 4. Verification evidence (measured, not claimed)

- **`pnpm verify`** — the chain is now `docs:check && contract:check && typecheck && lint && test`
  **plus** the two artefact diffs (`contract:types`, `tokens`), so a stale generated file fails the
  local gate as well as CI. 192 tests / 26 files, including 87 security cases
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
- **Mobile** — 131 tests (upload resume after a simulated kill, telemetry batching, player state
  machine, playlist reorder rollback, smart-rule validation, failure copy, covers, manifest
  controls), `flutter analyze --fatal-infos` clean, debug APK builds; `apk-release` builds
  (57.6 MB) but is debug-signed, so CI runs it advisory.
- **Not measured / not verified here**: Docker image and Compose stack, Caddy TLS, restic restore,
  Windows NSIS, macOS DMG, Physical Android behaviour, the reference-VPS latency targets and the
  30-day dogfood.

## 5. Decisions taken during this round (all recorded in ADRs or product docs)

- **ADR-0014 accepted**: `openapi.yaml` is the reviewed source; TS and Dart types are generated from
  it; request Zod schemas are checked against it. AGENTS §2.3/§3/§4 were rewritten to match.
- **ADR-0015 accepted**: `PATCH /tracks` writes the edit into the file atomically (temp + fsync +
  read-back + rename, never moving it), through a `tags.write` job. `tracks.sha256` follows the
  current bytes; superseded digests live in `track_content_hashes` so re-imports still resolve to
  one row. Containers without a writer report `tagWriteStatus: unsupported` — never silent success.
  Supported: MP3 (ID3v2.3/2.4), FLAC (Vorbis comments), MP4/M4A (non-fragmented `ilst`).
- **ADR-0016 accepted**: Dart client generated by `swagger_parser` from the same document.
- **`WORKER_CONCURRENCY`** now means concurrent import handlers per process, clamped to 4 (~70 MB
  per in-flight import, ~300 MB worst case). Batches use `perJobResults`, so one bad file no longer
  retries its siblings.
- **Desktop renderer** moved from `file://` to a privileged `app://berrydisco` protocol with the
  sandbox enabled; the CSP lives in one file and is served both as a meta tag and as a header.
- **Android** ships `usesCleartextTraffic=false` with a loopback-only exception for the player's
  local proxy, `allowBackup=false`, `FLAG_SECURE` on login and tapjacking guards; the manifest
  controls are asserted by `apps/mobile/test/android/manifest_test.dart`.
- **Playlist/collection scope** stayed in M2 (owner decision, 2026-12-05): manual playlists and
  smart rules shipped on both clients instead of M3.

## 6. Known gaps, in priority order

1. **One physical-phone pass** (Android): foreground service across a 500 MB upload with the screen
   off, media notification and lock-screen controls, audio focus, `mediaPlayback` runtime
   permission, ExoPlayer against the loopback proxy. Nothing here proves any of it.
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
    import. Dart is generated; TS responses are generated; the desktop's request paths are not.

## 7. Traps for the next agent

- Do **not** hand-edit `packages/contracts/src/generated/openapi.d.ts`, `packages/design-tokens/dist/*`
  or `apps/mobile/lib/{api,design/tokens.g.dart}`; run `pnpm contract:types`, `pnpm tokens` and
  `cd apps/mobile && dart run swagger_parser`. The `mobile` CI job regenerates and diffs the
  committed tree instead of trusting `swagger_parser --check`, whose exit code was measured
  inconsistent (0 while printing `Changed:` in one reproduction, 1 in another).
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
- Android: the release manifest originally had no `INTERNET` permission (Flutter declares it only
  for debug). It is now declared explicitly; do not remove it.
- Docker runtime installs production deps only and runs `node dist/server.js`; `tsx` is a dev
  dependency. The Dockerfile copies `apps/desktop/package.json` and
  `packages/design-tokens/package.json` because `pnpm install` validates the workspace graph, and
  `apps/mobile` is deliberately absent from `pnpm-workspace.yaml` (it is a Flutter project).
- `openapi.yaml` `info.version` is `1.0.0` (contract version); package/CHANGELOG/server semver is
  `0.1.0`.

## 8. Suggested first commands

```bash
git status && git log --oneline | head -20
TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_test pnpm verify
DISPLAY=:0 pnpm test:e2e:desktop
cd apps/mobile && flutter test && flutter analyze --fatal-infos
# then pick from §6: the physical-phone pass, or the reference-host measurements
```

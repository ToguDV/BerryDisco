# Testing

> Status: **Accepted** (2026-12-05) · Scope: M0–M3 · Owner: maintainer
>
> Normative neighbours: [ARCHITECTURE](../ARCHITECTURE.md) §4 layout, §5 flows, §10 targets;
> [SECURITY](../SECURITY.md) the controls being verified; [API](../api/API.md) the contract the
> tests assert against; [ADR-0010](../adr/0010-testing-and-ci-gates.md) the decision and its
> rejected alternatives; [ADR-0008](../adr/0008-contract-first-api.md) why the contract is
> generated rather than written twice.
>
> This file is the normative gate list; [CI_CD](../ops/CI_CD.md) §4 owns the job definitions and
> must not diverge from §9 here. Where the two disagree, this file wins and CI_CD.md is the bug.

## 1. Philosophy

**No bug is fixed without a failing test that reproduces it.** The test lands in the same commit
as the fix. A bug report that cannot be turned into a failing test is a feature request or a
missing log line, and it is triaged as such.

The pyramid is shaped by this project's risk profile, not by symmetry:

```text
  e2e        10 scenarios    desktop 6 · mobile 4      slowest, one per critical journey
  contract   the spine       redocly · route manifest · schemathesis · oasdiff · client drift
  integration ~60 files      api routes, repositories, migrations, jobs, real Postgres 16
  unit       ~400 files      domain pure logic, path policy, token maths, range parsing, stores
```

- **Backend unit tests dominate**, because the highest-risk logic (path resolution, token
  rotation, metadata normalisation, rule evaluation, range parsing) is deliberately pure and
  I/O-free ([ARCHITECTURE §5](../ARCHITECTURE.md) rules 1–2). Logic that is hard to unit test is
  in the wrong layer.
- **Integration tests run against a real Postgres**, never SQLite or a mock: `tracks.sha256`
  uniqueness, `tsvector` search, advisory locks and pg-boss are the behaviour under test.
- **Contract tests are the spine.** One `openapi.yaml` generates both clients
  ([ADR-0008](../adr/0008-contract-first-api.md)), and the server is asserted to match it in both
  directions, so drift is a red build rather than a runtime surprise on a phone.
- **E2E is thin but real**: both clients launched as shipped, ten scenarios in total. Anything
  that can be tested one layer down is tested one layer down.
- **Test the invariant, not the implementation.** Assertions target documented behaviour
  ([API](../api/API.md), [SECURITY](../SECURITY.md)), so a refactor does not need a test rewrite.
- **Coverage is a signal, not a gate** — except the security-critical paths in §2
  ([ADR-0010](../adr/0010-testing-and-ci-gates.md)).

## 2. Test matrix

| Layer | Tool | Scope | Runs where | Blocking | Target |
| --- | --- | --- | --- | --- | --- |
| Unit (server) | Vitest, node env | `domain/*`, `lib/paths`, `lib/ranges`, token claim validation, config validation | Every PR | Yes | api ≥ 80% lines; **100% of branches** in `domain/` and `lib/ranges.ts` (ADR-0010), plus `lib/paths.ts`, `plugins/auth.ts`, `routes/uploads.ts` |
| Integration (server) | Vitest + Postgres 16 | Routes, repositories, migrations, pg-boss, file moves, ETag/304 | Every PR | Yes | Every MVP route: 1 happy path, 1 auth failure, 1 validation failure |
| Security | Vitest, `test/security/**` | The 27 cases in §4 | Every PR | Yes | All pass |
| Contract | Redocly, Schemathesis, route manifest, `oasdiff`, client diff | openapi ↔ implementation ↔ generated clients | Every PR | Yes | 0 undocumented routes, 0 drift, 0 breaking change inside v1 |
| Desktop unit | Vitest + React Testing Library + MSW | Components, TanStack Query hooks, Zustand stores, IPC schemas | Every PR | Yes | Stores and IPC ≥ 85%; components smoke (renders, roles, names) |
| Desktop e2e | Playwright `_electron` against the packaged app, `pnpm test:e2e:desktop` | 6 journeys (§7.3) | Every PR touching `apps/desktop/**` | Yes | All pass, max 2 retries |
| Desktop visual | Playwright snapshots | App shell at 1280 and 1440 px ([ADR-0010](../adr/0010-testing-and-ci-gates.md)) | Every PR touching `apps/desktop/**` | Yes | 0 unexpected diffs |
| Mobile unit/widget | `flutter test` | Domain, repositories, per-feature widgets, Riverpod providers | Every PR | Yes | `domain/` ≥ 80%; every feature has widget tests |
| Mobile golden | `flutter test` (goldens) | Design-system components at textScale 1.0, 1.3, 2.0 | Every PR | Yes | 0 pixel diffs without a deliberate rebaseline |
| Mobile integration | `integration_test` on emulator | 4 flows (§8) | Nightly + release | Advisory nightly, blocking before release | Green twice in a row |
| Design tokens | Vitest snapshot | `tokens.json` → `tokens.css`, `tokens.g.dart` | Every PR | Yes | Byte-identical regeneration, snapshot committed |
| Accessibility | axe-core, Flutter `meetsGuideline` | Renderer and mobile screens | Every PR | Yes on new violations | 0 critical or serious violations |
| Performance | k6, import benchmark | Stream, browse, import | Nightly | Advisory | §6 |
| Supply chain | `pnpm audit`, Trivy, Gradle verification | Dependencies and images | PR + weekly | Yes (high/critical) | No unexpired exception violated |

## 3. Backend testing

### 3.1 Configuration

`apps/api/vitest.config.ts` defines two projects so the fast loop stays fast:

```ts
projects: [
  { test: { name: 'unit', environment: 'node', include: ['src/**/*.test.ts'] } },
  { test: { name: 'integration', include: ['test/integration/**/*.test.ts'],
            globalSetup: './test/integration/setup.ts', testTimeout: 20_000 } },
]
```

Commands, from the workspace root (names from [ADR-0010](../adr/0010-testing-and-ci-gates.md)):

```bash
pnpm test:unit          # < 5 s, no containers, no network, no database
pnpm test:integration   # api + worker, real Postgres, migrations applied in globalSetup
pnpm test:contract      # redocly lint, route manifest, client drift, oasdiff
pnpm test:e2e           # Playwright against the packaged desktop app (§7.3; builds and packages first)
```

Isolation follows [CI_CD](../ops/CI_CD.md) §4: **one schema per test file**, created in `beforeAll`
and dropped in `afterAll`, so files run in parallel; inside a file, tests use transaction rollback
unless the assertion needs committed state (pg-boss writes on its own connection, so job tests
commit and truncate). `pnpm test` falls back to unit-only with a warning when Docker is absent.

### 3.2 `packages/test-utils`

The shared toolkit, so a test never invents its own fixture:

| Export | Purpose |
| --- | --- |
| `createTestDb()` | Connects, creates a per-file schema, runs `drizzle-kit migrate`, returns a client plus truncation helpers |
| `startApi(overrides?)` | Boots the real Fastify app with a temp library root and a test config; returns `app`, `baseUrl`, `close()` |
| `loginAs(api)` | Logs in with the seeded user, returns `{accessToken, refreshToken, deviceId, authHeader}` |
| `buildTempLibrary(spec)` | Creates `data/{library,derived,inbox}` in `fs.mkdtemp`, materialises fixtures at given relative paths, returns `{root, cleanup}` |
| `fixtures` | Paths and expected metadata for the twelve audio files below |
| `frozenClock(t)` | Installs `vi.setSystemTime` and a UUIDv7 source derived from the clock, so ids sort deterministically |
| `expectError(res, code, status)` | Asserts the [API §5](../api/API.md) envelope: `error.code`, `error.message`, `details`, `requestId`, and no stack trace |
| `captureLogs()` | Intercepts pino output for the redaction assertion (SEC-26) |

Fixture set from [ADR-0006](../adr/0006-metadata-and-classification.md) — twelve binary files
committed under `packages/test-utils/fixtures/audio/`, about 15 MB in total, no LFS
([ADR-0010](../adr/0010-testing-and-ci-gates.md)):

| File | Covers |
| --- | --- |
| `01-tagged-16-44.flac` | Full tags, embedded 600 px JPEG cover |
| `02-tagged-v23.mp3` | ID3v2.3, no cover, BPM present |
| `03-untagged.mp3` | No tags at all; filename `Artist - Title.mp3` heuristic |
| `04-v24-utf8.mp3` | ID3v2.4, UTF-8 CJK title, ReplayGain tags |
| `05-va-compilation.m4a` | `albumartist = Various Artists`, distinct track artists |
| `06-multidisc.flac` | Disc 1 of 2, `track`/`disc` pairing |
| `07-cover-png.flac` | Embedded PNG cover, 1400 px |
| `08-cover-huge.flac` | 18 MiB embedded cover — downscaled, never stored raw |
| `09-truncated-id3.mp3` | Truncated tag block — clean rejection, no partial row |
| `10-opus-cjk.opus` | Opus in Ogg, Vorbis comments, non-ASCII album |
| `11-pcm.wav` | RIFF `LIST INFO` only, no ID3, no cover |
| `12-aifc.aiff` | AIFC, year absent, `metadataConfidence: low` |

Negative fixtures sit beside them and are asserted by SEC-12/13/23: `not-audio.flac` (a zip with a
FLAC extension), `alac-in-m4a.m4a` (valid container, unsupported codec), `oversize-declared.flac`
(header claims 3 GiB), `bomb-cover.flac` (a compressed ID3 frame that inflates past 16 MiB).

### 3.3 Migrations

`packages/db/test/migrations.test.ts` asserts four things on an empty database: `migrate` runs
twice without error (idempotent), the result matches the Drizzle snapshot (`drizzle-kit check`),
`pg_advisory_lock` serialises two concurrent migrate calls (the api/worker boot race,
[ARCHITECTURE §10](../ARCHITECTURE.md)), and the service answers `503 service_unavailable` from
`/health/ready` while migrations are pending.

### 3.4 Fast and slow

`test:unit` runs in under 5 seconds and must stay there: it is the loop a developer runs on save.
It touches no filesystem beyond `memfs`, opens no socket and never imports `packages/db`; a unit
test that needs a container is misfiled integration.

### 3.5 Tag write-back (server)

[ADR-0015](../adr/0015-tag-writeback.md) turns a tag edit into a file rewrite, so it gets its own
list. Writers are pure and tested without a database; the API half asserts the queue and the
dedupe identity.

| File | Case | Expected |
| --- | --- | --- |
| `apps/worker/src/tags/tags.test.ts` | Edit a FLAC (`01-test-track.flac`) | Vorbis comments updated, `PICTURE` and the audio frames byte-identical |
| same | Unknown comment fields survive | `encoder=Lavf…` still present after the write |
| same | Edit an ID3v2.4 MP3 (`02-mp3-track.mp3`) | Frames rewritten, audio frames byte-identical |
| same | Edit an untagged MP3 (`04-untagged.mp3`) | Tag added, audio untouched |
| same | Write the same values twice | Identical `sha256` and size (the writer is idempotent) |
| same | Edit AAC/MP4 with `moov` before `mdat` (`06-aac-faststart.m4a`) | `ilst` items updated, `stco` entries still point at the same byte of `mdat` after the shift |
| same | Write a WAV | `TagWriteUnsupported`, file unchanged, no `*.tmp` left behind |
| same | Abort before `rename()` | Original file unchanged, temporary file removed |
| `apps/api/test/integration/tags.test.ts` | `PATCH` returns before the write | `200` with `tagWriteStatus: "pending"` |
| same | Poll after the job | `written`, new `sha256`, file tags updated, `file_path` unchanged |
| same | Re-upload the edited bytes and the pre-edit copy | Both resolve to the same `trackId`; `alreadyExists` / 409 as in SEC-14 |
| same | A pre-edit copy reappears in `data/library` | `import.scan` skips it (digest history), no second row |
| same | Re-import of the pre-edit copy with no declared digest | The worker resolves the superseded digest; the import succeeds against the existing `trackId` |
| same | `PATCH` a WAV | `tagWriteStatus: "unsupported"`, `tagWriteError: "unsupported_container"`, index edit kept |
| same | Directory not writable | `tagWriteStatus: "failed"`, `tagWriteError: "read_only"`, file unchanged |
| same | Delete every row, rescan | The edited title comes back from the file (P1) |
| same | Crash window: file renamed, digest not committed | `reapTagWrites()` adopts the file digest and keeps the old one in `track_content_hashes` |


## 4. Mandatory security test cases

Every row is required. This list is the executable form of [SECURITY](../SECURITY.md): a new
threat there needs a case here, and deleting a case breaks the build. Files live in
`apps/api/test/security/` and run in the `integration` project.

| ID | Case | Expected | File |
| --- | --- | --- | --- |
| SEC-01 | Expired access token (clock +901 s) | `401 token_expired` | `expired-token.test.ts` |
| SEC-02 | Refresh rotation: the previous token after a successful refresh | New token works; the old one returns `401 invalid_grant` | `refresh-rotation.test.ts` |
| SEC-03 | Two concurrent refreshes with the same token | Exactly one `200`; the other `401 invalid_grant`; the family is revoked afterwards | `refresh-race.test.ts` |
| SEC-04 | Reuse detection after theft | Presenting a rotated token revokes **every** token in the family; a sibling device's token also fails | `refresh-reuse.test.ts` |
| SEC-05 | Logout | `204`; the presented refresh token dies; other devices unaffected. `{allDevices: true}` kills all | `logout.test.ts` |
| SEC-06 | Sixth failed login inside 15 min | `429 rate_limited` with `Retry-After`; no password or token in the logs | `login-ratelimit.test.ts` |
| SEC-07 | Path traversal via `original_filename` (`../../etc/passwd`) | Accepted as an opaque display name; nothing is written outside the upload directory | `traversal-filename.test.ts` |
| SEC-08 | Path traversal via tags (`album: ../../../root`) | Stored path stays inside `data/library`; segments sanitised per SECURITY §6.2 | `traversal-tags.test.ts` |
| SEC-09 | `filePath` supplied in `PATCH /tracks/{id}` | `422 validation_failed` with `details.fields`, database unchanged | `traversal-filepath.test.ts` |
| SEC-10 | Symlink inside `library/` pointing at `/etc/shadow` | `500 internal_error`, `path.rejected` logged, zero bytes of the target served | `symlink-escape.test.ts` |
| SEC-11 | NUL byte, C1 controls, `CON.mp3`, absolute path, `..` segment | All rejected by `resolveLibraryPath()`; 2000-case property test | `paths.property.test.ts` |
| SEC-12 | `not-audio.flac` (zip with an audio extension) and `alac-in-m4a.m4a` | Both `415 unsupported_codec`; upload directory removed, no job enqueued | `type-detection.test.ts` |
| SEC-13 | Upload whose stream exceeds `sizeBytes` | `413 payload_too_large`, upload directory removed, no `tracks` row | `oversize-upload.test.ts` |
| SEC-14 | Duplicate digest, at init and at completion | `201` with `alreadyExists: true` and `existingTrackId` at init; `409 duplicate_track` with `details.existingTrackId` at completion; one row either way | `duplicate-sha256.test.ts` |
| SEC-15 | Bytes do not match the declared `sha256` | `422 validation_failed` with `details.reason: checksum_mismatch`, no `tracks` row | `checksum-mismatch.test.ts` |
| SEC-16 | Mutated access-token payload | `401 unauthorized`; signature is checked before any claim | `forged-token.test.ts` |
| SEC-17 | `alg: none`, and HS256 signed with a different secret | `401 unauthorized`; verification never falls back to an unpinned algorithm | `alg-none.test.ts` |
| SEC-18 | Valid signature, `aud` absent or wrong | `401 unauthorized` | `wrong-audience.test.ts` |
| SEC-19 | `Idempotency-Key` on `POST /uploads` and `/complete` | Replay with the same body returns the original response plus `Idempotent-Replay: true`; a different body returns `409 conflict` with `details.reason: idempotency_key_payload_mismatch`; never a `5xx` | `idempotency.test.ts` |
| SEC-20 | Unsatisfiable `Range: bytes=999999999-` | `416` with `Content-Range: bytes */<size>` and **no JSON body** | `range.test.ts` |
| SEC-21 | `If-None-Match` with the current weak ETag | `304`, no body, `ETag` still present | `etag.test.ts` |
| SEC-22 | `GET /tracks/{id}/stream` with no `Authorization` | `401 unauthorized`; no anonymous media route exists (invariant 1) | `anonymous-stream.test.ts` |
| SEC-23 | `bomb-cover.flac` (inflates past 16 MiB) | Track imports, artwork dropped, worker RSS stays under the cap | `zip-bomb-cover.test.ts` |
| SEC-24 | Preflight from `https://evil.example` | No `Access-Control-Allow-Origin`; credentials never granted | `cors.test.ts` |
| SEC-25 | Token supplied as `?token=` or a cookie | Ignored: the request is `401 unauthorized` as if no credential were sent, and the value never appears in logs | `token-location.test.ts` |
| SEC-26 | Any auth failure, with full log capture | No `Authorization` value, password or refresh token in any log field (invariant 3) | `log-redaction.test.ts` |
| SEC-27 | Login with a non-existent email | Body and code identical to a wrong password; mean response time within 15% over 20 samples | `login-timing.test.ts` |

## 5. Contract testing

Five independent gates, because each catches a different class of drift:

1. **Lint**: `redocly lint docs/api/openapi.yaml` with rules from `redocly.yaml`
   (`operation-4xx-response`, `no-unused-components`, `operation-operationId`,
   `security-defined`). A new path without an error response fails. Runs in the `docs` job, so a
   spec-only PR is still checked.
2. **Route manifest**: `apps/api/test/contracts/manifest.test.ts` reads `app.printRoutes()` and
   compares it to `openapi.paths` after substituting Fastify's `:id` for `{id}`. Both directions:
   an undocumented route **and** a documented route that does not exist fail. Operations marked
   `x-berry-milestone: M3` must answer `404 not_found` ([API §12](../api/API.md)), asserted by the
   same test.
3. **Property-based conformance**: `schemathesis run docs/api/openapi.yaml --base-url
   http://localhost:8080/api/v1 --header "Authorization: Bearer $TOKEN" --checks all
   --hypothesis-max-examples 50`, plus `prism mock docs/api/openapi.yaml` for the clients. Nightly
   against the compose stack, not on every PR; a failure opens an issue with the shrunk input.
4. **Generated-client drift**: regenerate both clients and `git diff --exit-code -- apps/mobile/lib/api
   apps/desktop/src/api`. Regeneration must be a no-op, so a stale client cannot be merged.
5. **Compatibility diff**: `oasdiff breaking --base origin/main:docs/api/openapi.yaml
   docs/api/openapi.yaml` on every PR. A breaking change inside `/api/v1` fails unless the PR
   bumps the version, which is a new ADR ([API §12](../api/API.md)).

Consumers are tested against the contract, not the server: MSW handlers (desktop) and
`http_mock_adapter` (mobile) are generated from the `openapi.yaml` examples, so a shape change
breaks the client tests in the same PR.

## 6. Performance and load

Thresholds come from [ARCHITECTURE §10](../ARCHITECTURE.md), sizing context from
[DEPLOYMENT §7](../ops/DEPLOYMENT.md); the nightly `perf` job asserts them and never gates a PR.

| Target | Assertion | How |
| --- | --- | --- |
| Library browse p95 < 150 ms at 20k tracks | `http_req_duration{scenario:browse} p(95)<150` | k6 against a seeded DB (`scripts/seed/perf-library.ts --tracks 20000`) |
| Stream TTFB < 300 ms on LAN | `http_req_waiting{scenario:stream} p(95)<300` | k6, 10 concurrent range requests, 1 MiB prefix each |
| Import > 40 tracks/min on a Pi 5 | Wall clock for 100 fixtures through the real pipeline | `scripts/bench/import.ts` on the reference Pi 5 |
| Desktop cold start < 2 s | Time from spawn to login-screen paint | Recorded by the packaging smoke, asserted in the release job |

**M1 local smoke (2026-12-05, developer machine, not the reference VPS).** `pnpm tsx
scripts/bench-browse.ts` seeds 20,000 synthetic tracks and measures client round-trips through the
real Fastify handlers and Postgres:

| Endpoint | p50 | p95 | p99 |
| --- | --- | --- | --- |
| `GET /tracks?limit=50` | 7.1 ms | 9.3 ms | 12.3 ms |
| `GET /albums?limit=50` | 19.4 ms | 20.8 ms | 24.4 ms |
| `GET /artists?limit=50` | 5.5 ms | 6.1 ms | 11.4 ms |
| `GET /genres?limit=50` | 7.4 ms | 8.8 ms | 12.2 ms |

This is evidence that the query shape is not pathological, not a claim about a 4 vCPU VPS. The
reference-environment run must still be recorded in the release notes.

```js
// docs/qa/perf/stream.js — sketch
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  scenarios: { stream: { executor: 'constant-vus', vus: 10, duration: '60s' } },
  thresholds: { http_req_waiting: ['p(95)<300'], http_req_failed: ['rate<0.01'] },
};

export default function () {
  const res = http.get(`${__ENV.BASE_URL}/api/v1/tracks/${__ENV.TRACK_ID}/stream`, {
    headers: { Authorization: `Bearer ${__ENV.TOKEN}`, Range: 'bytes=0-1048575' },
  });
  check(res, {
    'status is 206': (r) => r.status === 206,
    'has content-range': (r) => !!r.headers['Content-Range'],
  });
}
```

## 7. Desktop testing

### 7.1 Components and stores

Vitest with React Testing Library. Assertions are on roles, accessible names and visible text,
never on CSS classes or component internals; MSW serves responses generated from the OpenAPI
examples. Zustand stores are tested directly (queue, shuffle/repeat, optimistic tag edit with
rollback) because that is where real bugs live.

### 7.2 IPC contract

Preload and main share Zod schemas from `packages/contracts`. A test asserts that every channel
exposed by `contextBridge` has a registered `ipcMain.handle`, that each handler validates its
payload with the same schema the preload used, and that a channel added on one side only fails.

### 7.3 E2E (Playwright, packaged app)

`electron-builder --dir` once per job, then Playwright launches the unpacked binary
(`apps/desktop/release/linux-unpacked/berrydisco`), never a dev server. Six scenarios:

1. **Login** — wrong password shows the generic error; the correct one reaches the library.
2. **Upload** — three files with one duplicate: two progress rows, one "already in library", no
   `5xx`, `GET /imports/{id}` polled to `succeeded`.
3. **Play** — click a track, assert `currentTime` advances and the audio element reports
   `canplay`.
4. **Seek** — seek to 70% and assert playback continues and the request carried `Range`. This is
   the byte-range regression test Chromium will not write for us.
5. **Offline banner** — stop the API process the suite owns, assert the offline state appears,
   restart it, assert the retry restores it and nothing is silently queued.
6. **Tag edit** — rename an album, assert the list updates and the file is **not** moved on disk
   ([ADR-0005](../adr/0005-audio-storage-and-streaming.md)).

**M2 status (2026-12-05):** the six flows were first exercised by hand against a real API/worker
(including a revoked refresh token, a real MP3 upload, proxy playback, telemetry, playlist reorder
and a smart-rule edit), then scripted. The suite lives in `apps/desktop/e2e/` and runs from the
repository root:

```bash
pnpm test:e2e:desktop   # electron-builder --dir, then playwright test
pnpm test:e2e           # alias; the mobile half arrives with apps/mobile
```

`apps/desktop/e2e/global-setup.ts` owns the stack: it recreates the `berrydisco_e2e` database on
the Postgres container at `127.0.0.1:55432`, applies migrations through `pnpm db:migrate`, starts
the real API and worker on port 18080 against a temp `DATA_DIR` (the API seeds the admin from env
at boot), and generates one 30 s fixture with `ffmpeg` so the seek scenario has somewhere to go.
Each scenario launches `apps/desktop/release/linux-unpacked/berrydisco` with its own `userData`
profile through `BERRYDISCO_USER_DATA_DIR`; teardown stops both processes even after a failure.

The following behaviour is current and deliberate:

- **Upload duplicate timing.** The byte-identical copy is added after the two originals settle.
  Duplicate detection is the server's (`alreadyExists` at `POST /uploads`, SEC-14); adding all
  three paths at the same instant is a race in which the worker can import both copies before
  either `tracks` row exists, and both rows then report `done` with the same `trackId`.
- **Seek.** Chromium buffers a small file whole, so a seek produces no second request. The
  scenario asserts the initial media request carried `Range: bytes=0-` and that the API answered
  `206`, then asks the same loopback proxy URL from the test process for `bytes=<size*0.7>-` and
  asserts `206` plus a matching `Content-Range` — the regression the proxy used to have.
- **Offline.** The API process is stopped and restarted by the test itself. A renderer reload
  forces every query to run again, which is what surfaces the offline badge and the retry; the
  retry refetches the route queries, and the badge recovers on the next full render (the stats
  query holds a 60 s `staleTime`).
- **Not wired yet.** axe-core (no dependency is installed, so its absence is a dependency
  decision rather than a test gap: TESTING §10 stays a manual gate for now) and the 1280/1440
  visual snapshots. Both belong to §10 and to the M2 exit checklist; the six journeys above are
  scripted and green.

The NSIS target is configured but untested on the Linux host.

### 7.4 Packaging smoke

`pnpm --filter @berrydisco/desktop package:dir`, then launch the unpacked binary under `xvfb-run`,
wait for the login heading, assert `window.berry` exists and that `node`/`require` are unreachable
from the renderer, then exit. This catches the `asar` and workspace-tracing failures that
[ADR-0001](../adr/0001-monorepo-and-toolchain.md) warns about and unit tests cannot see.

## 8. Mobile testing

```bash
cd apps/mobile
flutter analyze --fatal-infos
flutter test                                   # unit + widget, no network
flutter test integration_test/app_test.dart -d emulator-5554
flutter test --update-goldens test/golden      # deliberate rebaseline only
```

- **Widget tests never touch the network.** `dio` is replaced with `http_mock_adapter` responses
  generated from the OpenAPI examples; a test that opens a real socket fails in review.
- **Widget tests per feature**: `features/library` (grid/list, empty, error, stale badge),
  `features/player` (queue, seek, notification controls), `features/upload` (picker, progress,
  duplicate, resume after kill), `features/auth` (untrusted certificate screen, per SECURITY
  §4.2).
- **Goldens** for design-system components (button, input, list row, player bar, mini player,
  snackbar, empty state) at textScale 1.0, 1.3 and 2.0 on one pinned surface (412x915,
  `devicePixelRatio: 2.0`). Three scales because 1.3 is the Android "Large" default and 200% is
  the WCAG reflow risk.
- **`integration_test`** on a headless emulator (API 34, `-no-window`) covers four flows: login,
  upload one file, play a streamed track, and download a track for offline. Nightly and before a
  release tag; flaky by nature, which is why it is not a PR gate.

## 9. CI gates and `pnpm verify`

Job names and triggers mirror [CI_CD](../ops/CI_CD.md) §4; this table states what each job must
assert. "Blocking" means the PR cannot merge.

| Job | Asserts | Blocking |
| --- | --- | --- |
| `docs` | Internal links (`lychee --offline`), every mermaid block renders (`mmdc`), `redocly lint docs/api/openapi.yaml` | Yes |
| `lint` | `turbo run lint` (eslint + `prettier --check`) | Yes |
| `typecheck` | `turbo run typecheck` (`tsc --noEmit`, strict) | Yes |
| `unit` | `turbo run test:unit`; branch floors from §2; SEC-11 (property test) | Yes |
| `integration` | `turbo run test:integration` on the `postgres:16` service; all 27 SEC-* cases | Yes |
| `contract` | Route manifest, client regeneration + `git diff --exit-code`, `oasdiff breaking`, token snapshot | Yes |
| `flutter` | `flutter analyze --fatal-infos`, `flutter test`, goldens at 1.0/1.3/2.0 | Yes |
| `electron` | `pnpm --filter @berrydisco/desktop build` (electron-vite bundle) inside `verify`; packaging itself is exercised by `desktop-e2e` | Yes |
| `desktop-e2e` | `electron-builder --dir` + the six §7.3 journeys with `xvfb-run -a pnpm test:e2e:desktop` against a real API, worker and Postgres service; report and logs uploaded on failure | Yes |
| `build-api-image` | buildx amd64+arm64, `--sbom=true --provenance=mode=max`, Trivy HIGH/CRITICAL | Yes; pushes only on tags |
| `e2e` (nightly) | Compose stack with the `sha-` image: health, ready, login, upload→import→stream, `Range` and `416`, restic restore smoke | Advisory, opens an issue |
| `perf` (nightly) | §6 thresholds on the reference Pi 5 | Advisory, opens an issue |
| `schemathesis` (nightly) | §5 gate 3 against the compose stack | Advisory, opens an issue |
| `audit` (weekly) | `pnpm audit --prod --audit-level=high`; expired entries in `audit-exceptions.json` fail | Yes on PRs, scheduled weekly |
| `release` | Inherits the above; image publish + cosign, `electron-builder --publish`, `flutter build appbundle` | Yes |

Before pushing, a developer runs exactly one command:

```bash
pnpm verify
```

which is `turbo run lint typecheck test:unit test:integration test:contract artifacts:check` — the
six stages [ADR-0010](../adr/0010-testing-and-ci-gates.md) defines, where `artifacts:check`
regenerates clients and tokens then runs `git diff --exit-code` — plus the `flutter:analyze` and
`flutter:test` scripts that expose the Flutter project to the task runner
([ADR-0001](../adr/0001-monorepo-and-toolchain.md)). The container and browser jobs are excluded:
they need a running stack, and they are what CI adds on top.

## 10. Accessibility testing

Automated checks catch perhaps half of real issues; the manual script covers the rest. Both are
required before a release.

- **Desktop, automated:** axe-core in every Playwright scenario with `wcag2a`, `wcag2aa`,
  `wcag21aa`. Zero critical or serious violations; moderate ones need a linked issue.
- **Mobile, automated:** `expect(tester, meetsGuideline(androidTapTargetGuideline))`,
  `textContrastGuideline` and `labeledTapTargetGuideline` in every widget test that renders a
  screen. The 48 dp floor comes from `tokens.json` `size.touch-target-min`.
- **Keyboard-only script** (desktop, by hand each release): Tab reaches every interactive element
  in DOM order; focus is visible with the `border-width.focus` ring above 3:1; Escape closes the
  modal and returns focus to its trigger; the player bar is reachable from anywhere; no trap in the
  upload dialog; Space does not scroll while a control is focused.
- **Screen reader checklist** (NVDA, TalkBack): the player announces title, artist and elapsed time
  politely and never per tick; seek and volume expose `valuenow`/`valuetext`; upload progress is
  announced at start, 50%, done and failed, never per chunk; the duplicate warning is announced,
  not merely shown; every icon-only button has an accessible name.
- **Reduced motion:** set `prefers-reduced-motion` (desktop) and `MediaQuery.disableAnimations`
  (mobile) in a test and assert animations resolve to the `motion.reduced-motion` override.

## 11. Flakiness policy

A flaky test is a broken test. The rules, enforced by review:

1. **No `sleep`.** Wait on a condition: `expect.poll` (Vitest), `vi.waitFor` (RTL),
   `pumpAndSettle` with a timeout (Flutter), `page.waitForResponse` (Playwright). A timeout means
   the condition is wrong, not that the wait was too short.
2. **Max 2 retries in CI, 0 locally.** `retries: process.env.CI ? 2 : 0`. A retry is a bug report,
   not a fix ([ADR-0010](../adr/0010-testing-and-ci-gates.md)).
3. **Quarantine within 24 hours.** A flaky test gets `test.fixme` (or `skip: 'flaky: #issue'`), an
   issue link and a date, and keeps running in a non-blocking job. Fixed or deleted within 14
   days; deletion requires filing the coverage gap it leaves.
4. **Deterministic fixtures.** Fixed clocks (`vi.setSystemTime`, `withClock` in Dart), ids derived
   from the frozen clock, seeds printed on failure, and `TZ=UTC`. A test that fails only in
   another timezone is a bug in the test.
5. **No shared mutable state.** Schema per file (§3.1), no dependence on execution order, and no
   assertion on a wall-clock duration: `toBeLessThan(150)` belongs in §6, measured over a
   percentile, not in an idle unit test.

## 12. Definition of done per milestone

**M1 — backend usable.** Every MVP route — every operation in `openapi.yaml` **without**
`x-berry-milestone: M3` (playlists, collections and search are reserved, [API §13](../api/API.md))
— has an integration test for the happy path, an auth failure and a validation failure; all 27
SEC-* cases pass; the branch floors in §2 are enforced; the twelve fixtures import end to end
against a real Postgres; and the six required checks in §9 are green. No client tests exist yet.

**M2 — both clients.** Desktop: six e2e scenarios green, axe clean, visual snapshots stable,
packaging smoke green, IPC contract tests on every channel. Mobile: widget tests per feature,
goldens at three text scales, `integration_test` green twice before the release tag,
`flutter analyze --fatal-infos` clean. Contract drift stays at zero while two clients consume one
document, which is the point of [ADR-0008](../adr/0008-contract-first-api.md).

**M3 — confidence at scale.** The §6 thresholds measured on the reference Pi 5, checked against the
sizing table in [DEPLOYMENT §7](../ops/DEPLOYMENT.md) and pasted into the release notes. The offline mutation queue (playlist edits only) has replay and duplicate-delivery
tests using the same `Idempotency-Key` cases as SEC-19. The `oasdiff` gate has been exercised by a
deliberate breaking change on a scratch branch, so we know it fires. Quarantine is empty, or every
entry has an owner and a date.

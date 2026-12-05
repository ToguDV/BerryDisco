# Testing

> Status: **Accepted** (2026-12-05) · Scope: M0–M3 · Owner: maintainer
>
> Normative neighbours: [ARCHITECTURE](ARCHITECTURE.md) §4 layout, §5 flows, §10 targets;
> [SECURITY](SECURITY.md) the controls being verified; [ADR-0010](adr/0010-testing-and-ci-gates.md)
> the decision and its rejected alternatives; [ADR-0008](adr/0008-contract-first-api.md) why the
> contract is generated rather than written twice.
>
> This file is the normative gate list. `docs/ops/CI_CD.md` mirrors the job table in §11 and must
> not diverge from it; where the two disagree, this file wins and CI_CD.md is the bug.

## 1. Philosophy

**No bug is fixed without a failing test that reproduces it.** The test lands in the same commit
as the fix, and the commit message names the test. A bug report that cannot be turned into a
failing test is a feature request or a missing log line, and it is triaged as such.

The pyramid is shaped by this project's risk profile, not by symmetry:

```text
  e2e        9 scenarios      desktop 5 · mobile 4       slowest, one per critical journey
  contract   the spine        openapi lint · route manifest · schemathesis · drift · oasdiff
  integration ~60 files       api routes + repositories + migrations + jobs, real Postgres 16
  unit       ~400 files       domain pure logic, path policy, token maths, parsers, stores
```

- **Backend unit tests dominate**, because the highest-risk logic (path resolution, token
  rotation, metadata normalisation, rule evaluation) is deliberately pure and I/O-free
  ([ARCHITECTURE §5](ARCHITECTURE.md) rules 1–2). Logic that is hard to unit test is in the wrong
  layer.
- **Integration tests run against a real Postgres**, never SQLite or a mock: `tracks.sha256`
  uniqueness, `tsvector` search, advisory locks and pg-boss are the behaviour under test.
- **Contract tests are the spine.** One `openapi.yaml` generates both clients
  ([ADR-0008](adr/0008-contract-first-api.md)), and the server is asserted to match it in both
  directions, so drift is a red build rather than a runtime surprise on a phone.
- **E2E is thin but real**: both clients launched as shipped, nine scenarios total. Anything that
  can be tested one layer down is tested one layer down.
- **Test the invariant, not the implementation.** Assertions target documented behaviour
  (`docs/api/API.md`, SECURITY.md), so a refactor does not need a test rewrite.

## 2. Test matrix

| Layer | Tool | Scope | Runs where | Blocking | Target |
| --- | --- | --- | --- | --- | --- |
| Unit (server) | Vitest, node env | `domain/*`, `lib/paths`, `lib/etags`, token maths, config validation, metadata normalisation | Every PR | Yes | api ≥ 80% lines; **100% branches** on `plugins/auth`, `routes/uploads`, `lib/paths` |
| Integration (server) | Vitest + Postgres 16 container | Routes, repositories, migrations, pg-boss jobs, file moves | Every PR | Yes | Every route: 1 happy path, 1 auth failure, 1 validation failure |
| Contract | Redocly, Schemathesis, route manifest, drift check, `oasdiff` | openapi ↔ implementation ↔ generated clients | Every PR | Yes | 0 undocumented routes, 0 schema mismatches, 0 drift |
| Desktop unit | Vitest + React Testing Library + MSW | Components, TanStack Query hooks, Zustand stores, IPC schemas | Every PR | Yes | Stores and IPC ≥ 85%; components smoke (renders + a11y role assertions) |
| Desktop e2e | Playwright (`_electron`) | 5 journeys (§7.3) | Every PR | Yes | All pass, max 2 retries |
| Desktop packaging | `electron-builder --dir` + xvfb | Built app launches, reaches login, IPC bridge present | Release tags | Yes | Exit 0 within 60 s |
| Mobile unit/widget | `flutter test` | Domain, repositories, per-feature widgets, Riverpod providers | Every PR | Yes | Domain ≥ 80%; every feature has widget tests |
| Mobile golden | `flutter test` (goldens) | Design-system components at textScale 1.0 and 2.0 | Every PR | Yes | 0 pixel diffs without a deliberate rebaseline |
| Mobile integration | `integration_test` on emulator | Login, upload, play, offline | Nightly + release | Advisory nightly, blocking before release | Green twice in a row |
| Design tokens | Vitest snapshot | `tokens.json` → `tokens.css`, `tokens.g.dart` | Every PR | Yes | Byte-identical regeneration, snapshot committed |
| Accessibility | axe-core (Playwright), Flutter guidelines | Renderer screens, mobile screens | Every PR | Yes on new violations | 0 critical/serious axe violations |
| Performance | k6, seed script | Stream, browse, import | Nightly | Advisory | §6 thresholds |
| Supply chain | `pnpm audit`, Trivy, Gradle verification | Dependencies and images | Every PR | Yes | No high/critical without an unexpired exception |

## 3. Backend testing

### 3.1 Configuration

`apps/api/vitest.config.ts` defines two projects so the fast loop stays fast:

```ts
projects: [
  { test: { name: 'unit', environment: 'node', include: ['src/**/*.test.ts'] } },
  { test: { name: 'integration', include: ['test/integration/**/*.test.ts'],
            globalSetup: './test/integration/setup.ts', fileParallelism: false,
            testTimeout: 20_000 } },
]
```

Commands, from the workspace root:

```bash
pnpm --filter @berrydisco/api test:unit          # < 5 s, no containers, no network
pnpm --filter @berrydisco/api test:integration   # brings up postgres, applies migrations
pnpm --filter @berrydisco/api test -- --coverage # per-file thresholds, see §2
```

`fileParallelism: false` for integration because every file shares one schema; isolation comes
from wrapping each test in a transaction that rolls back, plus `TRUNCATE ... CASCADE` only for
tests that assert on job state outside the transaction (pg-boss writes on its own connection).

### 3.2 `packages/test-utils`

The shared toolkit, so a test never invents its own fixture:

| Export | Purpose |
| --- | --- |
| `createTestDb()` | Connects to `DATABASE_URL`, runs `drizzle-kit migrate`, returns a client plus truncation helpers |
| `startApi(overrides?)` | Boots the real Fastify app with a temp library root and a test config; returns `app`, `baseUrl`, `close()` |
| `loginAs(api)` | Logs in with the seeded user, returns `{accessToken, refreshToken, deviceId, authHeader}` |
| `buildTempLibrary(spec)` | Creates `data/{library,derived,inbox}` in `fs.mkdtemp`, materialises fixture files at given relative paths, returns `{root, cleanup}` |
| `fixtures` | Paths and metadata for the twelve audio files below |
| `frozenClock(t)` | Installs `vi.setSystemTime` and a UUIDv7 source that derives ids from the clock, so ids sort deterministically |
| `expectError(res, code, status)` | Asserts the `docs/api/API.md` §3 error envelope: `code`, `status`, `requestId`, no stack |
| `captureLogs()` | Intercepts pino output for the redaction assertions (SEC-26) |

Fixture set, from [ADR-0006](adr/0006-metadata-and-classification.md) — twelve files, binary
assets committed under `packages/test-utils/fixtures/audio/` (total < 3 MiB, generated once from
ffmpeg and hand-edited tags, never regenerated in CI):

| File | Covers |
| --- | --- |
| `01-tagged-16-44.flac` | Full tags, embedded 600 px JPEG cover |
| `02-tagged-v23.mp3` | ID3v2.3, no cover, BPM present |
| `03-untagged.mp3` | No tags at all; filename `Artist - Title.mp3` heuristic |
| `04-v24-utf8.mp3` | ID3v2.4, UTF-8 CJK title, ReplayGain tags |
| `05-va-compilation.m4a` | `albumartist = Various Artists`, distinct track artists |
| `06-multidisc.flac` | Disc 1 of 2, `track/disc` pairing |
| `07-cover-png.flac` | Embedded PNG cover, 1400 px |
| `08-cover-huge.flac` | 18 MiB embedded cover — must be dropped or downscaled, never stored raw |
| `09-truncated-id3.mp3` | Truncated tag block — parse error path, file rejected cleanly |
| `10-opus-cjk.opus` | Opus in Ogg, Vorbis comments, non-ASCII album |
| `11-pcm.wav` | RIFF `LIST INFO` only, no ID3, no cover |
| `12-aifc.aiff` | AIFC, year absent, `metadata_confidence: low` |

Negative fixtures live beside them and are asserted by SEC-12/13/23: `not-audio.flac` (a zip
archive with a FLAC extension), `oversize-declared.flac` (header claims 3 GiB), and
`bomb-cover.flac` (a compressed ID3 frame that inflates past 16 MiB).

### 3.3 Migrations

`packages/db/test/migrations.test.ts` asserts three things on an empty database: `migrate` runs
twice without error (idempotent), the resulting schema matches the Drizzle snapshot (`drizzle-kit
check`), and `pg_advisory_lock` serialises two concurrent migrate calls (the api/worker boot
race from [ARCHITECTURE §10](ARCHITECTURE.md)). A schema change without a committed migration
fails here first.

### 3.4 Fast and slow

`test:unit` runs in under 5 seconds and must stay there: it is the loop a developer runs on
save. It imports no `node:fs` beyond `memfs`, opens no socket, and touches no database. Anything
that needs a container is integration by definition, and `test:unit` failing to be fast is
treated as a bug in the test, not an accepted cost.

## 4. Mandatory security test cases

Every row is a required test. The list is the executable form of [SECURITY](SECURITY.md); a new
threat row there needs a case here, and deleting a case breaks the build. All live in
`apps/api/test/security/`, except where noted.

| ID | Case | Expected | File |
| --- | --- | --- | --- |
| SEC-01 | Expired access token (clock +901 s) | `401`, code `token_expired` | `expired-token.test.ts` |
| SEC-02 | Refresh rotation: old token after rotation | New token works; the old returns `401 invalid_grant` | `refresh-rotation.test.ts` |
| SEC-03 | Two concurrent refreshes with the same token | Exactly one `200`; the other `401`; the family is revoked afterwards | `refresh-race.test.ts` |
| SEC-04 | Reuse detection after theft | Presenting a rotated token revokes **every** token in the family; a sibling device's token also fails | `refresh-reuse.test.ts` |
| SEC-05 | Logout | Presented refresh token dies; other devices unaffected | `logout.test.ts` |
| SEC-06 | Rate limit: sixth failed login in 15 min | `429 rate_limited` with `Retry-After`, and the password is never echoed in logs | `login-ratelimit.test.ts` |
| SEC-07 | Path traversal via `original_filename` (`../../etc/passwd`) | Upload accepted as an opaque name; nothing is written outside the upload dir | `traversal-filename.test.ts` |
| SEC-08 | Path traversal via tags (`album: ../../../root`) | Stored path stays inside `data/library`; segments sanitised per SECURITY §6.2 | `traversal-tags.test.ts` |
| SEC-09 | `file_path` supplied in `PATCH /tracks/{id}` | `400 validation_error`, unknown field rejected, DB unchanged | `traversal-filepath.test.ts` |
| SEC-10 | Symlink planted inside `library/` pointing at `/etc/shadow` | `PathRejected` → `400 invalid_path`; no bytes of the target are returned | `symlink-escape.test.ts` |
| SEC-11 | NUL byte, C1 controls, `CON.mp3`, absolute path, `..` segment | All rejected by `resolveLibraryPath()`; 2000-case property test | `paths.property.test.ts` |
| SEC-12 | `not-audio.flac` (a zip with an audio extension) and a well-formed ALAC file | `415 unsupported_media_type` for the first; `422 unsupported_codec` for the second; inbox removed, no `tracks` row | `type-detection.test.ts` |
| SEC-13 | Upload whose stream exceeds `bytes_expected` | `413`, upload directory removed, no `tracks` row, no job enqueued | `oversize-upload.test.ts` |
| SEC-14 | Existing `sha256` | `409` with `alreadyExists: true` and the existing `trackId`; no job enqueued | `duplicate-sha256.test.ts` |
| SEC-15 | Bytes do not match the declared `sha256` | `422 checksum_mismatch`, no `tracks` row | `checksum-mismatch.test.ts` |
| SEC-16 | Mutated access token payload | `401 invalid_token`; the signature check runs before claim checks | `forged-token.test.ts` |
| SEC-17 | `alg: none` header, and HS256 token signed with a different secret | `401`; verification never falls back to an unpinned algorithm | `alg-none.test.ts` |
| SEC-18 | Valid signature, `aud` absent or wrong | `401 invalid_token` | `wrong-audience.test.ts` |
| SEC-19 | `Idempotency-Key` replay of `POST /uploads` and `POST /imports` | Same `importId`, one row, never a `5xx` | `idempotency.test.ts` |
| SEC-20 | Unsatisfiable `Range: bytes=999999999-` | `416` with `Content-Range: bytes */<size>` | `range.test.ts` |
| SEC-21 | `If-None-Match` with the current ETag | `304`, no body, `ETag` present | `etag.test.ts` |
| SEC-22 | `GET /tracks/{id}/stream` without `Authorization` | `401`; no anonymous media route exists (invariant 1) | `anonymous-stream.test.ts` |
| SEC-23 | `bomb-cover.flac` (inflates past 16 MiB) | Track imports, artwork dropped, process RSS stays under the cap | `zip-bomb-cover.test.ts` |
| SEC-24 | Preflight from `https://evil.example` | No `Access-Control-Allow-Origin` header; `credentials` never granted | `cors.test.ts` |
| SEC-25 | Token supplied as `?token=` or a cookie | `400` / ignored, and never read as credentials | `token-location.test.ts` |
| SEC-26 | Any auth failure, full log capture | No `Authorization` value, password, or refresh token in any log field (invariant 3) | `log-redaction.test.ts` |
| SEC-27 | Login with a non-existent email | Identical body and code to a wrong password; response time within 15% (timing test, 20 samples) | `login-timing.test.ts` |

## 5. Contract testing

Five independent gates, because each catches a different class of drift:

1. **Lint**: `pnpm exec redocly lint docs/api/openapi.yaml` — rules from `redocly.yaml`
   (`operation-4xx-response`, `no-unused-components`, `operation-operationId`,
   `security-defined`). A new path without an error response fails.
2. **Route manifest**: `apps/api/test/contracts/manifest.test.ts` reads
   `app.printRoutes()` and compares it to `Object.keys(openapi.paths)` after substituting
   Fastify's `:id` for `{id}`. Both directions: an undocumented route **and** a documented route
   that does not exist fail the test. This is the gate that makes "the contract is the source of
   truth" true rather than aspirational.
3. **Property-based conformance**: `pnpm exec schemathesis run docs/api/openapi.yaml
   --base-url http://localhost:8080/api/v1 --header "Authorization: Bearer $TOKEN" --checks all
   --hypothesis-max-examples 50 --stateful=links`. Runs nightly against the compose stack, not on
   every PR (too slow); failures open an issue with the shrunk case attached.
4. **Generated-client drift**: `pnpm contracts:generate && git diff --exit-code -- apps/mobile/lib/api
   apps/desktop/src/api`. Regenerating must be a no-op, so a stale client is impossible to merge.
5. **Compatibility diff**: `pnpm exec oasdiff breaking --base origin/main:docs/api/openapi.yaml
   docs/api/openapi.yaml` on every PR. A breaking change inside `/api/v1` fails unless the PR also
   bumps the version, which per [ARCHITECTURE §7](ARCHITECTURE.md) is a new ADR.

Consumers are tested against the contract, not against the server: MSW handlers (desktop) and
`http_mock_adapter` (mobile) are generated from `openapi.yaml` examples, so a shape change breaks
the client tests in the same PR that changes the schema.

## 6. Performance and load

Thresholds come from [ARCHITECTURE §10](ARCHITECTURE.md) and are asserted in the nightly job
`perf`, which reports to the job summary and fails the *nightly* run, never a PR. The three
targets and where they are measured:

| Target | Assertion | How |
| --- | --- | --- |
| Library browse p95 < 150 ms at 20k tracks | `http_req_duration{scenario:browse} p(95)<150` | k6 against a seeded DB (`scripts/seed/perf-library.ts --tracks 20000`) |
| Stream TTFB < 300 ms on LAN | `http_req_waiting{scenario:stream} p(95)<300` | k6, 10 concurrent range requests, 1 MiB prefix each |
| Import > 40 tracks/min on a Pi 5 | Wall clock for 100 fixture files through the real pipeline | `scripts/bench/import.ts`, run on the reference Pi 5, result recorded in the PR that changes the import path |

```js
// docs/qa/perf/stream.js — sketch, not the final script
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  scenarios: { stream: { executor: 'constant-vus', vus: 10, duration: '60s' } },
  thresholds: {
    http_req_waiting: ['p(95)<300'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const res = http.get(`${__ENV.BASE_URL}/api/v1/tracks/${__ENV.TRACK_ID}/stream`, {
    headers: { Authorization: `Bearer ${__ENV.TOKEN}`, Range: 'bytes=0-1048575' },
  });
  check(res, { 'status is 206': (r) => r.status === 206, 'has content-range': (r) => !!r.headers['Content-Range'] });
}
```

Desktop cold start (< 2 s) is measured by the packaging smoke test, which records
`performance.now()` at first paint of the login screen and asserts the budget in the release job.

## 7. Desktop testing

### 7.1 Components and stores

Vitest with React Testing Library. Assertions are on roles, accessible names, and visible text —
never on CSS classes or component internals. MSW serves fixture responses generated from the
OpenAPI examples. Zustand stores are tested directly (queue transitions, shuffle/repeat,
optimistic tag edit with rollback) because that is where real bugs live.

### 7.2 IPC contract

The preload bridge and the main handlers share Zod schemas in `packages/contracts`. A test asserts
three things: every channel exposed by `contextBridge` has a registered `ipcMain.handle`, every
handler validates its payload with the same schema the preload used, and a handler throws rather
than coercing on invalid input. A channel added on one side only fails the build.

### 7.3 E2E (Playwright, Electron driver)

`_electron.launch({ args: ['.'], env: { BERRYDISCO_API_URL: 'http://localhost:8080' } })` against
a seeded compose stack. Five scenarios, deliberately:

1. **Login** — wrong password shows the generic error; correct password reaches the library.
2. **Upload** — three files, one of which is a duplicate: two progress rows, one row reporting
   "already in library", no 5xx, and `GET /imports/{id}` polled to `done`.
3. **Play and seek** — click a track, assert `currentTime` advances, seek to 70%, assert playback
   continues (this is the `Range` regression test the browser cannot write for us).
4. **Offline banner** — stop the API container, assert the offline state appears and a retry
   restores it; nothing is lost from the queue.
5. **Tag edit** — rename an album, assert the list updates and the file is **not** moved on disk
   ([ADR-0005](adr/0005-audio-storage-and-streaming.md)).

axe-core runs inside every scenario (`new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa',
'wcag21aa'])`), so accessibility regressions fail the same test as functional ones.

### 7.4 Packaging smoke

`pnpm --filter @berrydisco/desktop package:dir` then launch the unpacked binary under `xvfb-run`,
wait for the login heading, assert `window.berry` exists, assert `node` is not reachable from the
renderer, then exit. This catches the `asar`/workspace-tracing failures that
[ADR-0001](adr/0001-monorepo-and-toolchain.md) warns about and that unit tests cannot see.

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
  `features/player` (queue, seek, notification controls via `audio_service` tester),
  `features/upload` (picker, progress, duplicate, resume after kill), `features/auth` (untrusted
  certificate screen, per SECURITY §4.2).
- **Goldens** for design-system components (button, input, list row, player bar, mini player,
  snackbar, empty state) at `textScaleFactor` 1.0 and 2.0, on a single pinned device size
  (`flutter_test` surface 412x915, `devicePixelRatio: 2.0`). Two scales because 200% text is the
  WCAG reflow risk and the cheapest early warning.
- **`integration_test`** on a headless emulator (API 34, `-no-window`) covers login, upload of one
  file, playback of a streamed track, and the offline banner. Runs nightly and before a release;
  flaky by nature, which is why it is not a PR gate.

## 9. Accessibility testing

Automated checks catch perhaps half of real issues; the manual script covers the rest, and both are
required before a release.

- **Desktop, automated:** axe-core in every Playwright scenario, `wcag2a`/`wcag2aa`/`wcag21aa`
  tags. Zero critical or serious violations allowed; moderate violations need an issue link.
- **Mobile, automated:** `expect(tester, meetsGuideline(androidTapTargetGuideline))`,
  `textContrastGuideline`, and `labeledTapTargetGuideline` in every widget test that renders a
  screen. The 48 dp minimum comes from `tokens.json` `size.touch-target-min`.
- **Keyboard-only script** (desktop, run by hand each release): Tab reaches every interactive
  element in DOM order; focus is visible (the token `border-width.focus` ring has a 3:1 contrast
  floor); Escape closes the modal and returns focus to its trigger; the player bar is reachable
  from anywhere; no keyboard trap in the upload dialog; `Space` does not scroll while a control
  is focused.
- **Screen reader checklist** (NVDA on Windows, TalkBack on Android): the player announces track
  title, artist and elapsed time at a polite rate and does not spam on every tick; seek and volume
  are adjustable with the standard gestures and expose `valuenow`/`valuetext`; upload progress is
  announced at meaningful milestones (start, 50%, done, failed) and not per chunk; the duplicate
  warning is announced, not merely shown; every icon-only button has an accessible name.
- **Reduced motion:** set `prefers-reduced-motion` (desktop) and `MediaQuery.disableAnimations`
  (mobile) in a test and assert animations resolve to the `motion.reduced-motion` override.

## 10. Flakiness policy

A flaky test is a broken test. The rules, enforced by review:

1. **No `sleep`.** Wait on a condition: `expect.poll` (Vitest), `await vi.waitFor` (RTL),
   `pumpAndSettle` with a timeout (Flutter), `page.waitForResponse` (Playwright). A timeout in a
   test means the condition is wrong, not that the wait was too short.
2. **Max 2 retries in CI, 0 locally.** Playwright `retries: process.env.CI ? 2 : 0`. A test that
   needs a retry twice in a week is quarantined, not retried harder.
3. **Quarantine is a directory, not a policy.** A flaky test moves to `test/known-flaky/`, keeps
   running in a non-blocking job, and carries an issue link and a date. Quarantine over 14 days
   without progress deletes the test and files the coverage gap.
4. **Deterministic fixtures.** Fixed clocks (`vi.setSystemTime`, `withClock` in Dart), fixed ids
   (UUIDv7 derived from the frozen clock), fixed random seeds printed on failure, and a fixed
   `TZ=UTC`. A test that fails only in a different timezone is a bug in the test.
5. **No shared mutable state.** Each integration file gets a clean schema or a rolled-back
   transaction; no test depends on another's rows or on execution order.
6. **Assert on outcomes, not timings.** `expect(duration).toBeLessThan(150)` does not belong in a
   unit test; it belongs in §6 where it is measured with a percentile over many requests.

## 11. CI gates and `pnpm verify`

The table is the normative list; `docs/ops/CI_CD.md` mirrors it. "Blocking" means the PR cannot
merge; "advisory" means the result is reported and a human decides.

| Job | Command | Blocking |
| --- | --- | --- |
| install | `pnpm install --frozen-lockfile` | Yes |
| lint | `turbo run lint` (eslint + prettier check) | Yes |
| typecheck | `turbo run typecheck` (`tsc --noEmit`, strict) | Yes |
| unit (server) | `turbo run test:unit` | Yes |
| integration (server) | `turbo run test:integration` | Yes |
| security cases | `pnpm --filter @berrydisco/api test:security` (§4) | Yes |
| contract lint | `redocly lint docs/api/openapi.yaml` | Yes |
| route manifest | `pnpm --filter @berrydisco/api test:contracts` | Yes |
| client drift | `pnpm contracts:generate && git diff --exit-code` | Yes |
| contract compatibility | `oasdiff breaking` against the base branch | Yes |
| design tokens | `pnpm --filter @berrydisco/design-tokens test` (snapshot) | Yes |
| desktop unit | `turbo run test --filter=@berrydisco/desktop` | Yes |
| desktop e2e | `playwright test --project=electron` | Yes |
| desktop packaging | `electron-builder --dir` + `xvfb-run` smoke | Yes on release tags |
| mobile analyze | `flutter analyze --fatal-infos` | Yes |
| mobile test + goldens | `flutter test` | Yes |
| mobile integration | `flutter test integration_test -d emulator-5554` | Advisory nightly, blocking before release |
| audit | `pnpm audit --prod --audit-level=high` | Yes |
| image scan | `trivy image --severity HIGH,CRITICAL --exit-code 1` | Yes on release tags |
| schemathesis | nightly, against the compose stack | Advisory |
| perf | nightly k6 + import benchmark | Advisory |
| dependency review | Renovate/Dependabot PR checks | Advisory except security advisories |

Before pushing, a developer runs exactly one command: `pnpm verify`, which is `turbo run lint
typecheck test:unit test:integration test:contracts build` plus `flutter:analyze` and `flutter:test`
through the task runner ([ADR-0001](adr/0001-monorepo-and-toolchain.md)). It is the CI set minus the
container jobs that need a clean environment; if it passes and CI fails, the difference is a
missing fixture, not a missing check.

## 12. Definition of done per milestone

**M1 — backend usable.** Every `/api/v1` route in [ARCHITECTURE §7](ARCHITECTURE.md) has an
integration test for the happy path, an auth failure and a validation failure; all 27 SEC-* cases
pass; coverage gates (§2) enforced; the 12 fixtures import end to end against a real Postgres;
contract lint, route manifest and drift are blocking. No client tests exist yet, and that is
correct.

**M2 — both clients.** Desktop: 5 e2e scenarios green, axe clean, packaging smoke green, IPC
contract tests on every channel. Mobile: widget tests per feature, goldens at both text scales,
`integration_test` green twice in a row before the release tag, `flutter analyze --fatal-infos`
clean. Contract drift stays at zero while two clients consume the same document, which is the
point of [ADR-0008](adr/0008-contract-first-api.md).

**M3 — confidence at scale.** Performance thresholds from §6 measured on the reference Pi 5 and
recorded in `docs/ops/BENCHMARKS.md`. The offline mutation queue (playlist edits only) has replay
and duplicate-delivery tests using the same `Idempotency-Key` cases as SEC-19. Contract
compatibility diff has been exercised by at least one deliberate breaking change on a scratch
branch, so we know the gate works. Quarantine list is empty or each entry has an owner and a date.

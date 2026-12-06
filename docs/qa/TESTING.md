# Testing

> Status: **Accepted** (2026-12-05) · Scope: M0–M3 · Owner: maintainer
>
> Normative neighbours: [ARCHITECTURE](../ARCHITECTURE.md) §4 layout, §5 flows, §10 targets;
> [SECURITY](../SECURITY.md) the controls being verified; [API](../api/API.md) the contract the
> tests assert against; [ADR-0010](../adr/0010-testing-and-ci-gates.md) the decision and its
> rejected alternatives; [ADR-0014](../adr/0014-contract-source.md) why one hand-maintained
> OpenAPI document feeds generated types and both clients.
>
> This file is the normative gate list; [CI_CD](../ops/CI_CD.md) §4 owns the job definitions and
> must not diverge from §9 here. Where the two disagree, this file wins and CI_CD.md is the bug.

## 1. Philosophy

**No bug is fixed without a failing test that reproduces it.** The test lands in the same commit
as the fix. A bug report that cannot be turned into a failing test is a feature request or a
missing log line, and it is triaged as such.

The pyramid is shaped by this project's risk profile, not by symmetry:

```text
  e2e        6 scenarios     desktop 6 · mobile 0 (no integration_test/ yet)
  contract   2 checks        contract:check + the route-table test (§5)
  integration 11 files       api routes, tag write-back, upload edges/throughput/batch status, worker batching/shutdown, real Postgres 16
  unit        4 files        contract shapes, path policy, tag writers, rule serialisation
```

Counts are from `pnpm test` at 2026-12-05 19:31: **12 files, 84 cases**, all green, 20.6 s wall
clock with Postgres on `127.0.0.1:55432`. They are a timestamp, not a constant: the security suite
(§4) and a worker tag-reaper suite landed after that run, so expect the totals to grow. The numbers
in §2's Target column that are not counts are **targets, not measurements**: no coverage tool is
configured (§3.1).

- **Backend unit tests dominate**, because the highest-risk logic (path resolution, token
  rotation, metadata normalisation, rule evaluation, range parsing) is deliberately pure and
  I/O-free ([ARCHITECTURE §5](../ARCHITECTURE.md) rules 1–2). Logic that is hard to unit test is
  in the wrong layer.
- **Integration tests run against a real Postgres**, never SQLite or a mock: `tracks.sha256`
  uniqueness, `tsvector` search, advisory locks and pg-boss are the behaviour under test.
- **Contract tests are the spine.** One hand-maintained `openapi.yaml` feeds the generated
  TypeScript types and both clients ([ADR-0014](../adr/0014-contract-source.md)), and the server is
  asserted to match it in both directions, so drift is a red build rather than a runtime surprise
  on a phone.
- **E2E is thin but real**: the desktop app is launched as shipped, six scenarios in total. The
  mobile half does not exist yet (`apps/mobile` has no `integration_test/`); anything that can be
  tested one layer down is tested one layer down.
- **Test the invariant, not the implementation.** Assertions target documented behaviour
  ([API](../api/API.md), [SECURITY](../SECURITY.md)), so a refactor does not need a test rewrite.
- **Coverage is a signal, not a gate** — except the security-critical paths in §2
  ([ADR-0010](../adr/0010-testing-and-ci-gates.md)). Today there is no coverage reporter at all
  (§3.1), so every percentage below is a target to be measured, not a measured number.

## 2. Test matrix

| Layer | Tool | Scope | Runs where | Blocking | Target |
| --- | --- | --- | --- | --- | --- |
| Unit (server/packages) | Vitest, node env, root `vitest.config.ts` | `packages/contracts`, `packages/fs`, `apps/worker/src/tags` (tag writers over temp files), the desktop rule serialiser. 4 files, 36 cases | Every PR, `pnpm test` | Yes | **No line or branch floor is measured today** — no coverage reporter is installed (§3.1). The floor ADR-0010 asks for (api ≥ 80% lines, 100% of `domain/` and `lib/ranges.ts` branches) becomes a gate the commit that adds `@vitest/coverage-v8` with `coverage.thresholds` |
| Integration (server) | Vitest + Postgres 16 (service container or `pnpm test:db`) | `apps/api/test/integration/**` (9 files, 53 cases: auth, library, playlists, playback, tags, upload edges, upload throughput, batch import status, contract) and `apps/worker/test/integration/**` (2 files, 13 cases: batching, pg-boss retries, SIGTERM, tag reaper). 11 files, 66 cases | Every PR, `pnpm test` (or `pnpm test:integration` for the API half only) | Yes | Every MVP route: 1 happy path, 1 auth failure, 1 validation failure |
| Security | Vitest, `apps/api/test/security/**` | **In progress, not a gate yet.** Four suites exist (2026-12-05): `auth-tokens`, `refresh-sessions`, `login-lockout`, `uploads-security` plus `support.ts`. They reference 17 of the 27 IDs in §4 — SEC-01 … SEC-07, SEC-12 … SEC-18, SEC-25 … SEC-27. Missing: SEC-08 … SEC-11 (path traversal, symlink escape, `resolveLibraryPath` property test) and SEC-19 … SEC-24 (idempotency, `Range`/`416`, ETag, anonymous stream, cover bomb, CORS). `packages/fs/src/fs.test.ts` covers `resolveLibraryPath` rejection cases, but not the 2000-case property test §4 describes | Part of `pnpm test`; blocking once complete | No — 10 of 27 do not exist, so the suite cannot be called green | All 27 pass, and each case file is named in §4 |
| Contract | `pnpm contract:check` + `apps/api/test/integration/contract.test.ts` | The document resolves, every operation has an id and a row in `API.md`, committed types are current, and the Fastify route table equals the documented operations | Every PR, inside `pnpm verify` | Yes | 0 undocumented routes, 0 stale generated types |
| Contract doc lint and fuzzing | **not installed** | `redocly` (no `redocly.yaml`), `oasdiff`, `schemathesis`, `prism`, client-regeneration diff: none of these is a dependency or a CI job | — | No | Planned (§5) |
| Desktop unit | Vitest | **Ten** files: `components/RuleEditor.test.ts` (4), `lib/upload-copy.test.ts` (7), `lib/upload-summary.test.ts` (5: the drawer's counts in one pass), `lib/uploads-cache.test.ts` (18: the delta reducer), `lib/upload-expiry.test.ts` (8: the five-second retirement), `main/upload-engine.test.ts` (26: flush, chunk ranges, poll scheduler, 429 gate, hash workers), `main/selection.test.ts` (11: the folder walk and the one skip count), `shared/codecs.test.ts` (14: the codec→extension filter), `shared/external-links.test.ts` (9), `hooks/useUploadSkips.test.ts` (2). No React Testing Library, no MSW, no store tests | Every PR, `pnpm test` | Yes (as far as it goes) | Stores ≥ 85% is a **target, unmeasured**; components are untested |
| Desktop e2e | Playwright `_electron` against the packaged app, `pnpm test:e2e:desktop` | 6 journeys (§7.3), 6 spec files in `apps/desktop/e2e/specs/` | `desktop-e2e` job; every PR | Yes | All pass, max 2 retries |
| Desktop visual | **not implemented** | No Playwright snapshot is committed and the config enables none | — | No | Planned (§7.3) |
| Mobile unit/widget | `flutter test` | 19 spec files, 153 tests (`test/{core,domain,features,android}/**`), plus 4 `test/support/` fakes; `flutter analyze --fatal-infos` and the Dart client regeneration diff run in the same job | `mobile` job, gated by `changes` ([CI_CD](../ops/CI_CD.md) §6) | Yes | `domain/` ≥ 80% is a **target, unmeasured** (no `--coverage` invocation, no lcov threshold) |
| Mobile format | `scripts/check-mobile-format.sh` (`dart format --output=none --set-exit-if-changed`) | The 119 hand-written Dart files; `lib/api/**` (91 generated files) and `**/*.g.dart` are excluded (§8.1) | Every PR touching the client | Yes | 0 files reformatted; the script is idempotent, so a second run is a no-op |
| Mobile golden | `flutter test` (goldens) | Design-system components at textScale 1.0, 1.3, 2.0 | Not run — no goldens are committed yet (§8.1) | No, until the first deliberate rebaseline lands | 0 pixel diffs without a deliberate rebaseline |
| Mobile integration | `integration_test` on emulator | 4 flows (§8) | Not run — no `integration_test/` and no emulator job exist (§8.1) | No; advisory once it exists | Green twice in a row |
| Design tokens | `git diff --exit-code` after regeneration | `pnpm tokens` → `apps/mobile/lib/design/tokens.g.dart` + `packages/design-tokens/dist` | Every PR, inside `pnpm verify` (step 7) | Yes | Byte-identical regeneration |
| Accessibility | **not implemented** | No axe-core dependency, no `meetsGuideline` call in any widget test | — | No | §10 is a manual script until the dependencies land |
| Performance | **not implemented as a gate** | No k6 script, no nightly job. `scripts/bench-browse.ts` and `scripts/bench-import.ts` exist as developer tools; §6 records one local browse run | By hand | No | §6 |
| Supply chain | **manual** | `pnpm audit` is not wired into CI; no Trivy step, no `audit-exceptions.json` | — | No | Planned (§9) |

## 3. Backend testing

### 3.1 Configuration

There is one `vitest.config.ts`, at the workspace root. There is no `apps/api/vitest.config.ts`, no
`projects` array and no `globalSetup` hook; nothing starts Postgres or applies migrations for you.
The real config, in full, is the resolution aliases (`@berrydisco/*` → each package's `src/index.ts`)
plus:

```ts
include: ['apps/**/*.test.{ts,tsx}', 'packages/**/*.test.{ts,tsx}'],
exclude: ['**/node_modules/**', '**/dist/**'],
environment: 'node',
fileParallelism: false,   // one shared database, truncated between files
testTimeout: 30_000,
hookTimeout: 60_000,
env: { NODE_ENV: 'test', LOG_LEVEL: 'silent' },
```

`fileParallelism: false` is the isolation strategy: every integration file truncates the tables it
uses (`resetDatabase()` in §3.2) instead of owning a schema, so files must not overlap. There is no
per-file schema, no transaction rollback and no migration step in a global hook.

Commands, from the workspace root (names from `package.json`, all of them real):

```bash
pnpm test               # vitest run: unit + integration + security; needs Postgres (12 files / 84 cases on 2026-12-05)
pnpm test:unit          # vitest run --exclude '**/test/integration/**': 4 files, 36 cases, no database
pnpm test:integration   # vitest run apps/api/test/integration: the API half only (7 files, 40 cases)
pnpm test:db            # disposable Postgres 16 on 127.0.0.1:55432 (docker), what the above expect
pnpm test:e2e           # alias for test:e2e:desktop (§7.3; builds and packages first)
```

Two consequences worth stating, because the names mislead:

- **`pnpm test:integration` does not run the worker suites.** They live in
  `apps/worker/test/integration/**` (`concurrency.test.ts`, 8 cases, plus a `tag-reaper.test.ts`
  that landed after the count above) and are reached only by `pnpm test` — which is what
  `pnpm verify` and the CI `verify` job run.
- **`pnpm test:unit` excludes every `**/test/integration/**` path**, so it is fast and
  database-free but not a complete unit run: the worker's integration file leaves with it. It is a
  loop for the pure packages, not the gate.

There is **no coverage configuration**: no `@vitest/coverage-v8`, no `coverage` block, no
threshold and no reporter. The percentages in §2 are the floors ADR-0010 asks for, and they would
be measured by adding that provider with `coverage.thresholds.{lines,branches}` and running
`pnpm test --coverage`; until then nothing fails on coverage, and a number quoted anywhere in this
repository is a target.

### 3.2 `packages/test-utils`

The shared toolkit (`packages/test-utils/src/index.ts`, nine exports). It is what
`apps/api/test/helpers.ts` builds on, and the API harness is the thing tests actually import:

| Export | What it really does |
| --- | --- |
| `TEST_DATABASE_URL` | `TEST_DATABASE_URL` → `DATABASE_URL` → `postgres://berrydisco:test@localhost:55432/berrydisco_test` |
| `MIGRATIONS_DIR` | Absolute path to `packages/db/migrations` |
| `TEST_ADMIN_EMAIL`, `TEST_ADMIN_PASSWORD` | The seeded single user (`owner@example.com`) |
| `makeTestConfig(overrides?)` | A full `AppConfig` plus a `mkdtemp` data directory; returns `{config, dataDir, cleanup}`. Not a server |
| `openTestDatabase(url?)` | Opens a pooled `postgres` client **and runs `migrate()`** so the schema is current |
| `resetDatabase(sql)` | `TRUNCATE` over 14 mutable tables, `CASCADE` |
| `seedAdmin(sql, config)` | Inserts the admin from config (Argon2id) |
| `fixture(name)` | Absolute path to `test/fixtures/<name>` |

`apps/api/test/helpers.ts` adds `createHarness()`: it boots the real Fastify app with
`app.listen({port: 0})` against the test config, wires a synchronous in-process `enqueue` (so
`import.upload`, `import.scan` and `tags.write` run without pg-boss), and exposes
`{app, sql, config, baseUrl, dataDir, workerCtx, awaitTagWrites, close}`. Requests go over a real
socket through `call(baseUrl, method, path, {token, body, headers})`, which returns
`{status, body, headers, text}`; `app.inject()` is not used. That is the whole harness. There is no
`startApi`, `loginAs`, `buildTempLibrary`, `frozenClock`, `expectError` or `captureLogs`.

The fixture set is **six** audio files, 132 KB in total, committed under `test/fixtures/` (no LFS,
no generator in CI):

| File | Covers |
| --- | --- |
| `01-test-track.flac` | FLAC, complete tags, embedded PNG cover; the tag-writer happy path |
| `02-mp3-track.mp3` | MP3, ID3v2.4 tags, no cover |
| `03-alac.m4a` | ALAC in MP4; must be rejected at import with `unsupported_codec` |
| `04-untagged.mp3` | MP3 with no tags; filename fallback and `metadataConfidence: low` |
| `05-second-track.flac` | Second FLAC with distinct bytes and tags (two-track libraries) |
| `06-aac-faststart.m4a` | AAC in MP4 with `moov` before `mdat`; forces the writer to shift chunk offsets |

[`test/fixtures/README.md`](../../test/fixtures/README.md) is the source of that table and carries
the `ffmpeg` command that regenerates the files. There are **no negative fixtures**: no
`not-audio.flac`, no `alac-in-m4a.m4a` (the real `03-alac.m4a` plays that role), no
`oversize-declared.flac`, no `bomb-cover.flac`. The cases that need one synthesise bytes in the
test (`apps/api/test/integration/uploads-edge.test.ts`, `apps/worker/src/tags/tags.test.ts`).

### 3.3 Migrations

There is **no `packages/db/test/migrations.test.ts`**. Migrations are applied by
`openTestDatabase()` (§3.2) at the start of each integration file, and proved indirectly in three
ways:

- A clean database migrates and every route then answers: if a migration is missing, the API tests
  fail on a missing column rather than on a migration assertion.
- `pnpm db:migrate` (`tsx packages/db/src/migrate-cli.ts`) is what `docker compose up` runs; it
  takes a `pg_advisory_lock` so the api and worker boot race serialises, and it is idempotent by
  construction.
- Dependency order is checked by `drizzle-kit` only when someone runs it by hand: there is no
  snapshot check in CI.

So the four assertions this section used to claim (idempotent double-run, snapshot equality,
concurrent-lock serialisation, `503` from `/health/ready` while migrations are pending) are
**not written down as tests**. The first two are exercised indirectly; the last two are not
verified anywhere and belong in the gap list below.

### 3.4 Fast and slow

`pnpm test:unit` is the fast loop (4 files, 36 cases, sub-second of compute). It opens no socket and
no database, but it is **not** sandboxed: `packages/fs/src/fs.test.ts` and
`apps/worker/src/tags/tags.test.ts` write into real `mkdtemp` directories on the host filesystem,
because path rejection and byte-for-byte tag rewriting are exactly what must be tested against a
real FS. `memfs` is not a dependency. A test that needs Postgres, a queue or the Fastify app is
integration and belongs in `test/integration/**`.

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
| same | Write a WAV (synthesised in the test, not a fixture) | `TagWriteUnsupported` / `unsupported_container`, file bytes unchanged (the `RIFF` header is asserted). The `*.tmp` assertion belongs to the abort case below, which is the only one that checks the directory listing |
| same | Abort before `rename()` | Original file unchanged, no `*.tmp` left in the directory |
| `apps/api/test/integration/tags.test.ts` | `PATCH` returns before the write | `200` with `tagWriteStatus: "pending"` |
| same | Poll after the job | `written`, new `sha256`, file tags updated, `file_path` unchanged |
| same | Re-upload the edited bytes and the pre-edit copy | Both report a duplicate of the same `trackId`; `alreadyExists` / 409 as in SEC-14 |
| same | A pre-edit copy reappears in `data/library` | `import.scan` skips it (digest history), no second row |
| same | Re-import of the pre-edit copy with no declared digest | The worker resolves the superseded digest; the import succeeds against the existing `trackId` |
| same | `PATCH` a WAV | `tagWriteStatus: "unsupported"`, `tagWriteError: "unsupported_container"`, index edit kept |
| same | Directory not writable | `tagWriteStatus: "failed"`, `tagWriteError: "read_only"`, file unchanged |
| same | A failed write | No stale digest is kept in the response |
| same | Delete every row, rescan | The edited title comes back from the file (P1) |
| same | Crash window: file renamed, digest not committed | `reapTagWrites()` adopts the file digest and keeps the old one in `track_content_hashes` |
| same | Capability list after the feature ships | `/server/info` advertises tag write-back and the response stays additive |

### 3.6 Worker batching and shutdown

The worker consumes `import.upload` in batches of `WORKER_CONCURRENCY` concurrent handlers, each
settled on its own ([ARCHITECTURE §5.4](../ARCHITECTURE.md)). The tests live in
`apps/worker/test/integration/` and are part of `pnpm test` (they need a real Postgres, so they are
excluded from `test:unit`). They use the real pg-boss queue and the real import pipeline; the
2026-12 regression they were written for is "one throw settles the whole batch, so one bad file
retries its healthy siblings".

| File | Case | Expected |
| --- | --- | --- |
| `apps/worker/test/integration/concurrency.test.ts` | One job of a batch throws | That job is `failed`; every sibling is `completed`; the handler promise resolves |
| same | 9 jobs, `WORKER_CONCURRENCY=1` then `3` | Peak handlers equal the limit exactly, and are never above it |
| same | Handler rejects (unhandled promise inside a batch) | Becomes that job's `failed` result; no rejection escapes the batch |
| same | `WORKER_CONCURRENCY=8` | Clamped to `MAX_PARALLEL_IMPORTS` (4) |
| same | Real pg-boss batch of 4, one upload missing its chunk | 3 `import_jobs` rows `succeeded` with `attempts = 1`; only the poisoned job is `retry`; its siblings' pg-boss `retry_count` stays 0 |
| same | Two poisoned jobs in a batch of 4 | Both stay `queued` with `attempts = 1`; both healthy jobs finish once |
| same | `SIGTERM` while two imports are in flight | Jobs stop being claimed; `offWork` does not return until both handlers settle; all jobs `completed`, no `active`/`created` job rows, every `tracks` row has its file, every inbox staging directory is gone (M1 exit criterion 6) |
| same | The real entrypoint (`node --import tsx apps/worker/src/worker.ts`) gets `SIGTERM` mid-batch | Exits `0`; no `pgboss.job` row left `active`, no `import_jobs` row left `running`, the claimed imports are finished with their files, nothing staged as `assembled.bin` |

Throughput is measured with `scripts/bench-import.ts` (fixtures, real pg-boss, real worker) at
`CONCURRENCY=1,2,4`; the numbers and the command are in [`CHANGELOG.md`](../../CHANGELOG.md). It is a
developer tool, not a gate: it truncates the database it points at.


## 4. Mandatory security test cases

Every row is required. This list is the executable form of [SECURITY](../SECURITY.md): a new
threat there needs a case here, and deleting a case breaks the build. Files live in
`apps/api/test/security/` and run in the `integration` project.

The fourth column names the executable case: `covered by <file>::<test name>` or
`not implemented` with the reason. The suite is driven by `apps/api/test/helpers.ts`
(`createHarness`, real Postgres) and `apps/api/test/security/support.ts` (forged tokens, log
capture, filesystem walk). Four cases are red on purpose (§4.1): each failure is a reported
defect, named in the test title, and is not a reason to weaken the case. 87 tests, 83 green.

| ID | Case | Expected | File |
| --- | --- | --- | --- |
| SEC-01 | Expired access token (clock +901 s) | `401 token_expired` | covered by `auth-tokens.test.ts`::«SEC-01 rejects a token 961 s after issue», «SEC-01 rejects a token whose exp is already in the past», plus the control case «SEC-01 accepts a token minted from the live session». `vi.setSystemTime` cannot move jose (it captures its clock at import), so the token is moved instead of the clock. |
| SEC-02 | Refresh rotation: the previous token after a successful refresh | New token works; the old one returns `401 invalid_grant` | covered by `refresh-sessions.test.ts`::«SEC-02 rotates the token and rejects the previous one with invalid_grant», «SEC-02 answers every refresh failure with the same code and no detail» |
| SEC-03 | Two concurrent refreshes with the same token | Exactly one `200`; the other `401 invalid_grant`; the family is revoked afterwards | covered by `refresh-sessions.test.ts`::«SEC-03 lets exactly one of two concurrent refreshes win and revokes the family» |
| SEC-04 | Reuse detection after theft | Presenting a rotated token revokes **every** token in the family; a sibling device's token also fails | covered by `refresh-sessions.test.ts`::«SEC-04 revokes every token in the family when a rotated token is presented», «SEC-04 burns the whole family even when the attacker replays the newest token». The row's "sibling device" clause contradicts SECURITY §5.2 and API §3.1, which scope reuse revocation to the family; `«SEC-04 revokes only the affected family…»` asserts the contract instead. |
| SEC-05 | Logout | `204`; the presented refresh token dies; other devices unaffected. `{allDevices: true}` kills all | covered by `refresh-sessions.test.ts`::«SEC-05 revokes the presented refresh token and leaves other devices alone», «SEC-05 kills every session with allDevices», «SEC-05 rejects a logout with no target and requires an access token» |
| SEC-06 | Sixth failed login inside 15 min | `429 rate_limited` with `Retry-After`; no password or token in the logs | covered by `login-lockout.test.ts`::«SEC-06 answers the sixth failed attempt with 429 rate_limited and Retry-After», «…locks the account even when the password becomes correct», «…keeps the lockout across a restart», «…counts per client IP as well as per account», «…escalates to one hour after a second cluster of failures», «…is cleared by `cli unblock --email`» (spawns the real CLI) |
| SEC-07 | Path traversal via `original_filename` (`../../etc/passwd`) | Accepted as an opaque display name; nothing is written outside the upload directory | covered by `uploads-security.test.ts`::«SEC-07 rejects a filename carrying a path with 422 validation_failed», «SEC-07 stores a hostile-but-legal name as an opaque display string…». `uploadInitSchema.filename` rejects a separator outright, which is stronger than the sanitise path the row describes. |
| SEC-08 | Path traversal via tags (`album: ../../../root`) | Stored path stays inside `data/library`; segments sanitised per SECURITY §6.2 | covered by `fs-streaming.test.ts`::«SEC-08 stores a hostile album/title inside data/library with sanitised segments» (writes `album: ../../../root` into a real FLAC, imports it, asserts the stored path) |
| SEC-09 | `filePath` supplied in `PATCH /tracks/{id}` | `422 validation_failed` with `details.fields`, database unchanged | covered by `fs-streaming.test.ts`::«SEC-09 rejects a filePath in PATCH /tracks/{id} with 422 and leaves the row alone» |
| SEC-10 | Symlink inside `library/` pointing at `/etc/shadow` | `500 internal_error`, `path.rejected` logged, zero bytes of the target served | covered by `fs-streaming.test.ts`::«SEC-10 answers 500 for a stored path that escapes through a directory symlink», «SEC-10 serves zero bytes of a final-component symlink target», «SEC-10 reports a missing file with a stable code and no path». The log event is named `stored path rejected`, not `path.rejected` (`routes/stream.ts`). |
| SEC-11 | NUL byte, C1 controls, `CON.mp3`, absolute path, `..` segment | All rejected by `resolveLibraryPath()`; 2000-case property test | covered by `paths-property.test.ts`::«SEC-11 rejects every explicit hostile input…», «…accepts a safe relative path…», «…rejects a path whose parent resolves outside the root…», «…holds over 2000 generated cases» (mulberry32, fixed seed). The non-string half of step 1 is red: see the note below. |
| SEC-12 | `not-audio.flac` (zip with an audio extension) and `alac-in-m4a.m4a` | Both `415 unsupported_codec`; upload directory removed, no job enqueued | covered by `uploads-security.test.ts`::«SEC-12 rejects an extension outside the allow-list synchronously with 415», «…rejects a zip renamed to .flac at import», «…rejects an ALAC-in-MP4 file…». Type detection runs in the worker, so a lying *content* type is an async `ImportJob.error.code: unsupported_codec`, not a synchronous 415. |
| SEC-13 | Upload whose stream exceeds `sizeBytes` | `413 payload_too_large`, upload directory removed, no `tracks` row | covered by `uploads-security.test.ts`::«SEC-13 rejects an init whose sizeBytes exceeds maxUploadBytes with 413» (green), «SEC-13 answers a POST /imports without a multipart body with a 4xx, never 500» and «SEC-13 aborts a multipart import that streams past the limit with 413» (both red: reported defects F1 and F2) |
| SEC-14 | Duplicate digest, at init and at completion | `201` with `alreadyExists: true` and `existingTrackId` at init; `409 duplicate_track` with `details.existingTrackId` at completion; one row either way | covered by `uploads-security.test.ts`::«SEC-14 short-circuits an init whose digest is already indexed», «SEC-14 answers 409 duplicate_track at completion when the init had no digest» |
| SEC-15 | Bytes do not match the declared `sha256` | `422 validation_failed` with `details.reason: checksum_mismatch`, no `tracks` row | covered by `uploads-security.test.ts`::«SEC-15 rejects bytes that disagree with the declared sha256 and leaves no trace» |
| SEC-16 | Mutated access-token payload | `401 unauthorized`; signature is checked before any claim | covered by `auth-tokens.test.ts`::«SEC-16 rejects a mutated payload with unauthorized», «SEC-16 checks the signature before any claim…» |
| SEC-17 | `alg: none`, and HS256 signed with a different secret | `401 unauthorized`; verification never falls back to an unpinned algorithm | covered by `auth-tokens.test.ts`::«SEC-17 rejects alg: none», «SEC-17 rejects HS256 signed with a different secret», «SEC-17 rejects HS512 with the correct secret» |
| SEC-18 | Valid signature, `aud` absent or wrong | `401 unauthorized` | covered by `auth-tokens.test.ts`::«SEC-18 rejects a correctly signed token with no aud claim», «…for another audience», «SEC-18 leaks no stack, path or token value in the error envelope» |
| SEC-19 | `Idempotency-Key` on `POST /uploads` and `/complete` | Replay with the same body returns the original response plus `Idempotent-Replay: true`; a different body returns `409 conflict` with `details.reason: idempotency_key_payload_mismatch`; never a `5xx` | covered by `idempotency.test.ts`::«SEC-19 replays the same response for the same key and body», «…answers 409 idempotency_key_payload_mismatch…», «…requires a well-formed key and never answers 5xx», «SEC-19 replays the completion without creating a second import job» |
| SEC-20 | Unsatisfiable `Range: bytes=999999999-` | `416` with `Content-Range: bytes */<size>` and **no JSON body** | covered by `fs-streaming.test.ts`::«SEC-20 answers 416 with Content-Range and no JSON body for an offset past EOF», «…for an inverted range and for a zero suffix», «…treats a suffix range of one byte as a normal 206…», «…answers a multi-range request with the whole file» |
| SEC-21 | `If-None-Match` with the current weak ETag | `304`, no body, `ETag` still present | covered by `fs-streaming.test.ts`::«SEC-21 answers 304 with an ETag and no body for the current validator», «SEC-21 does not answer 304 for a forged validator» |
| SEC-22 | `GET /tracks/{id}/stream` with no `Authorization` | `401 unauthorized`; no anonymous media route exists (invariant 1) | covered by `fs-streaming.test.ts`::«SEC-22 refuses anonymous stream, download and cover», «SEC-22 answers 404 for a traversal attempt through the id parameter»; the whole route table is swept by `protected-routes.test.ts`::«refuses every protected route without an Authorization header» |
| SEC-23 | `bomb-cover.flac` (inflates past 16 MiB) | Track imports, artwork dropped, worker RSS stays under the cap | not implemented — there is no `bomb-cover.flac` fixture in `test/fixtures/` (TESTING §3.2 names one that was never committed), and "worker RSS stays under the cap" is a `--max-old-space-size` container setting that an in-process test cannot observe. The decompression cap itself is a worker concern (`apps/worker`), owned by another suite. |
| SEC-24 | Preflight from `https://evil.example` | No `Access-Control-Allow-Origin`; credentials never granted | covered by `cors.test.ts`::«SEC-24 grants nothing to an origin outside the allow-list», «…echoes an allowed origin and never grants credentials», «…sends no CORS headers at all when the allow-list is empty» |
| SEC-25 | Token supplied as `?token=` or a cookie | Ignored: the request is `401 unauthorized` as if no credential were sent, and the value never appears in logs | covered by `log-redaction.test.ts`::«SEC-25 ignores a token in the query string», «SEC-25 ignores a token in a cookie», «SEC-25 still accepts the same token as a bearer header» (green), and «SEC-25/SEC-26 do not leak a query-string token into the log» (red: reported defect F3) |
| SEC-26 | Any auth failure, with full log capture | No `Authorization` value, password or refresh token in any log field (invariant 3) | covered by `log-redaction.test.ts`::«SEC-26 never writes a password, a token or an Authorization value to the log» (real pino output captured through the `loggerStream` seam in `buildApp`, asserted per-line over 9 auth failures) |
| SEC-27 | Login with a non-existent email | Body and code identical to a wrong password; mean response time within 15% over 20 samples | covered by `login-lockout.test.ts`::«SEC-27 returns an identical body and code for an unknown account and a wrong password» (status, code, message and the whole envelope modulo `requestId`). The timing half is `not implemented`: a 15 % mean-response-time bound over 20 Argon2id samples is not falsifiable inside a shared CI container, and the control that makes it true — verifying against a real `DUMMY_HASH` for an unknown account — is structural (`lib/auth.ts`), not observable as a stable number. |

### 4.1 Red cases (reported defects, not skipped tests)

Four cases fail against the current tree. Each is a defect report with a named test; fixing the
code turns the row green without touching the assertion.

| # | Defect | Where | Red case |
| --- | --- | --- | --- |
| F1 | A `POST /imports` whose `Content-Type` is not multipart answers `500 internal_error` and logs an unhandled error. `request.file()` throws `FST_INVALID_MULTIPART_CONTENT_TYPE`; the error handler maps 400/404/413 and nothing else. API §5 reserves 500 for unexpected server errors. | `apps/api/src/routes/uploads.ts:367`, `apps/api/src/app.ts:190` | SEC-13, `uploads-security.test.ts` |
| F2 | An oversized multipart upload is silently truncated at `maxUploadBytes` and accepted (`202`, upload marked `completed`, import enqueued) instead of `413 payload_too_large`. The multipart limit equals the file limit, so the part stream ends before the counting stream that would abort it. | `apps/api/src/app.ts:109`, `apps/api/src/routes/uploads.ts:392` | SEC-13, `uploads-security.test.ts` |
| F3 | A credential supplied in the query string reaches the log: Fastify's default request serializer writes `req.url` verbatim, and no redaction covers the query string. Invariant 3 and §7.2 ("a `?token=` variant would push tokens into proxy logs") are violated for exactly the request SEC-25 describes. | `apps/api/src/app.ts:78` | SEC-25, `log-redaction.test.ts` |
| F4 | `resolveLibraryPath()` throws `TypeError` instead of `PathRejected` for a number, `null`, `undefined` or a plain object: the SHA-256 of the input is computed before step 1's type check. §6.1 says the first failure throws a typed rejection. | `packages/fs/src/paths.ts:26` | SEC-11, `paths-property.test.ts` |

### 4.2 Rate limits (§5.3)

| Limit | Case | Covered by |
| --- | --- | --- |
| Authenticated JSON reads, 600/min per account | The 601st read is `429 rate_limited` with `Retry-After`; a second session of the same account is limited too; a restarted process starts empty | `rate-limits.test.ts`::«authenticated request window» (three cases), `integration/uploads-throughput.test.ts`::«ordinary reads keep their own window» |
| `POST /uploads`, 3600/h per account | The bucket holds 3600 consumptions and rejects the 3601st (asserted on `RateLimiter`, the object the route uses: 3601 HTTP requests are not a test) | `rate-limits.test.ts`::«does not starve a several-hundred-file import of session slots», «rate-limits the hourly bucket only at its real limit» |
| Open upload sessions, 64 at once | 120 files imported one after another never see a 429; the 65th concurrently open session answers `429` with `details.reason: too_many_open_sessions` and `Retry-After`; a slot freed by `DELETE /uploads/{id}` is reusable immediately | `rate-limits.test.ts`::«caps concurrently open sessions instead of the hourly rate» |
| Chunk `PUT`, 1200/h per session, and `GET /imports/{id}`, 600/h per job | 700 chunk `PUT`s and 560 import polls inside a minute produce no 429 — the shared read window no longer meters transfers | `integration/uploads-throughput.test.ts`::«transfer traffic does not drain the read window» (two cases) |
| `/health`, 60/min per IP | The 61st probe from one IP is limited | `rate-limits.test.ts`::«health probe window» |
| `POST /auth/login`, 5 failed per 15 min | SEC-06 | `login-lockout.test.ts` |

One limit is asserted by mechanism rather than by count: the `POST /playback/events` 60/min
per-device limit has the same shape as the account bucket already asserted in `rate-limits.test.ts`.
The chunk `PUT` and import-poll limits are now reachable over HTTP, because transfers no longer
consume the shared read window.

## 5. Contract testing

Two gates exist today. They are the ones ADR-0014 relies on, and they run in `pnpm verify`:

1. **`pnpm contract:check`** (`scripts/check-contract.ts`): the document parses and resolves, every
   operation has an `operationId`, every documented operation has a row in `docs/api/API.md`, and
   the committed `packages/contracts/src/generated/openapi.d.ts` is current with respect to
   `pnpm contract:types`. The generated-types half runs again as an explicit
   `git diff --exit-code` step in `verify`.
2. **Route table, both directions** (`apps/api/test/integration/contract.test.ts`, one case): reads
   `docs/api/openapi.yaml`, normalises Fastify's `:id` to `{id}`, and compares the set of
   `METHOD /path` pairs to `app.berryRoutes`. An undocumented route **and** a documented route that
   does not exist both fail. `HEAD` is skipped because Fastify derives it from `GET`. This test does
   **not** assert anything about `x-berry-milestone: M3` operations: those are 404 at runtime and
   untested by name.

The client side: `apps/mobile/lib/api/**` is proven in the `mobile` job by regeneration, not by an
inspection flag — `dart run swagger_parser -f swagger_parser.yaml`, then
`git diff --exit-code -- apps/mobile/lib/api` and an untracked-file check, so a contract change that
was not regenerated into the committed client fails with the diff in the log (ADR-0016). The
generator's own `dart run swagger_parser --check` is not the gate: its exit code was observed
inconsistent across two reproductions on the locked 2.4.0 (0 while printing `Changed:`, 1 on the
same edit elsewhere), it compares the working tree rather than the committed one, and it only
inspects files carrying its marker. The desktop does not have a
generated client — it imports the generated types from `packages/contracts`, so a shape change is a
typecheck failure rather than a diff.

The following contract gates are **planned, not implemented**; none of them is a dependency, a
config file or a CI job, and this section must not be read as describing a green check:

| Planned gate | What is missing to make it exist |
| --- | --- |
| `redocly lint` with a rule set | no `redocly` dependency, no `redocly.yaml`, no `docs` job |
| `schemathesis` property-based conformance and `prism mock` | not installed; no nightly job; no seeded fixture database |
| `oasdiff breaking` against `origin/main` | not installed; no base spec to diff against in CI |
| Generated **Dart** client outside the generator's ownership | regeneration and `git diff` own only `.dart` files under `lib/api/**` that still carry the generator's `// Generated by swagger_parser. Do not edit.` marker; a file that lost it is neither compared nor pruned, so no gate would see it |

There are no MSW handlers and no `http_mock_adapter` in this repository: the desktop test suite is
one rules test and the mobile tests use a hand-written `HttpClientAdapter`
(`apps/mobile/test/support/fake_http_adapter.dart`) over the real generated client.

## 6. Performance and load

Thresholds come from [ARCHITECTURE §10](../ARCHITECTURE.md), sizing context from
[DEPLOYMENT §7](../ops/DEPLOYMENT.md). **Nothing here is automated yet:** there is no nightly `perf`
job, no k6 script committed and no packaging smoke that records a start time. The table is the
target and the intended method; the only measurement that exists is the local browse run below,
taken with `scripts/bench-browse.ts`.

| Target | Assertion | How (planned) |
| --- | --- | --- |
| Library browse p95 < 150 ms at 20k tracks | `http_req_duration{scenario:browse} p(95)<150` | k6 against a seeded DB seeded by `scripts/bench-browse.ts`, the only script that seeds 20k tracks today |
| Stream TTFB < 300 ms on LAN | `http_req_waiting{scenario:stream} p(95)<300` | k6, 10 concurrent range requests, 1 MiB prefix each |
| Import > 40 tracks/min on a Pi 5 | Wall clock for 100 fixtures through the real pipeline | `scripts/bench-import.ts` on the reference Pi 5 |
| Desktop cold start < 2 s | Time from spawn to login-screen paint | Would need a packaging smoke that records it; none exists (§7.4) |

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

**One test file exists**: `apps/desktop/src/renderer/src/components/RuleEditor.test.ts`, four cases
on the pure `serializeRules` function (numeric coercion, list splitting, `all`/`any`). There is no
React Testing Library, no MSW and no jsdom environment in this repository, and no Zustand store
test. The rule to follow when they land: assertions on roles, accessible names and visible text,
never on CSS classes or component internals.

### 7.2 IPC contract

Preload and main share Zod schemas from `packages/contracts` (`ipcChannels` and the payload
schemas), and the renderer reaches main only through `contextBridge` in
`apps/desktop/src/preload/index.ts`.

**There is no test for this surface.** The test described here — every `contextBridge` channel has
a registered `ipcMain.handle`, each handler validates with the same schema the preload used, a
channel added on one side fails — does not exist, on either side. What catches a half-added channel
today is `pnpm typecheck`: the channel constant and the handler's payload type come from the same
module. Adding `apps/desktop/src/main/ipc.test.ts` closes the gap.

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

Not written as a separate script. `pnpm test:e2e:desktop` **is** the packaging smoke in practice:
it runs `electron-builder --dir` and then launches the unpacked binary under `xvfb-run`, and the
login journey already proves the window opens, `window.berry` is exposed and the API is reachable
(`apps/desktop/e2e/specs/login.spec.ts`). What it does not assert specifically is that `node` and
`require` are unreachable from the renderer, or a cold-start time (§6). A three-line addition to the
login spec would cover the former; the latter needs a timing hook.

### 7.5 Screenshots of the running app

There is no screenshot test, and none is needed: the Playwright context that §7.3 already
launches is a real window, so `page.screenshot()` is the picture. Write a throwaway spec beside
the others, run only it, and delete it (it is not a gate: a PNG in the repository rots):

```ts
// apps/desktop/e2e/specs/zz-screenshot.spec.ts -> run, look, delete
test('shot', async () => {
  const state = readStack();
  const { page, close } = await launchApp();
  try {
    await signIn(page, state);
    await waitForTracks(page);
    await page.screenshot({ path: '/tmp/shots/1-library.png' });
  } finally {
    await close();
  }
});
```

```bash
pnpm exec playwright test --config apps/desktop/e2e/playwright.config.ts zz-screenshot
```

The global setup brings up its own API and worker, so this needs no running stack; the packaged
binary is reused if `apps/desktop/release/linux-unpacked` exists, otherwise build it first with
`pnpm --filter @berrydisco/desktop package:dir`. Two things to know from doing it:

- **The drawer slides in.** `.drawer` has a `drawer-in` animation, so a screenshot taken right
after clicking Upload catches it half off the right edge. Wait for a row or for the footer, not
for the click.
- **Themes and scale matter.** The app has one theme and `devicePixelRatio: 1` here; a screenshot
is evidence of layout at that size (1280x800 in the runs so far), not of every window size.

The mobile equivalent is a golden (§8.1): same idea, offscreen, no window at all.

## 8. Mobile testing

**Read this before running anything.** The toolchain is installed on the development host but it
is **not on `PATH`**, so `which flutter` and `which dart` return nothing and it is easy to
conclude, wrongly, that there is no SDK and to hand-write code a generator should have emitted:

```bash
/home/togu/.local/flutter/bin/flutter --version   # Flutter 3.50.2, Dart 3.14.2, linux_x64
export PATH="/home/togu/.local/flutter/bin:$PATH" # or call the absolute path
```

No test in this section needs an emulator, an Android SDK or a device. `flutter test` runs the
suites on `flutter_tester`, the headless engine: about 20 s and 156 cases for the whole suite on
this host, with no window and no `adb`.

```bash
cd apps/mobile
flutter analyze --fatal-infos                  # 5 s, static, ~400 MB briefly
flutter test --concurrency=1                   # unit + widget, no network, ~20 s
flutter test --concurrency=1 test/features/upload/upload_sheet_test.dart   # one file, ~150 MB
flutter test integration_test/app_test.dart -d emulator-5554              # needs a device: not here
flutter test --update-goldens test/golden      # deliberate rebaseline only
```

### 8.0 The RAM budget (this host swaps easily)

The machine has 15 GiB, no swap headroom and a browser that takes 5 GiB. A mobile run is cheap;
the way to make it expensive is concurrency and orphans, not the engine:

| What | Cost | Notes |
| --- | --- | --- |
| `flutter_tester`, one suite | 60-200 MB, measured | Each concurrent suite is another process |
| `flutter test` (default) | one runner per core | `--concurrency=1` caps it; use it unless you need speed |
| `flutter analyze` | transient, short | Static; no `flutter_tester` |
| Android emulator | 2-4 GiB | Why there is none on this host |
| Orphans | 60-150 MB each, forever | `pgrep -fa flutter_tester`; kill what a dead run left |

A killed or timed-out run leaves `flutter_tester` behind and it keeps its memory: two of them from
an earlier session held ~213 MB for six hours before anyone looked. Check before and after a run,
and never start a suite in parallel with an emulator, a Playwright run or the packaged desktop
app.

### 8.1 Golden screenshots of the mobile UI

Goldens are the screenshot path that needs no device: `matchesGoldenFile` renders the widget
offscreen in `flutter_tester` and writes a PNG, which is the picture a reviewer looks at
(`flutter test --update-goldens` to rebaseline). They are pixel-exact per engine, so they belong
in CI's image, not in a rule that fails on every machine. There are none yet (§8.2).

- **Widget tests never touch the network.** `dio` is replaced with `http_mock_adapter` responses
  generated from the OpenAPI examples, or with a hand-written `HttpClientAdapter`
  (`apps/mobile/test/support/`) when a test needs to assert the request the client produced; a test
  that opens a real socket fails in review.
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

### 8.2 Status (M2, phases 1, 2a and 2b)

What exists, and what does not, as of the phase 2b commit:

| Area | State |
| --- | --- |
| `flutter analyze` | Clean, zero findings. `lib/api/**` is excluded in `apps/mobile/analysis_options.yaml` because it is generated (ADR-0016); the exclusion is documented there. |
| `flutter test` | 156 tests, no network (`--concurrency=1`: the whole suite is ~20 s on this host). `test/domain` (number/date formats, album ordering, page merge), `test/core` (server-origin parsing, Dio→contract-code mapping, the code→copy table, `FailureSurface`, the authenticated cover pipeline and its disk cache), `test/features/auth` (connect, login, restore, rotation, sign-out, AC-05/AC-06), `test/features/library` (pagination, dedupe, query shape, empty and failed pages), `test/features/upload` (state machine, duplicates, per-code failures, session re-creation, SQLite queue persistence and resume-after-kill, and the sheet's empty/stage/duplicate/failed/cancel/retry states), `test/features/telemetry` (ten-events/thirty-seconds batching on a fake clock, background flush, idempotent retries, the 200-event cap), `test/features/player` (the queue state machine on a fake `AudioEngine`: server duration wins, linear end-of-queue, previous-after-three-seconds, seek clamping, buffering, a failed load and its retry, one telemetry record per listen, one machine per process; and the loopback proxy), `test/features/playlists` (optimistic reorder with rollback, AC-28's permutation, removal rollback, the closed rule vocabulary and AC-27's client-side refusal before any request). |
| Player without a device | `test/features/player/player_state_machine_test.dart` drives `lib/features/player/domain/player_machine.dart` through a fake `AudioEngine` and a real `PlayTelemetry` on a fake clock: no plugin, no socket, no emulator. `test/features/player/stream_proxy_test.dart` binds the loopback proxy and proves, over a real `HttpClient`, that the URL the engine fetches carries neither the token nor the track id, that `Range` and `Authorization` reach the upstream request, that a `401` is refreshed once and retried once, and that an unrefreshed `401` is answered instead of hanging. |
| Playlists without a device | `test/features/playlists/playlist_reorder_test.dart` runs the real `PlaylistEntriesController` over a fake repository: the drag is applied optimistically, one `PATCH` carries a permutation of the current item ids, and a rejected reorder restores the previous order and hands the copy to `FailureSurface`. `smart_rule_validation_test.dart` proves that an operator outside a field's type, an empty rule list and a nameless playlist are refused before the repository is touched. |
| Upload resume | `test/features/upload/upload_queue_resume_test.dart` runs `lib/features/upload/data/sqflite_upload_queue.dart` on the host through `sqflite_common_ffi` with a temporary database file, stops the engine mid-chunks, closes the database (a process kill), reopens it with a new engine and asserts the second run sends only the missing index — never byte 0. A second case kills the engine inside a chunk `PUT` so the row is one chunk behind the server, and proves `GET /uploads/{id}` wins over the persisted row. The physical-device half of `ROADMAP.md` M2 exit criterion 4 (screen off, real 500 MB file) is still unproven. |
| HTTP layer | Exercised through the real Dio stack with a hand-written `HttpClientAdapter` (`test/support/fake_http_adapter.dart`) instead of `http_mock_adapter`: the generated client, the interceptor and the request/response shapes are all in the test path. A test that opens a socket still fails review. |
| Goldens | None yet. The design-system components are plain widgets with token-derived styles. The player and the upload sheet landed in phase 2b, so the surface has stopped moving; rebaselining is the next UI task. |
| `integration_test/` | Does not exist. There is no emulator on the development host (RAM budget), so the flows above are unproven on a device: login has been exercised only against a fake adapter, no file has been chosen from the Storage Access Framework, no notification or lock-screen control has been rendered, and the upload and playback foreground services have never been started. |
| Regeneration gate | `dart run swagger_parser -f swagger_parser.yaml` then `git diff --exit-code -- apps/mobile/lib/api` (plus an untracked-file check) runs in the `mobile` job (`.github/workflows/ci.yml`) and fails if the committed `lib/api/**` no longer matches `docs/api/openapi.yaml`. The generator's own `--check` flag is not the gate: it rewrites or heals the working tree instead of comparing the committed one. `pnpm tokens` regenerates `apps/mobile/lib/design/tokens.g.dart` and is idempotent; its drift check lives in the `verify` job. |
| Format gate | `scripts/check-mobile-format.sh` runs in `mobile` and locally: `dart format --output=none --set-exit-if-changed` over the 119 hand-written files only. `lib/api/**` (swagger_parser) and `*.g.dart` (`tokens.g.dart`) are generated and are *not* format-clean — 71 of the 91 would be rewritten — so formatting them would turn every regeneration into a diff. They are proven by regeneration instead, which is why the exclusion lives in the script and not in `analysis_options.yaml`. |

Widget tests per feature still apply as features arrive. Phases 1 and 2a cover the browse, auth,
upload and telemetry state machines through their controllers and engines; phase 2b adds one
pumped widget (`test/features/upload/upload_sheet_test.dart`, which drives the sheet from a fixed
`UploadSnapshot` and a fake picker) and keeps the player and playlist rules at the controller
level, where the assertions are about a permutation and a record rather than about pixels.

Not covered by any test, and therefore a device task: the media notification and its compact
actions, the lock screen, headset buttons, `AudioService.init` itself, ExoPlayer's own `Range`
behaviour against our loopback proxy, audio focus and interruptions, and the Android 14
`mediaPlayback` foreground-service permission at runtime. The proxy's *contract* is covered; its
behaviour inside ExoPlayer is not.

## 9. CI gates and `pnpm verify`

Job names and triggers mirror [CI_CD](../ops/CI_CD.md) §4; this table states what each job must
assert. "Blocking" means the PR cannot merge. There are **six** jobs, and that is the whole
workflow (`.github/workflows/ci.yml`):

| Job | Asserts | Blocking |
| --- | --- | --- |
| `changes` | `dorny/paths-filter` decides one thing: whether `mobile` is needed. It produces no test result | No — guard only |
| `verify` | The whole chain below: `pnpm verify`, then `pnpm contract:types && git diff --exit-code packages/contracts/src/generated/openapi.d.ts`, then `pnpm tokens && git diff --exit-code apps/mobile/lib/design/tokens.g.dart packages/design-tokens/dist`, then `pnpm --filter @berrydisco/desktop build`, then `pnpm build` | Yes |
| `image` | `docker build -f deploy/Dockerfile -t berrydisco:ci .`, then `docker run --rm berrydisco:ci node --version`. A build smoke, nothing more: no registry push, no multi-arch, no SBOM, no scan | Yes |
| `desktop-e2e` | `xvfb-run -a pnpm test:e2e:desktop`: `electron-builder --dir` plus the six §7.3 journeys against a real API, worker and `postgres:16` service; Playwright report and `.e2e/logs` uploaded on failure. Not path-filtered | Yes |
| `mobile` | Gated by `changes`: `flutter pub get`, `bash scripts/check-mobile-format.sh`, `flutter analyze --fatal-infos`, `flutter test` (153 tests), the Dart client drift gate (`dart run swagger_parser -f swagger_parser.yaml` then `git diff --exit-code -- apps/mobile/lib/api` plus an untracked-file check), a grep that fails if `android/gradle.properties` loses its 1.5 GB / two-worker / no-parallel cap, and `flutter build apk --debug` uploaded as `berrydisco-debug-apk` | Yes, when it runs |
| `apk-release` | `flutter build apk --release` after `mobile`: R8 and resource shrinking compile keep rules that analyze, tests and the debug APK never touch; artefact `berrydisco-release-apk-unsigned` | No — advisory (`continue-on-error`), signed with the debug keystore |

Before pushing, a developer runs one command:

```bash
pnpm verify
```

which is, in order (`package.json` → `scripts.verify`): `pnpm docs:check` → `pnpm contract:check` →
`pnpm typecheck` → `pnpm lint` → `pnpm test` → `pnpm contract:types` + `git diff --exit-code` →
`pnpm tokens` + `git diff --exit-code`. Call it five gates and two artefact diffs, not the six
stages [ADR-0010](../adr/0010-testing-and-ci-gates.md) describes: `test:unit` and
`test:integration` are not separate stages there, because `pnpm test` runs both in one Vitest
invocation, and there is no `test:contract` script.

`pnpm verify` is not runnable on a machine without Postgres: `pnpm test` includes every
integration file. `pnpm test:db` starts the container the default `TEST_DATABASE_URL` points at.
The Flutter client is **not** part of `pnpm verify`: it is not a pnpm workspace package, it needs
neither `node_modules` nor the other apps' toolchain, and its gates live in the `mobile` job (§8).
Only the token drift check that reads `design/tokens.json` runs in `verify`, because `pnpm tokens`
is a node build.

### 9.1 Planned jobs, deliberately not in the workflow

Everything below appears in [CI_CD](../ops/CI_CD.md) §4 as target state. None of it exists, so a
PR that relies on it is relying on nothing:

| Planned job | Why it is not there |
| --- | --- |
| `docs` (`lychee`, `mmdc`, `redocly lint`) | `scripts/check-docs.mjs` covers links, anchors, ADR index and status lines with no dependency; mermaid and OpenAPI lint are not installed and `redocly.yaml` does not exist |
| Separate `lint`, `typecheck`, `unit`, `integration` jobs | They run inside `verify`, one job, no task runner. Splitting them would buy parallelism and cost a second Postgres service |
| `contract` job (`oasdiff` + client regeneration) | `oasdiff` is not a dependency; the contract checks that exist already run in `verify` (§5) |
| `build-api-image` (buildx amd64+arm64, SBOM, provenance, Trivy) | The real `image` job is a single-arch `docker build` and a `node --version` run; nothing is pushed from CI |
| Nightly `e2e`, `perf`, `schemathesis` | No cron entry, no compose-stack smoke, no k6 script (§6 is one recorded local run) |
| Weekly `audit` | `pnpm audit` is not wired anywhere; ADR-0011's exception file does not exist |
| `release` (image publish + cosign, Electron publish, AAB → Play) | Tagging and publishing are still manual; there is no `v*` workflow |
| Branch protection requiring `docs`, `lint`, `typecheck`, `unit`, `integration`, `contract` | Those check names are never produced by `ci.yml`, so requiring them would block every merge. What GitHub sees is `changes`, `verify`, `image`, `desktop-e2e`, `mobile`, `apk-release` |
| Security suite in `integration` | Only 17 of the 27 §4 cases have files, and no job reports a security-specific result (§2, §4) |

## 10. Accessibility testing

Automated checks catch perhaps half of real issues; the manual script covers the rest. Both are
required before a release.

- **Desktop, automated:** not wired. No axe-core dependency is installed and no Playwright
  scenario injects it (§7.3). The intent is `wcag2a`, `wcag2aa`, `wcag21aa` in every scenario, zero
  critical or serious violations, moderate ones with a linked issue. Until then this section is a
  manual gate.
- **Mobile, automated:** not wired. `meetsGuideline(androidTapTargetGuideline)`,
  `textContrastGuideline` and `labeledTapTargetGuideline` are the intended assertions and none of
the 16 widget-test files calls one. When they land, the 48 dp floor comes from `tokens.json`
`size.touch-target-min`.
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
5. **No shared mutable state.** Files run one at a time (`fileParallelism: false`, §3.1) and each
   integration file truncates the tables it uses, so ordering must not matter; no assertion on a
   wall-clock duration: `toBeLessThan(150)` belongs in §6, measured over a percentile, not in an
   idle unit test.

## 12. Definition of done per milestone

These are the criteria, not a status report. Where a criterion is not met, the gap list below says
so rather than quietly rewording the criterion.

**M1 — backend usable.** Every MVP route — every operation in `openapi.yaml` **without**
`x-berry-milestone: M3` (playlists, collections and search are reserved, [API §13](../api/API.md))
— has an integration test for the happy path, an auth failure and a validation failure; all 27
SEC-* cases pass; the branch floors in §2 are enforced; the fixtures import end to end against a
real Postgres; and the required checks in §9 are green. No client tests exist yet.

**M2 — both clients.** Desktop: six e2e scenarios green, axe clean, visual snapshots stable,
packaging smoke green, IPC contract tests on every channel. Mobile: widget tests per feature,
goldens at three text scales, `integration_test` green twice before the release tag,
`flutter analyze --fatal-infos` clean. Contract drift stays at zero while two clients consume one
document, which is the point of [ADR-0014](../adr/0014-contract-source.md).

**M3 — confidence at scale.** The §6 thresholds measured on the reference Pi 5, checked against the
sizing table in [DEPLOYMENT §7](../ops/DEPLOYMENT.md) and pasted into the release notes. The offline mutation queue (playlist edits only) has replay and duplicate-delivery
tests using the same `Idempotency-Key` cases as SEC-19. The `oasdiff` gate has been exercised by a
deliberate breaking change on a scratch branch, so we know it fires. Quarantine is empty, or every
entry has an owner and a date.

### 12.1 Gap list (2026-12-05)

Honest status of the criteria above, so a new agent does not read intent as fact:

| Gap | Criterion it blocks | What would close it |
| --- | --- | --- |
| 10 of the 27 §4 cases have no file yet (SEC-08 … SEC-11, SEC-19 … SEC-24); the other 17 are being written in `apps/api/test/security/**` | M1 "all 27 SEC-* cases pass" | Finish the two missing groups; §4 is already the specification, §3.1 explains how to run them |
| No coverage provider, threshold or reporter | M1 "branch floors in §2 are enforced" | `@vitest/coverage-v8` + `coverage.thresholds` in `vitest.config.ts` |
| No migration test (idempotent double-run, snapshot, advisory-lock race, `503` while pending) | M1 integration completeness | `packages/db/test/migrations.test.ts`, which does not exist (§3.3) |
| Desktop: one test file (rules serialisation); no axe, no visual snapshots, no IPC contract test, packaging smoke not written | M2 desktop half | RTL + MSW + axe dependencies, snapshot baselines, `ipc.test.ts`, an `xvfb-run` smoke script |
| Mobile: no goldens, no `integration_test/`, no emulator job; 120 unit/widget tests exist | M2 mobile half | `test/golden/**`, `integration_test/app_test.dart`, an emulator job |
| No `redocly`/`oasdiff`/`schemathesis`/`prism` | M3 "the `oasdiff` gate has been exercised" | Install them and add the CI jobs (§5, §9.1) |
| No nightly or release workflow; `pnpm audit` unwired | M2/M3 §9 rows | The jobs listed in §9.1 |
| §6 perf numbers: one local `bench-browse.ts` run; no k6 script, no reference-Pi measurement, and `scripts/seed/perf-library.ts` / `scripts/bench/import.ts` (named in §6) do not exist — the real tools are `scripts/bench-browse.ts` and `scripts/bench-import.ts` | M3 perf | Re-record §6 with the real script names |

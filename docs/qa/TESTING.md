# Testing

> Status: **Accepted** (2026-12-05) · Scope: M0–M3 · Owner: maintainer
>
> Normative neighbours: [ARCHITECTURE](../ARCHITECTURE.md) §4 layout, §5 flows, §10 targets;
> [SECURITY](../SECURITY.md) the controls being verified; [API](../api/API.md) the contract the
> tests assert against; [ADR-0010](../adr/0010-testing-and-ci-gates.md) the decision and its
> rejected alternatives; [ADR-0014](../adr/0014-contract-source.md) why one hand-maintained
> OpenAPI document feeds generated types and the desktop client;
> [ADR-0023](../adr/0023-desktop-only-client.md) why the desktop is the only client.
>
> This file is the normative gate list; [CI_CD](../ops/CI_CD.md) §4 owns the job definitions and
> must not diverge from §8 here. Where the two disagree, this file wins and CI_CD.md is the bug.

## 1. Philosophy

**No bug is fixed without a failing test that reproduces it.** The test lands in the same commit
as the fix. A bug report that cannot be turned into a failing test is a feature request or a
missing log line, and it is triaged as such.

The pyramid is shaped by this project's risk profile, not by symmetry:

```text
  e2e        19 tests         desktop 11 spec files / 19 tests
  contract    2 checks        contract:check + the route-table test (§5)
  integration 35 files / 281 cases   api routes (including related-artists ranking), tag write-back, uploads/throughput/batch status, worker batching/shutdown, import integrity, enrichment routes/cache/cover and background enrichment, Soulseek acquisition with a fake companion, lyrics routes/handler with a fake provider chain, real Postgres 16
  security    17 files / 151 cases   every ID in §4 plus the enrichment outbound guard and the Soulseek rate-limit/deploy guards, from token forgery to the cover decompression bomb
  unit        120 files / 1049 cases contracts, fs policy, auth, tag writers, cover cap, import integrity, enrichment client and fallback chain, lyrics LRC parser/provider chain, slskd client/normaliser and lossy detector, queue wiring, docs-truth guards, desktop main + renderer
```

Counts are from `pnpm test` after the related-artists slice: **172 files, 1481 cases** (120 unit
+ 17 security + 35 integration; 1049 + 151 + 281); `pnpm test` is green on that total
(`172 passed / 1481 passed`), and `pnpm coverage` runs the same suite instrumented. The previous
recorded totals were 171 files / 1473 cases after the lyrics view restyle, 171 files / 1468 cases
after the lyrics slice and
first-load polling fix, 164 files / 1368 cases after the Soulseek
slice and the artwork presence flag, 164 files / 1363 cases after the Soulseek slice alone and
157 files / 1300 cases on 2026-12-23. `pnpm test:e2e:desktop` was
green **19/19** on the 2026-12-21 tree (4.9 min, hidden window), and green **19/19** again on the
final 2026-12-23 tree with all four axe tags (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`). The files the
merged branches add beyond the shared base are the desktop `hooks/useRadio.test.tsx`,
`pages/ArtistPage.test.tsx` and `lib/year-in-review.test.ts` (the radio/year-in-review surfaces),
`apps/api/test/integration/recommendation-bench.test.ts` (the held-out bench, §6.2),
`scripts/load-test.test.ts` (the browse-under-import verdict, `browseUnderImportPass`: a run in
which no file imports is a miss, never a pass, and so is a run whose deadline expires with fewer
files attempted than requested — `null` (inconclusive) is reserved for a run in which no browse
request ran), `apps/api/src/domain/rules.test.ts`, `packages/db/src/schema-snapshot.test.ts` and
the desktop renderer suites (`DeleteTracksDialog`, `TrackTable`, `ArtistPage`, `useRadio`) and
`lib/errors.test.ts` (every server error code pinned to its one UI line). The 2026-12-14
slice adds `packages/enrichment/src/musicbrainz.test.ts` (36; moved from
`apps/api/src/lib/enrichment.ts` with the shared package, ADR-0027),
`packages/enrichment/src/repository.test.ts` (7: payload decoding/sanitisation, legacy rows and the attempt retry policy),
`packages/enrichment/src/image.test.ts` (2: magic-byte sniffing and content-addressed storage),
`apps/worker/test/integration/enrichment.test.ts` (18: background handler, sweep selection/throttle,
import/scan/GC/boot sweeps, real pg-boss throttle dedupe, artist image storage/GC and GC attempt
cleanup, and no orphan attempt when an entity is deleted during a failed lookup with a fake
enricher), `apps/api/test/integration/enrichment.test.ts` (16: routes, attempts, legacy payloads,
corrupt payload sanitisation and deletion cleanup), `apps/api/test/integration/artist-image.test.ts` (6: image
route 200/304/404/auth/rate limit, manual refresh write and traversal refusal),
`apps/api/test/security/enrichment-ssrf.test.ts` (16), `apps/worker/src/audio-integrity.test.ts`
(32), `apps/worker/test/integration/import-integrity.test.ts` (11),
`apps/worker/test/integration/import-analyze.test.ts` (2), the desktop
`main/telemetry.test.ts` (6), `App.test.tsx` (12), `components/PlayerBar.test.tsx` (7),
`components/PatternPlaylistDialog.test.tsx` (4), `lib/keyboard.test.ts` (15),
`lib/pattern-playlist.test.ts` (15), `components/EnrichmentPanel.test.tsx` (18), `components/Artwork.test.tsx` (6),
`lib/enrichment-polling.test.ts` (2), `pages/AlbumPage.test.tsx` (4), `components/TrackDetailPanel.test.tsx` (8),
`main/links.test.ts` (2), `preload/links.test.ts` (3), `main/stream-proxy.test.ts` (3), `components/UploadRowItem.test.tsx` (4) and
`pages/PlaylistsPage.test.tsx` (3), and extends
`TrackTable.test.tsx` (11), `store/player.test.ts` (23), `ArtistPage.test.tsx` (12),
`capabilities.test.ts` (5), `errors.test.ts` (40), `upload-summary.test.ts` (5),
`apps/worker/src/transcode.test.ts` (12) and `packages/config/src/config.test.ts` (13) — see §2
and §3.8. The 2026-12-20 audit adds `packages/db/src/track-features-constraints.test.ts` (5), the
four `scripts/docs-truth-audit-*.test.ts` suites (3 + 9 + 8 + 7 = 27 cases) and
`apps/api/test/security/http-limits.test.ts` (2), and extends `idempotency`, `rate-limits`,
`uploads-edge`, `api-paths` and `upload-engine` (see §2 and §11.1). The Afterglow redesign
(2026-12-23, [ADR-0030](../adr/0030-afterglow-visual-language.md)) adds twenty-four renderer suites —
`components/AddToPlaylistDialog.test.tsx` (3), `components/CommandPalette.test.tsx` (5),
`components/Field.test.tsx` (2), `components/NowPlaying.test.tsx` (12), `components/ShortcutsHelp.test.tsx` (1),
`components/Sidebar.test.tsx` (6), `components/UploadDrawer.test.tsx` (4), `hooks/useRouteFocus.test.tsx` (4),
`lib/overlay-focus.test.tsx` (3), `lib/playback.test.ts` (7), `lib/query-invalidation.test.ts` (2),
`lib/roving.test.ts` (4), `lib/tag-write.test.ts` (3), `pages/ForYouPage.test.tsx` (3),
`pages/GateScreen.session.test.tsx` (1), `pages/GateScreen.test.tsx` (4), `pages/HomePage.test.tsx` (2),
`pages/NeedsReviewPage.test.tsx` (8), `pages/OrganisePage.test.tsx` (3), `pages/PlaylistPage.test.tsx` (3),
`pages/SearchPage.test.tsx` (3), `pages/SettingsPage.test.tsx` (3), `pages/StatsPage.test.tsx` (4) and
`pages/TracksPage.test.tsx` (5), 93 cases — and extends existing renderer suites (`App.test.tsx` 4→12,
`components/Artwork.test.tsx` 4→6, `components/DeleteTracksDialog.test.tsx` 6→7,
`components/PlayerBar.test.tsx` 2→7, `components/TrackDetailPanel.test.tsx` 2→8,
`components/TrackTable.test.tsx` 6→11, `components/UploadRowItem.test.tsx` 1→4,
`lib/errors.test.ts` 39→40, `lib/keyboard.test.ts` 11→15, `lib/upload-expiry.test.ts` 8→9, `pages/AlbumPage.test.tsx` 2→4,
`pages/ArtistPage.test.tsx` 9→12 and `store/player.test.ts` 15→23; 49 more cases). The desktop unit
suite is 68 files / 502 cases (56 renderer files / 365 cases — 21 node / 170 and 35 jsdom / 195 — plus
12 main/preload/shared files / 137) and the full suite is 154 files / 1289 cases. The 2026-12-24
player/UI polish slice adds `lib/scratch.test.ts` (3) and `lib/waveform.test.ts` (2), extends
`components/NowPlaying.test.tsx` 12→15 and `components/PlayerBar.test.tsx` 7→9, and brings the
desktop unit suite to 70 files / 516 cases (58 renderer files / 379 cases — 23 node / 175 and 35
jsdom / 204 — plus 12 main/preload/shared files / 137) with the full suite at 156 files / 1303
cases.
The Soulseek slice (2026-12-31, ADR-0031) adds `packages/soulseek/src/client.test.ts` (5),
`packages/soulseek/src/normalize.test.ts` (8), `apps/worker/src/lossy-detector.test.ts` (9),
`apps/api/test/integration/soulseek.test.ts` (7), `apps/worker/test/integration/soulseek.test.ts`
(9), `apps/desktop/src/renderer/src/pages/DownloadsPage.test.tsx` (7) and
`apps/desktop/src/renderer/src/lib/soulseek.test.ts` (4), extends `packages/contracts` (+2),
`packages/config` (+4), `apps/worker/src/runtime.test.ts` (queue registration for
`soulseek.download`), `apps/api/test/security/rate-limits.test.ts` (+2) and
`deploy-artifacts.test.ts` (+1); its live-network check is owner-only (§11.1 A29).
The lyrics slice (2026-12-31, ADR-0032) adds `packages/lyrics/src/lrc.test.ts` (13),
`packages/lyrics/src/providers.test.ts` (22), `packages/lyrics/src/present.test.ts` (7),
`apps/api/test/integration/lyrics.test.ts` (13), `apps/worker/test/integration/lyrics.test.ts` (9),
`apps/desktop/src/renderer/src/lib/lyrics.test.ts` (12, now 18 after the first-load polling fix
and view-restyle helpers)
and `apps/desktop/src/renderer/src/components/NowPlayingLyrics.test.tsx` (12, now 13 after the view
restyle), and extends
`apps/desktop/src/renderer/src/components/NowPlaying.test.tsx` (17→22, now 23),
`apps/desktop/src/renderer/src/lib/capabilities.test.ts` (6→7),
`packages/config/src/config.test.ts` (17→20), `apps/worker/src/runtime.test.ts` (queue
registration for `lyrics.fetch`), `apps/api/test/security/enrichment-ssrf.test.ts` (the two lyrics
hosts and their look-alikes), `apps/api/test/security/protected-routes.test.ts` (both lyrics
routes) and `scripts/docs-truth-audit-limits.test.ts` (the `lyrics` refresh bucket). The desktop
unit suite is 75 files / 571 cases (63 renderer files / 434 cases plus 12 main/preload/shared
files / 137).

They are a timestamp, not a constant: the suites have
grown past the pyramid sketch above (routes, tag write-back, upload edges, worker batching, the
security suite and the desktop renderer all contribute files), so treat the
category counts as shape, not as a census. The coverage percentages
in §2's Target column carry a date and are re-taken by `pnpm coverage` (§3.1); the 2026-12-21
merged-tree measurements are recorded there and in §3.1. Nothing in this file
counts an `apps/mobile` suite: the Android client and its Jest workspace are removed
([ADR-0023](../adr/0023-desktop-only-client.md)).

- **Backend unit tests dominate**, because the highest-risk logic (path resolution, token
  rotation, metadata normalisation, rule evaluation, range parsing) is deliberately pure and
  I/O-free ([ARCHITECTURE §5](../ARCHITECTURE.md) rules 1–2). Logic that is hard to unit test is
  in the wrong layer.
- **Integration tests run against a real Postgres**, never SQLite or a mock: `tracks.sha256`
  uniqueness, `tsvector` search, advisory locks and pg-boss are the behaviour under test.
- **Contract tests are the spine.** One hand-maintained `openapi.yaml` feeds the generated
  TypeScript types and the desktop client ([ADR-0014](../adr/0014-contract-source.md)), and the server is
  asserted to match it in both directions, so drift is a red build rather than a runtime surprise
  at a user's desk.
- **E2E is thin but real**: the desktop app is launched as shipped, ten scenarios in nineteen
  tests across eleven spec files, and axe scans across the ten scanned spec files with 25
  `expectAccessible` calls (§9). The scan is per stable state, not per test: every journey test reaches at least one
  scan except `accessibility-manual.spec.ts`, the automated replacement for the manual §9
  keyboard script, which asserts keyboard reachability instead of running axe; the albums, artists, genres and needs-review lists are
  scanned with their rows on screen (needs-review through the
  re-indexed untagged track in the delete kept-file journey); settings is scanned on the screen
  the organise journey already opens, and the album and artist radio journeys scan the radio
  panel each of them queues. Anything that can be tested one layer down is
  tested one layer down.
- **Test the invariant, not the implementation.** Assertions target documented behaviour
  ([API](../api/API.md), [SECURITY](../SECURITY.md)), so a refactor does not need a test rewrite.
- **Coverage is measured, and gated where the code is security-critical**
  ([ADR-0010](../adr/0010-testing-and-ci-gates.md)). `pnpm coverage` (§3.1) enforces floors taken
  from the measurement, not from ambition: five gates now sit at their measured values and
  `apps/api/src/lib/ranges.ts` — the modules ADR-0010 names at 100% — meet it on every axis
  (extracted from `routes/stream.ts` on 2026-12-10, with edge-case unit tests; `domain/rules.ts`
  reached 100% with `apps/api/src/domain/rules.test.ts`). No ADR-0010 floor is left unmet (§2).

## 2. Test matrix

| Layer | Tool | Scope | Runs where | Blocking | Target |
| --- | --- | --- | --- | --- | --- |
| Unit (server/packages) | Vitest, node env, root `vitest.config.ts` | `packages/contracts`, `packages/fs`, `packages/auth`, `packages/db` (migration and schema-snapshot suites, which need Postgres), `packages/test-utils` (the layering guard), `apps/worker/src/tags` (tag writers over temp files), `apps/worker/src/runtime.ts` (queue wiring), `apps/worker/src/import-analyze.test.ts` (the bulk-import `ANALYZE` statement list), the cover cap, the import-integrity validation/repair policy and hardened spawn (`apps/worker/src/audio-integrity.test.ts`), the Soulseek slskd client and normaliser (`packages/soulseek/src/client.test.ts`, `normalize.test.ts`), the advisory lossy-source detector (`apps/worker/src/lossy-detector.test.ts`), the guarded enrichment client, address policy and MusicBrainz mapping (`packages/enrichment/src/musicbrainz.test.ts`), Deezer mapping and strict-name matching (`packages/enrichment/src/deezer.test.ts`), the fallback chain (`packages/enrichment/src/fallback.test.ts`), the enrichment config rules (`packages/config/src/config.test.ts`), `packages/enrichment/src/repository.test.ts` (stored payload decoding and attempt retry policy), `packages/enrichment/src/image.test.ts` (artist image magic bytes and storage), `scripts/load-test.ts` (the browse-under-import verdict), `scripts/docs-truth.test.ts` (the document-vs-tree guards: erDiagram, STRIDE paths, workflow jobs, ADR parity, operator SQL, tool claims), `packages/db/src/sort-indexes.test.ts` (the list-sort index guards), `packages/db/src/track-features-constraints.test.ts` (the `done`/`failed` row shapes, §3.3) and the four `scripts/docs-truth-audit-*.test.ts` suites (the 2026-12-20 audit guards: §11.1). 39 files / 402 cases (server/packages/worker/scripts); the desktop main/renderer/shared suites are the 68 files / 502 cases of the Desktop unit row (107 unit files / 904 cases total in the pyramid) | Every PR, `pnpm test` | Yes | **Measured 2026-12-21, not a target.** `pnpm coverage` (`coverage.thresholds` in `vitest.config.ts`) gates the tree at global floors 64/49/56/61 (lines/branches/functions/statements); the 2026-12-21 final run under @vitest/coverage-v8 4.1.12 measured 70.11/56.83/63.18/67.54 (lines/branches/functions/statements; the 2026-12-14 post-slice run: 67.43/54.25/59.42/64.66; before the slice, 2026-12-14: 64.98/50.13/57.00/62.21; 2026-12-12: 64.75/50.03/55.82/62.01); the 2026-12-11 floors under coverage-v8 3.2.x counting (59/76/81/59) do not reproduce under 4.x with the same suite — the counter changed, not the coverage (§3.1). Per-glob floors: `apps/api/src/domain/**` 100/100/100/100 (measured aggregate 100 % on every axis over `rules.ts` — 102 lines / 69 branches, at the ADR-0010 floor — plus `recommendations.ts`, 26 lines / 12 branches; superseding the debt-closure tree's 82/71/100/82 aggregate, which predates the rules suites), `apps/api/src/routes/stream.ts` 91/82/82/90 (measured 2026-12-12: 93.41/84.78/83.33/91.84 over 91 lines / 46 branches / 12 functions, after the cover-art branch tests; the two uncovered functions are fault-injection paths, §3.1), `apps/api/src/lib/ranges.ts` 100/100/100/100 (measured 100 % on every axis over 24 lines / 34 branches, the ADR-0010 floor, met) and `apps/desktop/**` 42/32/35/40 (measured 2026-12-21 on the merged tree at 52.27 % lines / 42.60 % branches / 45.37 % functions / 50.61 % statements over 4295 lines / 3500 branches / 1210 functions / 5015 statements; the 2026-12-14 post-slice run: 46.70/37.88/39.09/44.71 over 4208 lines / 3413 branches / 1192 functions / 4903 statements; before the slice, 2026-12-12: 42.98/32.75/35.84/41.05; the 2026-12-10 33/74/67/33 figures were coverage-v8 3.2.x counting, §3.1). ADR-0010's requested floors are met for `domain/` and `lib/ranges.ts`; api lines are 85.89 % (89.23 % excluding `cli.ts`, 92 lines at 0 %). Floors are unchanged from 2026-12-14 and pass with the 2026-12-21 measurement |
| Integration (server) | Vitest + Postgres 16 (service container or `pnpm test:db`) | `apps/api/test/integration/**` (25 files, 191 cases: auth, library, playlists, playlist mutations, playlists lock, playback, tags, track deletion, upload edges, upload throughput, batch import status, organise, metrics, search, **search_doc writers**, **search branch caps**, stats/resume, recommendations (including the embedding-cosine ranking and its no-`done`-seed fallback), **recommendation bench** (the held-out generator, split and scoring maths, plus an end-to-end Postgres run), transcode, contract, health endpoints, **enrichment routes and cache** with a fake enricher — capability/feature gate, per-entity fields, shared 10/min bucket 429, disabled 11-call 404s, delete cleanup and in-flight delete race — and **artist image route** and **album cover route** 200/304/404, auth and shared 600/min bucket, plus the `hasExternalCover` presence bit on album, track, search and stats payloads) and `apps/worker/test/integration/**` (7 files, 63 cases: batch runner and the artist link, `import.upload` over real pg-boss, the worker process (SIGTERM), `features.analyze`, the `tags.write` reaper, **import integrity** with real ffmpeg — FLAC repair with all tags/cover/duration preserved, `file_damaged`, missing binary, signal/ENOSPC retries, over-limit preflight, rescan enrichment cleanup (including attempt rows) — and **background enrichment** with a fake enricher: stored/skipped/`not_found`/`unavailable`/missing-entity, sweep freshness/throttle/cap/order, import/scan/GC/boot sweep wiring, real pg-boss throttle dedupe, artist image and album cover storage/GC and combined orphan cache/attempt/image GC cleanup, and no orphan attempt when the entity is deleted during a failed lookup) and **Soulseek acquisition** with a fake companion (`apps/api/test/integration/soulseek.test.ts` 7 cases: disabled gate, async search normalisation, download creation/dedupe/active cap, confirm/cancel/retry, worker kick; `apps/worker/test/integration/soulseek.test.ts` 9 cases: full validate/import path, duplicate `alreadyInLibrary`, suspected-lossy confirmation, 48 h expiry, size mismatch, damaged bytes, unavailable companion, 409 duplicate enqueue, failed transfer). 32 files, 254 cases | Every PR, `pnpm test` (or `pnpm test:integration` for the API half only) | Yes | Every MVP route: 1 happy path, 1 auth failure, 1 validation failure. Integration-only coverage measured 2026-12-07 (11 files / 66 cases, before `tracks-delete.test.ts`): api 66.95 % lines / 65.22 % branches, worker 58.00 % / 61.77 %
| Security | Vitest, `apps/api/test/security/**` | 17 files, 151 cases after the Soulseek slice (`npx vitest list apps/api/test/security`; 148 on 2026-12-22 before it): `auth-tokens`, `cors`, `cover-bomb`, `deploy-artifacts`, `enrichment-ssrf`, `fs-streaming`, `http-limits`, `idempotency`, `login-lockout`, `login-timing`, `log-redaction`, `paths-property`, `protected-routes`, `rate-limits`, `refresh-sessions`, `single-user`, `uploads-security`, plus `support.ts`. Every SEC id in §4 names a case file; `enrichment-ssrf.test.ts` covers SECURITY threat 24 and §6.6 | Part of `pnpm test` | Yes | All 28 IDs green, every case file named in §4, and §4.1 empty. `deploy-artifacts.test.ts` also parses `deploy/Caddyfile`, `deploy/docker-compose.yml` and `deploy/backup.sh`, because nothing did and a Caddyfile that could not start reached the tree |
| Contract | `pnpm contract:check` + `apps/api/test/integration/contract.test.ts` | The document resolves, every operation has an id and a row in `API.md`, committed types are current, and the Fastify route table equals the documented operations | Every PR, inside `pnpm verify` | Yes | 0 undocumented routes, 0 stale generated types |
| Contract doc lint and breaking changes | Redocly + oasdiff | `pnpm contract:lint` (`@redocly/cli` devDependency, `redocly.yaml` at the root; the `recommended` ruleset over `docs/api/openapi.yaml`) runs inside `pnpm verify`. Breaking-change detection against the PR base runs as the `contract-breaking` CI job (`scripts/check-contract-breaking.sh`, pinned oasdiff 1.42.0 binary, checksum-verified; §5) — a job, not a `verify` step, because oasdiff is a Go binary and `pnpm verify` must run in a clean clone with no fetch beyond the lockfile. Two accepted widenings — the `method_not_allowed` response-enum value (PR #30) and `file_damaged` in `ImportError.code` (ADR-0025) — are waived finding-by-finding in `scripts/oasdiff-err-ignore.txt`; any other new value still fails the job. `schemathesis` is installed as the standalone nightly `schemathesis` workflow (pinned `scripts/schemathesis-requirements.txt`, boots the shipped compose stack; §5, CI_CD §4) — no hosted run has been observed yet; `prism` remains **not installed** | Every PR (`contract:lint` in `verify`; `contract-breaking` job on PRs) | Yes for `contract:lint`; `contract-breaking` reports on every PR but is not yet a required check (CI_CD §6) | Lint errors fail the build (the one tolerated warning is the deliberate localhost server entry); oasdiff exercised 2026-12-10 with a deliberate breaking change (§5) |
| Organise library | Vitest, unit + Postgres integration | `packages/fs/src/organise.test.ts` (18 cases: canonical tree, case folding, suffix chain including the ` (50)` / `blocked` boundary, order independence, self-move) and `apps/api/test/integration/organise.test.ts` (6 cases over a 300-track reduced fixture: dry-run, collisions, explicit confirm, apply, worker recheck, symlink refusal) | Every PR, `pnpm test` | Yes | Dry-run moves nothing; apply resolves every case-insensitive collision, including one the index does not know about, and a second run is a no-op. The highest suffix a plan can carry is 50, the `OrganiseCollision.suffix` maximum; the next collision is `blocked`, never ` (51)`. The 20k wall clock is measured separately (§6.1: 341 ms plan, 42.8 s apply, browse p95 247 ms during the apply). The desktop calls the action, gated on `library.organise` and behind a typed `ORGANISE` confirmation (Settings → Library). |
| Metrics endpoint | Vitest, unit + Postgres integration | `apps/api/src/lib/metrics.test.ts` (rendering, escaping, buckets, determinism), `packages/config/src/config.test.ts` (flag/token rules) and `apps/api/test/integration/metrics.test.ts` (off: route absent, 404; on: 401 without token, documented families rendered, real stream requests and bytes move the Range/byte counters) | Every PR, `pnpm test` | Yes | Off by default, never anonymous, templated route labels only |
| Desktop unit | Vitest | **Seventy-three** files, 529 cases (61 renderer files / 392 cases — 24 node / 180 and 37 jsdom / 212 — plus 12 main/preload/shared files / 137): `main/auto-update.test.ts` (22: the launch and 6 h checks, the `-rc.` gate, feed logging, install-on-quit disarmed before the unsigned-build dialog opens, a quit while the dialog is open installing nothing, a download that finishes after `stop()` opening no dialog, a failed dialog disarming install-on-quit, a rejected in-flight download observed instead of crashing main), `components/RuleEditor.test.ts` (4), `components/DeleteTracksDialog.test.tsx` (7: the single-track and batch naming, the default file deletion with its typed `DELETE` gate, unchecking it, cancel calling nothing, and calling `onDeleted` only after a successful delete), `components/TrackTable.test.tsx` (11: the selection bar appearing only after a ctrl-click with agreeing count copy, clearing it, and `Remove…` opening the delete dialog naming the selected count; the thumbnail button playing the row without selecting it or opening details, toggling to `Pause` and back to `Play`; ctrl-clicking the thumbnail not toggling selection and double-clicking it playing the row; Ctrl/Cmd+A select all and Delete opening the dialog; clearing bulk selection only after a successful delete; one row tab stop exposing only the active row's buttons, with arrows/Home/End/PageUp/PageDown moving focus and keeping the active row tabbable; Enter playing and modifiers queueing; Shift/Ctrl/Cmd+Space toggling selection), `lib/upload-copy.test.ts` (7), `lib/upload-summary.test.ts` (5: the drawer's counts in one pass, `file_damaged` counted failed and non-retryable), `lib/uploads-cache.test.ts` (18: the delta reducer), `lib/upload-expiry.test.ts` (9: the five-second retirement and expiry boundaries), `lib/dev-credentials.test.ts` (3), `main/upload-engine.test.ts` (29: flush, chunk ranges, poll scheduler, 429 gate, hash workers, the cancelled/expired 404 and retry paths), `main/selection.test.ts` (11: the folder walk and the one skip count), `main/logger.test.ts` (12: no credential shape survives, circular and non-enumerable errors, path reduced to its leaf), `main/api-paths.test.ts` (13: the generated route table equals the document, both the prefixed and the renderer's prefix-less spelling resolve, the helper refuses an unknown operation, `api-client.ts` has no hand-written URL, every renderer `get`/`request` path literal resolves against the route table, every renderer path literal outside the UI router resolves too, the scanner bites on a drifted path, and the docs are held to that truth), `shared/codecs.test.ts` (14), `shared/external-links.test.ts` (11), `hooks/useUploadSkips.test.ts` (2), `lib/selection.test.ts` (4: the set behind `Ctrl/Cmd+A`, `Ctrl/Cmd+click` and `Delete`), `main/ipc.test.ts` (11: every request/response channel registered exactly once and exercised through the real preload module, an untrusted sender refused on all of them, an invalid payload answered `invalid_request` with the payload-channel set derived from the handlers, `apiRequest` refusing a path the document does not define and the three credential prefixes, `uploadSkipped` emitted once per selection and the auto-update state bridge), `lib/capabilities.test.ts` (6: the `search`/`stats.detail`/`library.organise` gates plus enrichment requiring both `enrichment.musicbrainz` and `features.externalEnrichment` and Soulseek requiring both `soulseek` and `features.soulseek`), `lib/organise.test.ts` (3: the plan projection), `store/player.test.ts` (23: shuffle permutation and remapping, repeat off/all/one, shuffle-start from the full permutation, queue mutation order, the pending resume seek, recommendation reasons in the queue, previous restarting the track or resetting the registered audio element past 3 s, shuffle-order reordering with raw linear semantics when shuffle is off, removal following the displayed next row/stopping at the shuffle end, and snapshot/restore round-trip), `lib/resume.test.ts` (5: the cross-device candidate pick and the mid-track window) and `lib/recommendations.test.ts` (5: reason labels and the capability gates), `lib/errors.test.ts` (40: every server error code's one UI line including `file_damaged` and `queue_incomplete`, the default line for a missing or unknown code, and the failure-shape handling in `failureCode`/`failureMessage`), `lib/year-in-review.test.ts` (4: the year totals as rows, and the months with plays titled by month name with the zero buckets dropped), `hooks/useRadio.test.tsx` (5, jsdom + React Testing Library: the artist and album seeds queue the server list under the page's context label with its reasons, an empty list queues nothing, failures map through `onError`) and `pages/ArtistPage.test.tsx` (12, jsdom + React Testing Library: the four radio/error cases — Play radio starts artist-seed radio and queues it under the artist name, the button is hidden without the `recommendations` capability, a radio failure shows its line with a retry, an unloadable artist shows the error banner — plus three enrichment-gating cases, polling while enrichment is missing stopping once facts arrive, the bounded 60 s poll window stopping for a no-match entity, Play artist/Add to queue draining every cursor page instead of the first feed page, and Load more reaching albums past the first page); `pages/AlbumPage.test.tsx` (4, jsdom: the same 5 s bounded polling stop once facts arrive and no polling/Metadata with enrichment off, Play/Add to queue draining every album track page, and using the embedded track cover for the album hero instead of the enrichment route); `components/TrackDetailPanel.test.tsx` (8, jsdom: track detail polling stop and enrichment-off gating, keeping the panel open while pending and closing with Track saved once written, failed file write with Retry, unsupported container explanation instead of Track saved, a timed-out file write with an honest message, polling stop and retry re-check, modal Escape from a text field, and a clickable panel backdrop while the dock background stays inert); `main/links.test.ts` (2: trusted-renderer server-origin and curated enrichment hosts open, arbitrary hosts/look-alikes/credentials/untrusted senders refused); `preload/links.test.ts` (3, jsdom: trusted http/https clicks forward to the external-link channel, other schemes/synthetic/inactive clicks ignored, same-origin app links left to the router); `main/stream-proxy.test.ts` (3: `/artist-image/{id}` forwards to `getArtistImage` and `/album-cover/{id}` to `getAlbumCover` with the bearer token in main and returns headers/bytes, non-UUID/unknown kinds answer 404 before the API is called). The same slice adds `main/telemetry.test.ts` (6: flushing ten events or a 30 s partial batch as `POST recordPlaybackEvent` with deviceId and desktop source, deferred 429/5xx/network retries without dropping the batch, clearing on `SignedOut`, the 200-event cap), `App.test.tsx` (12: DOM media-key keydown ignored when MediaSession exists, fallback works without MediaSession even with a modal open, `MediaTrackPrevious` fallback resets `audio.currentTime` past 3 s, modified/composing Space and q/u refused while plain Space and text inputs keep their rules, Escape closes an open overlay even from a text/range input, Space drives transport on a range slider but never from text, arrows seek and Ctrl/Cmd+arrows step tracks while guarding native controls, Alt+arrows adjust volume and M mute restores the previous level, `/` focuses and selects route search and `?` toggles the real help sheet, `?` does not open the help sheet over another modal, Q/U never fire from a range, checkbox or text input, and each arrow seeks once with Shift taking 30 s while Ctrl/Cmd steps tracks without compounding), `components/PlayerBar.test.tsx` (9: MediaSession registers play/pause/stop/previoustrack/nexttrack/seekto and each invokes its transport once; `previoustrack` resets the audio element past 3 s keeping the track; repeat-off natural end stops without replay or error; repeat-one restarts the same element in place; an interrupted-play `AbortError` is ignored; the same track source reloads after a queue clear and Undo restore; a real play failure surfaces `playback_failed`; the dock seek draws the waveform and mutes the stream while scrubbing until release commits `currentTime`; a keyboard seek applies immediately without muting), `lib/scratch.test.ts` (3: the drag-to-rate mapping speeds up/slows down and clamps 0.5–1.75×, angle normalisation into [0, 360), and the `Normal speed` / `N% faster` / `N% slower` labels), `lib/waveform.test.ts` (2: deterministic bars per seed and count, every bar within the 16–100 % envelope and differing across seeds), `components/PatternPlaylistDialog.test.tsx` (4: name maxLength 200 with trimmed validation messages and disabled Create, Enter double-submit sends one request with one key and disables controls, closing while busy drops response/toast/invalidation/save, retry reuses the key for the same payload and changes it when payload changes), `lib/keyboard.test.ts` (15: text-input classification excluding range sliders, `Space` toggling for buttons/links/body and never from text fields, claiming Space from a range slider while leaving checkbox/radio/file/colour inputs native, modifier/repeat/IME-composition guards, media keys working from a text field and mapping on their own, and q/u obeying the same guards), `lib/pattern-playlist.test.ts` (15: the six patterns, suggested names, closed-rule validation, out-of-choice and array-cap errors, and 200-character bounded artist/genre fallbacks), `components/EnrichmentPanel.test.tsx` (18: artist/album/track fact lists with null/empty facts omitted, artist biography/aliases/genres/members/links, album/track genres and album links, compact empty state without a fetch action, manual refresh through the three enrich paths with loading state, `not_found`/`service_unavailable`/fallback lines, reset on entity change and ignoring stale prior-entity success/error, non-contract corrupt fields ignored), `components/Artwork.test.tsx` (6: artist image through the media proxy, monogram fallback on absence/error/no base URL, embedded cover resolved through its representative track, and cached external album cover used only when the album has no embedded cover), `lib/enrichment-polling.test.ts` (2: 5 s bounded 60 s polling window, stop/reset on enrichment/entity/gate), `components/UploadRowItem.test.tsx` (4: uploading bytes with a real progressbar and cancel, a retryable failure with its one-line error/retry/remove, duplicate Open, and `file_damaged` labels the row Damaged with the one-line message and no Retry, asserting the icon wrapper by its `title` instead of a CSS selector) and `pages/PlaylistsPage.test.tsx` (3: `From pattern` creates a smart playlist and opens its route, the genre pattern uses slugs, and a failed create shows the error banner). The Afterglow redesign (2026-12-23) adds `components/AddToPlaylistDialog.test.tsx` (3: manual playlists only, POST of selected track ids with an idempotency key, empty state and server error), `components/CommandPalette.test.tsx` (5: navigation/action filtering and running the selected command, Escape close and upload action, combobox/listbox selection state and live result count, unmatched-query echo, focus trap and trigger restore), `components/Field.test.tsx` (2: error associated via aria-describedby/aria-invalid without entering the label, valid field clean), `components/NowPlaying.test.tsx` (17: persistent toast inside the dialog away from transport, real queue/waveform keyboard seek/collapse, shuffle up-next and Next follows the second row, remove/reorder/clear queue, reordering the displayed shuffle order with correct disabled states, removing the current row under shuffle continuing with the displayed next track, Undo toasts for removing the playing row and for Clear queue restoring the previous state, playback error Retry above overlay, empty recommendation status, radio failure Retry, focus-trapped modal with inert background and Escape from the volume range restoring the dock trigger, the record's drag scratch bending and restoring `playbackRate`/`preservesPitch`, keyboard arrow pitch bending with keyup reset, unmount mid-scratch restoring the transport, and the queue thumbnail play button toggling the current entry and playing/double-clicking another), `components/ShortcutsHelp.test.tsx` (1: accessible shortcuts dialog listing real keys, focus trap and Escape close), `components/Sidebar.test.tsx` (6: mobile off-canvas inert/hidden while closed with menu controls, no fake online card, focus move/trap/restore, backdrop close, route-link/desktop-viewport close, aria-current active link), `components/UploadDrawer.test.tsx` (4: named modal, Clear finished disabled until settled/failed rows exist, focus/Escape/topbar trigger restore, backdrop scrim clickable while the background stays inert), `hooks/useRouteFocus.test.tsx` (4: initial focus preserved and document title set, navigation scroll reset/h1 focus/screen announcement, detail-loading main focus then h1, async deep-link heading updating the title without stealing focus or announcing), `lib/overlay-focus.test.tsx` (3: focus inside/inert background/Tab trap/Escape/restore, nested top-layer Escape only, IME Escape ignored), `lib/playback.test.ts` (7: full album/artist/search cursor pagination and disc/track ordering, the old 100-page cap removed with a cursor-loop rejection, and album/library shuffle playback starting from the first slot of the full permutation), `lib/query-invalidation.test.ts` (2: Home/For You/recommendation/stats invalidation after a library change, playlist detail/items plus Home smart-playlist caches together), `lib/roving.test.ts` (4: arrow row movement and clamps, Home/End and 14-row viewport jumps, unhandled/empty null, Shift/Ctrl/Cmd+Space selection chord), `lib/tag-write.test.ts` (3: bounded pending/running polling with terminal stops and capability/retry reset, stable write-back failure copy), `pages/ForYouPage.test.tsx` (3: library fallback without recommendations, real seed tracks/discovery cards/forgotten favourites with reasons, seed radio and Surprise me fetching a real track), `pages/GateScreen.session.test.tsx` (1: successful login replaces the gate even with a concurrent unsigned session get), `pages/GateScreen.test.tsx` (4: connect then sign in with accessible labels, connect error with Test again, first-click connect while blur reachability is pending, login error outside the label with password described/invalid), `pages/HomePage.test.tsx` (2: real sections and playback from the hero, alphabetical artist fallback labelled library artists), `pages/NeedsReviewPage.test.tsx` (8: table contract and only changed fields saved then advance, Skip without saving, required-field validation sending nothing, empty feed, wait for file write to settle before advancing, failed edit stays open with Retry without advancing, a timed-out write with Retry stopping polling and re-checking the track, unsupported container stays on card with index-only notice), `pages/OrganisePage.test.tsx` (3: dry-run diff and typed dialog confirmation, zero-move Library organised, collision and blocked facts), `pages/PlaylistPage.test.tsx` (3: playlist table single tab stop, arrow/Home/End navigation, Enter play and Shift/Ctrl queue with truncation titles; thumbnail play button queueing the playlist and toggling Pause/Play without restarting, and double-click playing instead of leaving the row paused), `pages/SearchPage.test.tsx` (3: capability redirect, accessible Search textbox and grouped results, query echoed in no-results), `pages/SettingsPage.test.tsx` (3: real server/account/appearance/cache facts and controls, sign-out confirmation, keyboard-help entry), `pages/StatsPage.test.tsx` (4: stat cards/monthly chart/e2e headings, no-plays empty state, error banner with Retry, stats.detail redirect) and `pages/TracksPage.test.tsx` (5: server-search filter and Play all drain every matching page without scanning loaded pages, scanning every search page before applying genre/codec facets/Play all/No matches, activated filtered row queues the complete set, no matches only after search completes with no next page, filter disabled without search capability). No MSW. `@testing-library/react` and jsdom are root devDependencies (test-only; they never reach the packaged app), used through a per-file `// @vitest-environment jsdom` docblock so the node-environment suites are unchanged. `components/ResumePrompt.test.tsx` (2: the other-device offer toasts once and accepting it queues the track at the offered position; a completed or under-three-second listen makes no offer) exercises `ResumePrompt` end to end at component level (fetch → toast → accept → pending seek); closed 2026-12-11 (A12), evidence: that file's 2 cases green in the 28-file/258-case desktop run; re-counted on 2026-12-23 at 68 files / 502 cases, on 2026-12-24 at 70 files / 512 cases and after the playlist and queue thumbnail play buttons at 70 files / 516 cases | Every PR, `pnpm test` | Yes (as far as it goes) | `apps/desktop/**` is gated in `vitest.config.ts` at 42/32/35/40 (lines/branches/functions/statements); the 2026-12-21 merged-tree measurement is 52.27/42.60/45.37/50.61 (2245/4295 lines, 1491/3500 branches, 549/1210 functions, 2538/5015 statements), quoted in the Unit row above, so the line floor's slack is about 441 covered lines. The rendered `useRadio` and `ArtistPage` suites measure those files at 100 % and 87.01 % lines on a scoped coverage run (2026-12-11). The nineteen Playwright tests do not feed the coverage map |
| Desktop e2e | Playwright `_electron` against the packaged app, `pnpm test:e2e:desktop` (`--project=journeys`) | 19 tests in 11 spec files in `apps/desktop/e2e/specs/` (login, upload, play, seek, offline, tag-edit, delete, hardening, search-stats-organise, playback-modes, accessibility-manual); 25 `expectAccessible` calls across the ten scanned spec files (§9), and only the accessibility-manual test reaches no axe scan (it is the automated §9 keyboard script) | `desktop-e2e` job; every PR | Yes | All pass, max 2 retries; zero critical or serious axe violations on the scanned states. Measured 2026-12-21: **19/19 green** on this host in 4.9 min (Playwright duration), no visible window (ADR-0020), accessibility-manual included; re-run **19/19 green** on the final 2026-12-23 tree with all four axe tags including `wcag21a`; 19 tests in 11 files with 25 `expectAccessible` calls |
| Desktop packaging | `electron-builder` per OS in the `desktop-package` CI matrix, then a `yaml` parse of the feed each run writes; locally, `pnpm smoke:desktop` asserts the unpacked artefact's layout and launches it (§7.4) | Linux `AppImage`, Windows `nsis`, macOS `dmg` + `zip`, all `--publish never`; the job asserts the feed names a file that exists and carries the right version | `desktop-package` job, `workflow_dispatch` and `v*` tags only ([CI_CD](../ops/CI_CD.md) §8) | No — never runs on a PR | Three artefacts and three coherent feeds. Measured on Linux here: AppImage 132 821 858 B in 26.56 s with `latest-linux.yml` (372 B, sha512 matches); macOS `zip` 127 864 832 B with `latest-mac.yml` (345 B). The DMG and the NSIS installer are built only on their runners (`--mac dmg` stops at `spawn sips ENOENT` here; there is no wine), and no run of the job has been observed yet. The macOS and Windows artefacts are **unsigned** (`identity: null`, `notarize: false`): signing and notarisation are deferred by the owner (2026-12-10, a certificate-acquisition problem), so nothing here is evidence that a signed or notarised build works |
| Desktop visual | Playwright `toHaveScreenshot`, the `visual` project, `pnpm test:e2e:visual` | Four committed baselines in `apps/desktop/e2e/specs/__screenshots__/visual.spec.ts/`, taken over a catalogue reset to three fixtures: `library` and `upload-drawer` at 1280 × 800 and 1440 × 900, animations disabled, `threshold: 0.2` (per-pixel colour distance) with `maxDiffPixelRatio: 0.002` — 0.2 % of pixels, not a 0.2 % colour distance | By hand, and only on the host that produced them | No | **Expected to diff until the baselines are re-taken (A8, owner-only steps 2–3):** both faces are now bundled (`@font-face` for Bricolage Grotesque and Inter, `font-src 'self'`, licences beside the files) and the spec's guard asserts both resolve — body text computes to Inter and headings to Bricolage Grotesque (first in every heading tokens stack), through loaded `@font-face` checks and canvas probes. The four committed baselines were taken 2026-12-10 while the stack still resolved to Inter under the pre-Afterglow layout, so the gate now compares Afterglow renders (Inter body, Bricolage headings) against Inter baselines and `pnpm test:e2e:visual` is expected to diff; that diff is the stale-baseline state, not a renderer regression. Re-taking them needs a composited window an agent may not map (ADR-0020), so steps (2)–(3) are owner-only (§7.3, §11.1 A8 row) |
| Design tokens | `git diff --exit-code` after regeneration | `pnpm tokens` → `packages/design-tokens/dist` | Every PR, inside `pnpm verify` (last step) | Yes | Byte-identical regeneration |
| Accessibility | `@axe-core/playwright` inside the desktop journeys | `apps/desktop/e2e/support/axe.ts` runs `wcag2a` + `wcag2aa` + `wcag21a` + `wcag21aa` at 25 `expectAccessible` calls across the ten scanned desktop spec files (`accessibility-manual` carries none — it is the automated keyboard script); `critical`/`serious` fail the test, `moderate`/`minor` are `axe:advisory` annotations | `desktop-e2e` job, every PR | Yes | Zero critical or serious violations on 2026-12-10, and green again on the final 2026-12-23 packaged run with all four tags including `wcag21a`. The first run found one — `aria-prohibited-attr` on `.playing-mark` — fixed in `TrackTable.tsx` and `QueuePanel.tsx` (§9) |
| Performance | **measured, not a gate** | `scripts/load-test.ts` (`pnpm bench:load`): three devices plus five default phases (devices 600 s, browse burst, `GET /search`, radio, rate-limit probe) and an opt-in browse-under-import phase, a 2k-track catalogue (`LOADTEST_INFLATE_TO`, default 2 000 — the reference scale of PRODUCT_SPEC §10.1; raise it to 20 000 for the stress case in LOAD_TEST §1), api/worker/postgres each capped at 1 CPU / 1 GB. `scripts/bench-browse.ts` and `scripts/bench-import.ts` stay as narrower developer tools. Results: [`LOAD_TEST.md`](LOAD_TEST.md) — 2026-12-10, measured on the 20 000-track stress catalogue: browse p95 29.6 ms (target 150), TTFB p95 5.2 ms (300), radio p95 37.8 ms (300), **search p95 63.7 ms (target 200, met on run7, 2026-12-10; the earlier run5 was 990.9 ms, missed — LOAD_TEST §7.5)** | By hand; `LOADTEST_FAIL_ON_MISS=1` makes it exit non-zero on a missed target | No | §6 
| Supply chain | **weekly, blocking via exceptions** | `.github/workflows/audit.yml` (no `continue-on-error`): `pnpm audit:test` (unit tests for the checker's matching logic, `node --test` over synthetic reports), then `pnpm audit:check` — `scripts/check-audit-exceptions.mjs` runs `pnpm audit --json` over the root workspace, the only one, prints a table, and fails on an unlisted finding, a package/severity/npm-id/dev-flag or version-range mismatch, a stale entry, or an expired `reviewDate` (advisories with no GHSA id fall back to `npm:<id>`). Separate workflow so its Monday schedule does not fire the whole `ci.yml` pipeline. Trivy runs in the build path, not here: the `image` job scans the built CI image and `publish-image` scans the pushed digest before signing (CI_CD §7; first local baseline 55 fixable HIGH/CRITICAL, worked 2026-12-11 — Debian packages upgraded in the runtime stage and Node's bundled npm toolchain removed from the shipped image; rescan of the rebuilt image found 0 fixable HIGH/CRITICAL at the unchanged exit-1 gate, SECURITY §9) — `audit-exceptions.json` names npm advisories, `.trivyignore.yaml` (currently empty) governs image CVEs | Schedule (Mon 07:00 UTC) and `workflow_dispatch` | Yes, for the weekly run (no `continue-on-error`) and on pull requests (`pull_request` trigger added 2026-12-11, so a new unlisted advisory fails the introducing PR); it is still not a required status check (CI_CD §6), and since 2026-12-12 there are zero listed findings: all five upgrade groups landed and `audit-exceptions.json` is empty (§11.1 A15 row). A red run means an unlisted/stale/expired finding. Measured 2026-12-12: **root 0 findings** (`pnpm audit:check` green; the root workspace held 32 on 2026-12-11) | Zero unlisted, stale or expired exceptions; closing one is an upgrade plus deleting its entry in the same commit (§8, CI_CD §4.1) |

## 3. Backend testing

### 3.1 Configuration

There is one `vitest.config.ts`, at the workspace root. There is no `apps/api/vitest.config.ts`, no
`projects` array and no `globalSetup` hook; nothing starts Postgres or applies migrations for you.
The real config, in full, is the resolution aliases (`@berrydisco/*` → each package's `src/index.ts`)
plus:

```ts
include: ['apps/**/*.test.{ts,tsx}', 'packages/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,tsx}'],
exclude: ['**/node_modules/**', '**/dist/**'],
environment: 'node',
fileParallelism: false,   // one shared database, truncated between files
testTimeout: 30_000,
hookTimeout: 60_000,
env: { NODE_ENV: 'test', LOG_LEVEL: 'silent' },
coverage: {
  provider: 'v8', enabled: false,          // `pnpm coverage` turns it on
  reporter: ['text', 'json-summary', 'lcov'],
  thresholds: {
    lines: 64, branches: 49, functions: 56, statements: 61,
    'apps/api/src/domain/**': { lines: 100, branches: 100, functions: 100, statements: 100 },
    'apps/api/src/lib/ranges.ts': { lines: 100, branches: 100, functions: 100, statements: 100 },
    'apps/api/src/routes/stream.ts': { lines: 91, branches: 82, functions: 82, statements: 90 },
    'apps/desktop/**': { lines: 42, branches: 32, functions: 35, statements: 40 },
  },
}
```

`fileParallelism: false` is the isolation strategy: every integration file truncates the tables it
uses (`resetDatabase()` in §3.2) instead of owning a schema, so files must not overlap. There is no
per-file schema, no transaction rollback and no migration step in a global hook.

**Coverage is v8** (`@vitest/coverage-v8` 4.1.12), off unless asked for: a plain `pnpm test`
instruments nothing and writes no `coverage/`. `pnpm coverage` (`vitest run --coverage`) writes
`coverage/` (text, json-summary, lcov; gitignored) and enforces the thresholds above. The floors
are the measurement, rounded down. Measured 2026-12-14 under 4.1.12 the tree is 64.98 % lines
(5383/8283), 50.13 % branches (3045/6074), 57.00 % functions (1102/1933) and 62.21 % statements
(5892/9470); the 2026-12-12 run measured 64.75 % lines (5384/8315), 50.03 % branches (3028/6052),
55.82 % functions (1093/1958) and 62.01 % statements (5891/9499). The functions floor rose from 55
to 56 on 2026-12-14 (the redaction helpers moved to `packages/redact` and SQL left `routes/`, so
the measured axis rose). The 2026-12-21 merged-tree run measures 70.11 % lines (6555/9349), 56.83 %
branches (3916/6890), 63.18 % functions (1378/2181) and 67.54 % statements (7225/10697), all above
the unchanged floors: `apps/desktop/**` 52.27 % lines, 42.60 % branches, 45.37 % functions and
50.61 % statements (2245/4295, 1491/3500, 549/1210, 2538/5015), and `stream.ts`
93.47/84.00/83.33/91.91. The preceding 2026-12-14 post-slice run measured 67.43 % lines
(6104/9052), 54.25 % branches (3647/6722), 59.42 % functions (1255/2112) and 64.66 % statements
(6696/10355), desktop 46.70/37.88/39.09/44.71 (1965/4208, 1293/3413, 466/1192, 2192/4903). Floors
are unchanged.
The floors set on 2026-12-11 (global 59/76/81/59, desktop 33/74/67/33, stream.ts 86/87/100/86;
merged measurement 61.67 % lines / 76.90 % branches (3097/4027) / 81.43 % functions (750/921))
were taken under coverage-v8 3.2.x counting and do not reproduce under 4.x with the same suite
and code: branch/function denominators roughly double while lines/statements stay comparable —
the counter changed, not the coverage, and no test was removed to get here. Floors are therefore
re-set just under the 4.x measurement. Two stream.ts functions remain uncovered (the
derivative-enqueue failure log and the stream-read error handler): fault-injection paths with
no harness seam today, recorded here rather than silently excluded.
`apps/api/src/server.ts` is the only source exclusion (50 lines of `listen()`/signal boot,
exercised indirectly through `createHarness()`). The
`lib/ranges.ts` and `domain/**` per-glob floors are ADR-0010's requested 100 %, both met in full:
`domain/rules.ts` (64.81 % branches when last measured) reaches 100 % on every axis through
`apps/api/src/domain/rules.test.ts`, which drives every field, operator, artist branch and compiler
fallback through `rulesCondition` and asserts the rendered SQL and bound values separately.

Commands, from the workspace root (names from `package.json`, all of them real):

```bash
pnpm test               # vitest run: unit + integration + security; needs Postgres (164 files / 1368 cases, counted by `npx vitest list` on 2026-12-31)
pnpm coverage           # vitest run --coverage: the same suite plus the floors above; writes gitignored coverage/
pnpm test:unit          # vitest run --exclude '**/test/integration/**': the pure packages and the desktop; packages/db's migration and snapshot suites still need Postgres
pnpm test:integration   # vitest run apps/api/test/integration: the API half only (25 files, 191 cases — §2, counted by `npx vitest list` on 2026-12-31)
pnpm test:db            # disposable Postgres 16 on 127.0.0.1:55432 (docker), what the above expect; reuses a container already on that port and creates the test DB if missing
pnpm test:e2e           # alias for test:e2e:desktop (§7.3; builds and packages first)
```

Two consequences worth stating, because the names mislead:

- **`pnpm test:integration` does not run the worker suites.** They live in
  `apps/worker/test/integration/**` (6 files, 54 cases: `concurrency.test.ts`, `enrichment.test.ts`,
  `features.test.ts`, `import-analyze.test.ts`, `import-integrity.test.ts` and `tag-reaper.test.ts`) and are reached
  only by `pnpm test` — which is what `pnpm verify` and the CI `verify` job run.
- **`pnpm test:unit` excludes every `**/test/integration/**` path**, so it is not a complete
  unit run and not database-free: the worker's integration file leaves with it, while
  `packages/db`'s migration and schema-snapshot suites stay and still need Postgres. It is a
  loop for the pure packages, not the gate.

The coverage floors are enforced by `coverage.thresholds` in `vitest.config.ts` and bite only
under `pnpm coverage` (CI runs it after `pnpm verify`, §8); a plain `pnpm test` neither
instruments nor fails on coverage.

### 3.2 `packages/test-utils`

The shared toolkit (`packages/test-utils/src/index.ts`, nine exports). It is what
`apps/api/test/helpers.ts` builds on, and the API harness is the thing tests actually import:

| Export | What it really does |
| --- | --- |
| `TEST_DATABASE_URL` | `TEST_DATABASE_URL` → `DATABASE_URL` → `postgres://berrydisco:test@localhost:55432/berrydisco_test` |
| `MIGRATIONS_DIR` | Absolute path to `packages/db/migrations` |
| `TEST_ADMIN_EMAIL`, `TEST_ADMIN_PASSWORD` | The seeded single user (`owner@example.com`) |
| `makeTestConfig(overrides?)` | A full `AppConfig` plus a `mkdtemp` data directory; returns `{config, dataDir, cleanup}`. Not a server. Includes `ENABLE_ENRICHMENT: true`, `ENRICHMENT_CONTACT: DEFAULT_ENRICHMENT_CONTACT`, `enableEnrichment: true` and `enrichmentContact: DEFAULT_ENRICHMENT_CONTACT` (ADR-0026) |
| `openTestDatabase(url?)` | Opens a pooled `postgres` client **and runs `migrate()`** so the schema is current |
| `resetDatabase(sql)` | `TRUNCATE` over 16 mutable tables (including `metadata_enrichments` and `metadata_enrichment_attempts`), `CASCADE` |
| `seedAdmin(sql, config)` | Inserts the admin from config (Argon2id) |
| `fixture(name)` | Absolute path to `test/fixtures/<name>` |

`apps/api/test/helpers.ts` adds `createHarness()`: it boots the real Fastify app with
`app.listen({port: 0})` against the test config, wires a synchronous in-process `enqueue` (so
`import.upload`, `import.scan` and `tags.write` run without pg-boss), and exposes
`{app, sql, config, baseUrl, dataDir, workerCtx, awaitTagWrites, awaitJobs, ffmpegRuns, close}`. Requests go over a real
socket through `call(baseUrl, method, path, {token, body, headers})`, which returns
`{status, body, headers, text}`; `app.inject()` is not used. It accepts an `enricher` option (a
fake `Enricher` for the enrichment integration tests; no test constructs a real MusicBrainz
client and none touches the network). That is the whole harness. There is no
`startApi`, `loginAs`, `buildTempLibrary`, `frozenClock`, `expectError` or `captureLogs`.

The fixture set is **eight** files, 292 717 B in total, committed under `test/fixtures/` (no LFS;
the only generator is for the bomb, below):

| File | Covers |
| --- | --- |
| `01-test-track.flac` | FLAC, complete tags, embedded PNG cover; the tag-writer happy path |
| `02-mp3-track.mp3` | MP3, ID3v2.4 tags, no cover |
| `03-alac.m4a` | ALAC in MP4; rejected at import with `unsupported_codec` while the transcode cache is off, and the derivative source when it is on (ADR-0021) |
| `04-untagged.mp3` | MP3 with no tags; filename fallback and `metadataConfidence: low` |
| `05-second-track.flac` | Second FLAC with distinct bytes and tags (two-track libraries) |
| `06-aac-faststart.m4a` | AAC in MP4 with `moov` before `mdat`; forces the writer to shift chunk offsets |
| `07-wma-track.wma` | WMA (wmav2, 1 s): the AC-21 rejection when the cache is off, the end-to-end input when it is on |
| `bomb-cover.flac` | FLAC with ordinary tags and a valid 7000 × 7000 Adam7-interlaced PNG cover that inflates to 147 MB of RGB: SEC-23's decompression bomb, 173 958 B |

[`test/fixtures/README.md`](../../test/fixtures/README.md) is the source of that table and carries
the `ffmpeg` command that regenerates the audio files. There is exactly one negative fixture —
`bomb-cover.flac` — and no others: no `not-audio.flac`, no `alac-in-m4a.m4a` (the real `03-alac.m4a`
plays that role), no `oversize-declared.flac`. The cases that need one synthesise bytes in the test
(`apps/api/test/integration/uploads-edge.test.ts`, `apps/worker/src/tags/tags.test.ts`).
`bomb-cover.flac` is not produced by ffmpeg: `node test/fixtures/generate-bomb-cover.mjs` rebuilds
it byte-identically from `01-test-track.flac` and is not run in CI. It has to be Adam7-interlaced
to be a bomb at all: libvips streams a progressive PNG row by row (52 MB peak on the same artwork)
and materialises an interlaced one (188 MB), which is what makes the RSS bound in SEC-23 mean
something. ADR-0025's corrupt upload inputs are synthesised at test time from the committed
audio fixtures (byte flip, truncation, garbage); no damaged fixture is committed.

### 3.3 Migrations

`packages/db/src/migrate.test.ts` owns a dedicated database (`berrydisco_migrate_test`, dropped to a
schemaless `public` before each case) and answers the first three claims of this section directly:

| Assertion | Case |
| --- | --- |
| Every file applies once, lexicographically, and a second run returns `[]` | «applies every migration once, in lexicographic order, and a second run is a no-op» |
| The registry is created inside the advisory lock, not before it | «creates schema_migrations only after taking the advisory lock» |
| Four processes racing apply a pending file exactly once | «applies one pending migration exactly once when several processes race» |
| A `*.sql` file whose name does not match fails the run instead of being skipped | «fails closed on a `*.sql` file whose name does not match» |
| An empty file is recorded, so `assertSchemaCurrent` converges | «records an empty migration so assertSchemaCurrent converges» |
| The worker waits through a migration another process applies, then boots | «waits through a migration another process applies, instead of refusing to boot» |
| The worker refuses to boot after the window and names every pending file | «refuses to boot after the window and names every pending file» (the clock is injected: `attempts`/`delayMs`, defaults 30 × 2 s) |
| `0007`'s resume and stats indexes exist with the documented key order | «leaves play_events with the indexes the resume and stats queries use (0007)» |
| The live migrated schema equals the committed structural snapshot | «matches the committed schema-snapshot.json» and «is stable across two builds of the same database» (`packages/db/src/schema-snapshot.test.ts`, its own per-process `berrydisco_schema_snapshot_test_<pid>` database) |

The `503` from `/health/ready` while migrations are pending is **not** a behaviour to test: the API
applies migrations before it listens (`apps/api/src/server.ts` awaits `migrate()`), so a client sees
a refused connection, not a `503`; the worker is the process that waits (`assertSchemaCurrent`). The
Snapshot equality is asserted structurally, not with `pg_dump` (a dump pins the Postgres version
rather than the schema): `schema-snapshot.test.ts` builds the snapshot from the live migrated
database through `information_schema`/`pg_catalog` — tables, columns with types (rendered by
`format_type(atttypid, atttypmod)`, so precision/scale, arrays and domain use are captured),
nullability, defaults, identity and generated-column attributes, non-default collations, indexes
and primary-key/unique constraints, sorted by schema, table, ordinal position and name — in
`packages/db/src/schema-snapshot.ts`, and compares it against the committed
`packages/db/src/schema-snapshot.json`. A migration that changes a table, column, index or
primary-key/unique constraint fails the test with a structural diff (naming the table, column or
index and the changed field) until the file is regenerated with `pnpm schema:snapshot` and
committed with the migration. The snapshot also includes `public.schema_migrations`, whose
DDL is in `packages/db/src/migrate.ts` rather than a migration file, so a change there also
needs `pnpm schema:snapshot`. The suite's per-process database is dropped in `afterAll`
(`DROP DATABASE IF EXISTS ... WITH (FORCE)` via `dropSchemaSnapshotDatabase`, after its pool
closes; `pnpm schema:snapshot` drops it in its `finally`), so a run leaves no database behind.
Index definitions, defaults and generated expressions are deparsed
text, so they are stable per Postgres major version (CI and deploy pin `postgres:16-alpine`), not
across majors. Views, sequences, triggers, function bodies, foreign keys, check constraints and
enum/domain definitions are outside this snapshot and remain covered (where they are covered) by
their own tests. The migrations are still
the source and the snapshot is compared against the live migrated database, not against any
hand-maintained schema file (`packages/db/src/schema.ts` and `drizzle-orm` were removed by the
2026-12-14 audit: it was a stale second source of truth no query imported).

### 3.4 Fast and slow

`pnpm test:unit` is the fast loop. It excludes `**/test/integration/**` but is not database-free:
`packages/db/src/migrate.test.ts` and `schema-snapshot.test.ts` stay in it and open sockets and
create databases, so Postgres must be reachable. It is **not** sandboxed: `packages/fs/src/fs.test.ts` and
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

### 3.7 Transcode cache (ADR-0021)

The cache is opt-in, so its tests have two halves: the pure policy (profiles, path, eviction,
`detectAudio` with the switch off and on) needs no database, and the job plus the HTTP behaviour
need Postgres and a real ffmpeg (installed on this host and by the CI `verify` job). Nothing here runs on a sold device or
uses a signed build.

| File | Case | Expected |
| --- | --- | --- |
| `packages/fs/src/derivatives.test.ts` | ALAC/APE/WMA/DSD profile mapping | `aac-160`, `audio/mp4`; FLAC/MP3/AAC/Vorbis/Opus/PCM stay unmapped |
| same | `detectAudio` with the switch off | `.wma`, `.ape`, `.dsf`, and a WMA renamed `.flac` throw `UnsupportedCodecError` (AC-21) |
| same | `detectAudio` with the switch on | WMA/APE/DSD accepted by extension + signature; content that disagrees with its extension is still refused |
| same | `derivativeRelativePath` | `transcode/{sha256}/aac-160.m4a`; a digest that is not lowercase hex throws |
| same | `derivativeSize` / `touchDerivative` | empty and missing files are not ready; touch moves mtime forward |
| `apps/worker/src/transcode-cache.test.ts` | Under the cap | nothing evicted |
| same | Over the cap | least-recently-used files removed until the total fits; touched file kept |
| same | Crash leftovers | `.part-*` older than an hour removed, one an encoder is writing kept and not counted |
| `apps/worker/src/transcode.test.ts` | argv | fixed prefix, `-protocol_whitelist file`, the input demuxer, `-t 14400`, `-threads`, the output muxer and the absolute source; a missing binary rejects with `ENOENT` |
| same | ALAC fixture, real ffmpeg | `transcode/{sha256}/aac-160.m4a` written, MP4 `ftyp`, original untouched |
| same | Second run | `cached`, ffmpeg spawned once, log line `media.derivative cache hit` |
| same | Encoder failure | job rejects, no derivative and no `.part-*` left |
| same | Cap smaller than the output | the new derivative is evicted (`evicted: 1`) |
| same | FLAC track or a deleted track | `skipped` with `codec_not_transcodable` / `track_missing`, no spawn |
| same | `library.gc` with orphan `metadata_enrichments` rows | deletes rows whose artist, album or track no longer exists (`orphanEnrichments: 3`), keeps rows whose entity exists |
| `apps/api/test/integration/transcode.test.ts` | Import a WMA with the cache on | imported, derivative produced, `/server/info` advertises `transcode.cache` and the three extensions |
| same | `GET /stream` with a derivative | derivative bytes, `audio/mp4`, `X-Berry-Audio-Source: derivative`, `X-Berry-Transcode-Profile: aac-160` |
| same | `GET /download` | the original WMA bytes, `X-Berry-Audio-Source: original` |
| same | `Range` on a derivative | `206` with `Content-Range` against the derivative's size |
| same | Second play | no ffmpeg invocation |
| same | Derivative deleted, then streamed | original bytes first, job re-enqueued, next play derivative |
| same | Cache off | `POST /uploads` for `.wma` is `415 unsupported_codec`, no `transcode.cache` capability, zero spawns |

### 3.8 Enrichment and import integrity (ADR-0024, ADR-0025)

The 2026-12-14 slice adds two server test groups, neither touching the network: the enrichment
tests fake DNS and the HTTP transport, and the import-integrity tests use the injectable runner or
the real `ffmpeg` on synthesized corrupt copies.

| File | Cases | Expected |
| --- | --- | --- |
| `packages/enrichment/src/musicbrainz.test.ts` | 36 | MusicBrainz mapping for artist, album and track (null fields omitted, tags capped at 20, earliest release date, aliases/genres/members/links with safe-URL filtering, host-normalised streaming/social links and caps, album genres/links, track genres), non-UUID MBIDs rejected in every mapper and search result, track lengthMs normalised to non-negative safe integer or null, Wikipedia extract sanitising, English Wikipedia summary and Wikimedia image fetch/rejection (originalimage fallback, non-Wikimedia thumbnails ignored, wrong content type/magic/oversized image rejected best-effort) with stable warning identifiers, Wikidata enwiki fallback and `thumb.wikimedia.org` image fetch, bounded transient 429/5xx retry (persistent failure still maps to `http_error` without leaking the body), public/blocked IPv4/IPv6 classification including NAT64/6to4/Teredo/benchmarking/ORCHID/3fff/5f00, exact host and URL policy including the new hosts, redirect/timeout/size limits, Lucene escaping, serialized 1 req/s per-process limiter (including default clients sharing the module limiter), Wikipedia extract Unicode/absurd-input sanitisation and thumbnail non-default-port refusal, search and lookup request construction with the required User-Agent |
| `packages/enrichment/src/deezer.test.ts` | 9 | ADR-0029 Deezer fallback: name normalisation and strict exact matching (case/diacritics/punctuation, homonym and fuzzy rejection), artist/album/track request construction, error-object and malformed-payload handling without leaking the body, artist/album/track mapping with popularity, genres and duration/ISRC, exact `cdn-images.dzcdn.net` URL validation and album-detail id validation |
| `packages/enrichment/src/fallback.test.ts` | 9 | ADR-0029 fallback chain: MusicBrainz artist augmented with Deezer photo/popularity/source tracking, MusicBrainz outage falling back to Deezer with an English→Spanish Wikipedia biography, homonym rejection, unavailable-vs-not-found precedence, MusicBrainz success kept when Deezer is unavailable with the Wikimedia image fallback, album cover augmentation and Deezer-only album facts, Wikipedia search biography when MusicBrainz has no relation, track fallback and stable warning identifiers |
| `packages/enrichment/src/image.test.ts` | 2 | Artist image magic-byte sniffing (JPEG/PNG/WebP accepted; SVG/GIF/HTML rejected) and content-addressed atomic storage under `derived/enrichment/artist/<sha256>.<ext>` and `derived/enrichment/album/<sha256>.<ext>` |
| `packages/enrichment/src/repository.test.ts` | 7 | `decodeStoredEnrichment` prefers the `fetched_at` column over the payload timestamp and falls back to the payload timestamp when the column is missing; decodes pre-ADR-0028 payloads without inventing optional fields; returns null for malformed or timestamp-less payloads; drops unknown keys and wrong-typed arrays/links/images while preserving a valid cached image; the ADR-0027 attempt retry policy suppresses `not_found` for 30 days and `unavailable` for 15 minutes |
| `apps/api/test/integration/enrichment.test.ts` | 16 | Capability present and `features.externalEnrichment` true with the default config (ADR-0026; capability absent and feature false with `ENABLE_ENRICHMENT=false`); `enrichment: null` on detail reads before a fetch and absent from lists; artist, album and track lookup sends only per-entity stored names, persists one row and returns the cached object; re-enrich replaces the row; 404 for a missing entity or no match, 503 for upstream failure with attempts recorded and cleared on a successful manual refresh; deleting a track and its emptied album removes cache and attempt rows; pre-ADR-0028 cached payloads decode on detail reads and stay omitted from lists; a disabled server answers 404 `enrichment_disabled` on every one of 11 calls per route without spending quota; the three enabled routes share one 10/min bucket and the 11th call answers 429 `rate_limited` with a positive integer `Retry-After` (≤60 s); an in-flight lookup racing an entity delete answers 404 and stores no cache row; a corrupt stored payload is sanitised on the detail read instead of crashing |
| `apps/api/test/security/enrichment-ssrf.test.ts` | 16 | SECURITY §6.6: scheme/host/port/credential refusals, every blocked address family (including NAT64/6to4/Teredo/benchmarking/ORCHID/3fff/5f00), any non-public DNS answer rejected, connection pinned to the validated public address with the allow-listed hostname, at most two revalidated redirects including cross-host DNS revalidation, 10 MiB JSON and 2 MiB image caps destroying an oversized stream, exact Wikipedia/Wikimedia/Wikidata hosts and look-alike refusals, `fetchBytes` revalidating scheme/port/credentials/redirect hops on the new hosts, 5 s timeout, disabled (`ENABLE_ENRICHMENT=false`) capability omitted/`externalEnrichment: false` and 11-call 404s per route |
| `apps/api/test/integration/album-cover.test.ts` | 3 | `GET /albums/{albumId}/cover`: 200 with stored content type/ETag/cache-control and 304, 404 `no_cover` for missing album/metadata/file and 401 without auth |
| `apps/api/test/integration/artist-image.test.ts` | 6 | `GET /artists/{artistId}/image`: 200 with stored content type, SHA-256 ETag and `Cache-Control: private, max-age=86400`; 304 on matching `If-None-Match`; 404 `not_found` with `details.reason: no_image` for missing artist/metadata/file/bad type (also with a matching conditional header for a missing file); 401 without auth; traversal-shaped ids answer 404; a manual artist refresh writes and serves the returned image; shared cover-art 600/min bucket answers 429 after it |
| `apps/worker/src/audio-integrity.test.ts` | 32 | ADR-0025: exact validation and repair argv with decoder `-threads`/`-t` before `-i` and encoder threads after `-c:a flac`, fixed demuxer map and refusal of unknown pairs, FLAC-only repair eligibility, clean-decode and repair-encode decisions, healthy file unchanged, damaged FLAC repaired and re-validated with new digest/size, failed or invalid repair cleaned up as `DamagedFileError`, non-FLAC never repaired, decoder stderr on exit 0 treated as corrupt, `IntegrityUnavailableError` propagated for spawn failures including `ENOENT`, validation/repair/recheck timeout and signal-kill/ENOSPC classification as infrastructure with no repair after a validation timeout or kill, external kill `timedOut: false`, hardened spawn (no shell, PATH-only env, private cwd, SIGKILL timer, capped stderr) and every committed audio fixture decoded cleanly by the system `ffmpeg` |
| `apps/worker/test/integration/import-integrity.test.ts` | 11 | ADR-0025 end to end: corrupt FLAC (byte-flip and truncated) repaired losslessly with all tags (year, genre, track_no), cover digest equal to a healthy import and duration preserved, and the repaired digest indexed; unrecoverable FLAC and corrupt MP3 fail with non-retryable `file_damaged` and no `tracks` row; healthy fixtures import unchanged; duplicate lookup uses the repaired digest; re-uploading pre-repair bytes repairs again and dedupes to the same trackId with one row and one file; missing `ffmpeg`, external SIGKILL and repair ENOSPC retry as `import_failed`, never `file_damaged`; over-limit duration, sample rate and channels fail before ffmpeg with specific non-retryable `import_failed` messages |
| `apps/worker/test/integration/import-analyze.test.ts` | 2 | a real `import.scan` ANALYZEs each bulk table once and a no-op rescan none; rescan removal of the only track clears its track and emptied-album `metadata_enrichments` and `metadata_enrichment_attempts` rows while leaving the artist rows |
| `apps/desktop/src/main/telemetry.test.ts` | 6 | Main-process telemetry queue: 10-event or 30 s batch POST with `deviceId` and `source: desktop`, deferred 429/5xx/network retries keeping the batch, clear on `SignedOut`, 200-event cap dropping the oldest |
| `apps/desktop/src/renderer/src/App.test.tsx` | 12 | shell media keys and shortcuts: DOM Media* keydown ignored when MediaSession exists; fallback drives transport without MediaSession even while a modal is open; `MediaTrackPrevious` fallback resets `audio.currentTime` to 0 past 3 s; modified/composing Space and q/u refused while plain Space and text-input guards hold; Escape closes an open overlay even from text/range inputs; Space drives transport from a range slider but never from a text input; arrows seek and Ctrl/Cmd+arrows step tracks while guarding native form controls; Alt+arrows adjust volume and M mute restores the previous level; `/` focuses and selects route search and `?` toggles the real help sheet; `?` does not open the help sheet over another modal; Q/U never fire from range, checkbox or text inputs; each arrow seeks once with Shift taking 30 s while Ctrl/Cmd steps tracks without compounding |
| `apps/desktop/src/renderer/src/components/PlayerBar.test.tsx` | 9 | MediaSession registers play/pause/stop/previoustrack/nexttrack/seekto and each invokes its transport once; `previoustrack` resets `<audio>` to 0 past 3 s keeping the track; repeat-off natural end stops without replay or error; repeat-one restarts the same element in place; an interrupted-play `AbortError` is ignored; the same track source reloads after a queue clear and Undo restore; a real play failure surfaces `playback_failed`; the dock seek draws the waveform and mutes the stream while scrubbing until release commits `currentTime`; a keyboard seek applies immediately without muting |
| `apps/desktop/src/renderer/src/lib/scratch.test.ts` | 3 | Turntable scratch mapping: drag offset → playback rate clamped to 0.5–1.75×, rotation angle normalised into [0, 360), and the screen-reader `Normal speed` / `N% faster` / `N% slower` labels |
| `apps/desktop/src/renderer/src/lib/waveform.test.ts` | 2 | Deterministic waveform bars per seed and count, within the 16–100 % envelope and differing across seeds |
| `apps/desktop/src/renderer/src/components/PatternPlaylistDialog.test.tsx` | 4 | name `maxLength` 200 with trimmed validation messages (`A playlist needs a name.`, `Playlist names are at most 200 characters.`), `aria-invalid` and disabled Create; Enter double-submit sends one request/key and disables controls; closing while busy drops response/toast/invalidation/save; retry reuses the key for the same payload and changes it when the name/rules change |
| `apps/desktop/src/renderer/src/lib/keyboard.test.ts` | 15 | `isTextInputTarget`, `shortcutForEvent`, `mediaShortcutForEvent` and `letterShortcutForEvent`: text-input classification excludes range sliders while buttons/links/rows/body stay shortcut targets; `Space` toggles for a button, link, row or body and never from a text input, textarea, select or contentEditable; Space is claimed from a range slider but left native on checkbox/radio/file/colour inputs; alt/meta/ctrl/shift, repeats and IME composition refused; media keys drive the transport even from a text field and map on their own; q/u obey the same guards and never fire from text/range/checkbox/select |
| `apps/desktop/src/renderer/src/lib/pattern-playlist.test.ts` | 15 | `buildPatternPlaylist`: all six patterns (artist, genre, decade, format, recently added, most played), suggested names, closed-rule validation via `validateRules`, missing or invalid choices, the 50-artist/genre cap and 200-character bounded fallbacks (`By artist: 1 artist`, `By genre: N genre(s)`) |
| `apps/desktop/src/renderer/src/components/EnrichmentPanel.test.tsx` | 18 | Entity fact lists omit null and empty facts (legacy payloads without ADR-0028 fields render without optional rows or helper prose); artist biography/aliases/genres/members and safe links render as anchors (non-http(s), credentialed and non-curated-host links dropped); album genres/links and track genres render; missing facts show a compact empty state with no fetch action; manual refresh posts to the three enrich paths with loading state; `not_found`, `service_unavailable` and fallback error lines; entity change resets facts/errors and stale prior-entity success/error responses are ignored; non-contract corrupt field shapes are ignored without crashing; Deezer popularity counters render when present and fallback rows stay readable |
| `apps/desktop/src/renderer/src/lib/enrichment-polling.test.ts` | 2 | Bounded detail polling: 5 s interval while enrichment is missing, stops on facts/gate off, stops at the 60 s window and starts a fresh window for another entity |
| `apps/desktop/src/renderer/src/components/Artwork.test.tsx` | 6 | `ArtistArtwork` loads the cached artist photo through the authenticated media proxy when present, and falls back to the monogram when absent, on image error, or without a media base URL; embedded covers resolve through their representative track instead of the enrichment route; a cached external album cover is used only when the album has no embedded cover |
| `apps/desktop/src/renderer/src/components/UploadRowItem.test.tsx` | 4 | Uploading shows bytes, a real `progressbar` and Cancel; a retryable failure shows the one-line error, Retry and Remove; a duplicate row opens its existing track; `file_damaged` renders **Damaged** with the one-line message and no Retry, with the icon wrapper asserted via `title="file_damaged"`, no CSS class selector (the last case from the enrichment slice, the first three added by the Afterglow redesign) |
| `apps/desktop/src/renderer/src/pages/PlaylistsPage.test.tsx` | 3 | `From pattern` opens the dialog, creates a smart playlist from artist and genre patterns and opens its route, and shows the error banner on failure |
| `apps/worker/test/integration/enrichment.test.ts` | 18 | ADR-0027/ADR-0028 background enrichment against real Postgres with a fake enricher (no network, with DNS/HTTPS mocked to throw if touched): `enrichment.fetch` stores per-entity facts from stored names and clears attempts, stores description/links/image metadata and writes image bytes content-addressed, skips cached entities, records `not_found` and completes, records `unavailable` and throws for retry, finishes quietly for a missing entity; the sweep skips cached entities and fresh attempts, selects stale attempts in deterministic id order at priority -1 with an hour singleton throttle, pages artist → album → track deterministically, returns zero when disabled and respects `maxEnqueued`; `import.upload` and `import.scan` handlers sweep new entities without outbound calls; boot and `library.gc` sweeps enqueue missing entities and no-op when disabled; two real pg-boss sweeps do not duplicate jobs; `library.gc` deletes orphan attempts, cache rows, prunes unreferenced artist images and album covers and stale `.part-` files; a failed lookup racing an entity deletion writes no orphan attempt row |
| `packages/config/src/config.test.ts` | 13 | Enrichment is on by default with the project contact and empty/blank `ENRICHMENT_CONTACT` falls back to it (ADR-0026); `ENABLE_ENRICHMENT=false` disables it; placeholder contacts are rejected while enabled; a real contact is trimmed; CR/LF, control and non-printable/non-ASCII contacts are rejected |

The desktop tests extended by the same slice (`TrackTable.test.tsx` 11, `store/player.test.ts` 23,
`ArtistPage.test.tsx` 12, `capabilities.test.ts` 5, `errors.test.ts` 40, `upload-summary.test.ts` 5;
counts current to the final Afterglow tree)
are folded into the Desktop unit row in §2.


## 4. Mandatory security test cases

Every row is required. This list is the executable form of [SECURITY](../SECURITY.md): a new
threat there needs a case here, and deleting a case breaks the build. Files live in
`apps/api/test/security/` and run in the `integration` project.

The fourth column names the executable case: `covered by <file>::<test name>` or
`not implemented` with the reason. The suite is driven by `apps/api/test/helpers.ts`
(`createHarness`, real Postgres) and `apps/api/test/security/support.ts` (forged tokens, log
capture, filesystem walk). Every one of the 28 IDs has a case, and §4.1 lists four
fixed defects and none open. 148 cases in 17 files, green on 2026-12-22 (`pnpm test:security`
and `npx vitest list apps/api/test/security`); the prior recorded run was 135 cases in 16 files
before the 2026-12-20 audit added `http-limits.test.ts`.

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
| SEC-11 | NUL byte, C1 controls, `CON.mp3`, absolute path, `..` segment | All rejected by `resolveLibraryPath()`; 2000-case property test | covered by `paths-property.test.ts`::«SEC-11 rejects every explicit hostile input…», «…accepts a safe relative path…», «…rejects a path whose parent resolves outside the root…», «…holds over 2000 generated cases» (mulberry32, fixed seed). |
| SEC-12 | `not-audio.flac` (zip with an audio extension) and `alac-in-m4a.m4a` | Both `415 unsupported_codec`; upload directory removed, no job enqueued | covered by `uploads-security.test.ts`::«SEC-12 rejects an extension outside the allow-list synchronously with 415», «…rejects a zip renamed to .flac at import», «…rejects an ALAC-in-MP4 file…». Type detection runs in the worker, so a lying *content* type is an async `ImportJob.error.code: unsupported_codec`, not a synchronous 415. |
| SEC-13 | Upload whose stream exceeds `sizeBytes` | `413 payload_too_large`, upload directory removed, no `tracks` row | covered by `uploads-security.test.ts`::«SEC-13 rejects an init whose sizeBytes exceeds maxUploadBytes with 413» (green), «SEC-13 answers a POST /imports without a multipart body with a 4xx, never 500» and «SEC-13 aborts a multipart import that streams past the limit with 413» |
| SEC-14 | Duplicate digest, at init and at completion | `201` with `alreadyExists: true` and `existingTrackId` at init; `409 duplicate_track` with `details.existingTrackId` at completion; one row either way | covered by `uploads-security.test.ts`::«SEC-14 short-circuits an init whose digest is already indexed», «SEC-14 answers 409 duplicate_track at completion when the init had no digest» |
| SEC-15 | Bytes do not match the declared `sha256` | `422 validation_failed` with `details.reason: checksum_mismatch`, no `tracks` row | covered by `uploads-security.test.ts`::«SEC-15 rejects bytes that disagree with the declared sha256 and leaves no trace» |
| SEC-16 | Mutated access-token payload | `401 unauthorized`; signature is checked before any claim | covered by `auth-tokens.test.ts`::«SEC-16 rejects a mutated payload with unauthorized», «SEC-16 checks the signature before any claim…» |
| SEC-17 | `alg: none`, and HS256 signed with a different secret | `401 unauthorized`; verification never falls back to an unpinned algorithm | covered by `auth-tokens.test.ts`::«SEC-17 rejects alg: none», «SEC-17 rejects HS256 signed with a different secret», «SEC-17 rejects HS512 with the correct secret» |
| SEC-18 | Valid signature, `aud` absent or wrong | `401 unauthorized` | covered by `auth-tokens.test.ts`::«SEC-18 rejects a correctly signed token with no aud claim», «…for another audience», «SEC-18 leaks no stack, path or token value in the error envelope» |
| SEC-19 | `Idempotency-Key` on `POST /uploads` and `/complete` | Replay with the same body returns the original response plus `Idempotent-Replay: true`; a different body returns `409 conflict` with `details.reason: idempotency_key_payload_mismatch`; never a `5xx` | covered by `idempotency.test.ts`::«SEC-19 replays the same response for the same key and body», «…answers 409 idempotency_key_payload_mismatch…», «…requires a well-formed key and never answers 5xx», «SEC-19 replays the completion without creating a second import job» |
| SEC-20 | Unsatisfiable `Range: bytes=999999999-` | `416` with `Content-Range: bytes */<size>` and **no JSON body** | covered by `fs-streaming.test.ts`::«SEC-20 answers 416 with Content-Range and no JSON body for an offset past EOF», «…for an inverted range and for a zero suffix», «…treats a suffix range of one byte as a normal 206…», «…answers a multi-range request with the whole file» |
| SEC-21 | `If-None-Match` with the current weak ETag, and `If-Range` on a resume | `304`, no body, `ETag` still present; a conditional `Range` whose `If-Range` validator cannot be strongly compared (every issued ETag is weak) answers `200` with the whole file, never a spliced `206` | covered by `fs-streaming.test.ts`::«SEC-21 answers 304 with an ETag and no body for the current validator», «SEC-21 does not answer 304 for a forged validator», «SEC-21 ignores Range when If-Range cannot be strongly compared (weak ETag)» |
| SEC-22 | `GET /tracks/{id}/stream` with no `Authorization` | `401 unauthorized`; no anonymous media route exists (invariant 1) | covered by `fs-streaming.test.ts`::«SEC-22 refuses anonymous stream, download and cover», «SEC-22 answers 404 for a traversal attempt through the id parameter»; the whole route table is swept by `protected-routes.test.ts`::«refuses every protected route without an Authorization header» |
| SEC-23 | `bomb-cover.flac`: a valid 7000 × 7000 Adam7-interlaced PNG in the FLAC PICTURE block (142 960 B of artwork, 147 MB of RGB) | Track imports, artwork dropped with a `cover_skipped` warning naming the 16-megapixel cap, no `cover_sha256`, nothing written under `derived/cover/`, worker RSS delta under 64 MiB | covered by `cover-bomb.test.ts`::«SEC-23 imports a track whose artwork is a 49 megapixel bomb, drops the artwork and keeps the RSS bounded», «SEC-23 still stores the cover of an ordinary 600 × 600 image», «SEC-23 fixture is a small file that declares an absurd bitmap»; the cap itself by `apps/worker/test/metadata-cover.test.ts`::«accepts exactly the cap and rejects one row more», «rejects a 6000 × 6000 scan that sharp would have decoded under its own default», «stores nothing for a cover one row over the cap», «still converts a cover that sits exactly on the cap». The control is `MAX_COVER_PIXELS = 16 000 000` in `apps/worker/src/metadata.ts`, enforced from the image header before any pixel is decoded plus `limitInputPixels` on the decode ([SECURITY](../SECURITY.md) §6.5). The 64 MiB bound is measured against 13.2/13.5/16.8 MB with the cap and 195.9/195.2 MB with both checks removed. sharp's own default (268 402 689 px) would have stopped a 400 MP bomb but not a 49 MP one |
| SEC-24 | Preflight from `https://evil.example` | No `Access-Control-Allow-Origin`; credentials never granted | covered by `cors.test.ts`::«SEC-24 grants nothing to an origin outside the allow-list», «…echoes an allowed origin and never grants credentials», «…sends no CORS headers at all when the allow-list is empty» |
| SEC-25 | Token supplied as `?token=` or a cookie | Ignored: the request is `401 unauthorized` as if no credential were sent, and the value never appears in logs | covered by `log-redaction.test.ts`::«SEC-25 ignores a token in the query string», «SEC-25 ignores a token in a cookie», «SEC-25 still accepts the same token as a bearer header», and «SEC-25/SEC-26 do not leak a query-string token into the log» |
| SEC-26 | Any auth failure, with full log capture | No `Authorization` value, password or refresh token in any log field (invariant 3) | covered by `log-redaction.test.ts`::«SEC-26 never writes a password, a token or an Authorization value to the log» (real pino output captured through the `loggerStream` seam in `buildApp`, asserted per-line over 9 auth failures) |
| SEC-27 | Login with a non-existent email | Body and code identical to a wrong password, and the unknown account performs the same Argon2id verification instead of returning early | covered by `login-lockout.test.ts`::«SEC-27 returns an identical body and code for an unknown account and a wrong password» (status, code, message and the whole envelope modulo `requestId`) and `login-timing.test.ts`::«SEC-27 verifies a real Argon2id hash for an unknown account instead of returning early» (wraps `@node-rs/argon2.verify`, real verification still runs: exactly one call, with the submitted password, against a `$argon2id$v=19$m=19456,t=2,p=1$` hash carrying the same cost parameters as the stored one), «SEC-27 records the same failure row on both paths», «SEC-27 spends real hashing time on an unknown account» (the unknown-account median stays above **half the wrong-password median measured in the same run**, both interleaved, so hardware and load move both numbers together; skipping the verification measures 3.5 ms against 19.6–37.7 ms for the hashing path, 0.09–0.18 of it). An earlier absolute 8 ms floor was replaced on 2026-12-10 after a CI runner's faster argon2id measured 7.27 ms on a verified login. The old "mean response time within 15 % over 20 samples" is not falsifiable here: Argon2id alone spans 14.6–18.7 ms over 20 samples on an idle process, so the mechanism is asserted and the clock assertion is relative, which neither load nor a faster host can fail |
| SEC-28 | Any cacheable response (`/tracks`, `/tracks/{id}`, `/tracks/{id}/stream`) | Carries `Vary: Authorization` (SECURITY §7.1); with `CORS_ORIGINS` set, `Origin` is kept alongside it and the preflight allows `range`/`if-range` and exposes `accept-ranges` (§7.2) | covered by `fs-streaming.test.ts`::«SEC-28 sends Vary: Authorization on media and JSON responses» and `cors.test.ts`::«SEC-24 allows the documented range headers and exposes Accept-Ranges (SECURITY §7.2)», «SEC-24 keeps Vary: Origin and adds Authorization when the allow-list is configured (SECURITY §7.1)» |

### 4.1 Reported defects, all fixed

Four cases failed when the suite landed. Each was a defect report with a named test, and the fix
turned the row green without touching the assertion. The table stays because it records *what* the
suite was written to catch; the cases named here are still green and still fail if the behaviour
comes back.

| # | Defect | Fixed in | Guarded by |
| --- | --- | --- | --- |
| F1 | A `POST /imports` whose `Content-Type` is not multipart answered `500 internal_error`. `request.file()` throws `FST_INVALID_MULTIPART_CONTENT_TYPE`; the error handler mapped 400/404/413 and nothing else. | `apps/api/src/app.ts` maps that code to `415` | SEC-13, `uploads-security.test.ts` |
| F2 | An oversized multipart upload was silently truncated at `maxUploadBytes` and accepted (`202`) instead of `413 payload_too_large`. | the part stream's `truncated` flag decides, and the route rejects with `payload_too_large` (`routes/uploads.ts`, `app.ts`) | SEC-13, `uploads-security.test.ts` |
| F3 | A credential supplied in the query string reached the log: Fastify's default request serializer writes `req.url` verbatim. | `packages/redact/src/index.ts` `redactUrl()`, wired as the request serializer (moved out of `apps/api/src/lib/` so the desktop drift guard imports a package, not an application) | SEC-25, `log-redaction.test.ts` |
| F4 | `resolveLibraryPath()` threw `TypeError` instead of `PathRejected` for a number, `null`, `undefined` or a plain object. | `packages/fs/src/paths.ts` checks `typeof relative !== 'string'` before hashing anything | SEC-11, `paths-property.test.ts` |

### 4.2 Rate limits (§5.3)

| Limit | Case | Covered by |
| --- | --- | --- |
| Authenticated JSON reads, 600/min per account | The 601st read is `429 rate_limited` with `Retry-After`; a second session of the same account is limited too; a restarted process starts empty | `rate-limits.test.ts`::«authenticated request window» (three cases), `integration/uploads-throughput.test.ts`::«ordinary reads keep their own window» |
| `POST /uploads`, 3600/h per account | The bucket holds 3600 consumptions and rejects the 3601st (asserted on `RateLimiter`, the object the route uses: 3601 HTTP requests are not a test) | `rate-limits.test.ts`::«does not starve a several-hundred-file import of session slots», «rate-limits the hourly bucket only at its real limit» |
| Open upload sessions, 64 at once | 120 files imported one after another never see a 429; the 65th concurrently open session answers `429` with `details.reason: too_many_open_sessions` and `Retry-After`; a slot freed by `DELETE /uploads/{id}` is reusable immediately | `rate-limits.test.ts`::«caps concurrently open sessions instead of the hourly rate» |
| Chunk `PUT`, 1200/h per session, and `GET /imports/{id}`, 600/h per job | 700 chunk `PUT`s and 560 import polls inside a minute produce no 429 — the shared read window no longer meters transfers | `integration/uploads-throughput.test.ts`::«transfer traffic does not drain the read window» (two cases) |
| `POST /tracks/delete`, 60/min per account | The 61st batch delete is `429 rate_limited` with `Retry-After`; the sixty allowed batches carry a real body and answer `200` with the unknown id in `missing` | `rate-limits.test.ts`::«tracks delete window» |
| `GET /search`, 120/min per account | The 121st search is `429 rate_limited` with `Retry-After` | `rate-limits.test.ts`::«search window» |
| `GET /library/organise/plan`, 30/min per account | The 31st plan is `429 rate_limited` with `Retry-After` | `rate-limits.test.ts`::«organise plan window» |
| `POST /library/organise/apply`, 6/min per account | The 7th apply is `429 rate_limited` with `Retry-After`; the six allowed calls carry a valid `confirm` body and answer `202` | `rate-limits.test.ts`::«organise apply window» |
| `/health`, 60/min per client IP | The 61st probe from one IP is limited; `/health` is the only unauthenticated health route | `rate-limits.test.ts`::«health probe window» |
| `POST /auth/login`, 5 failed per 15 min | SEC-06 | `login-lockout.test.ts` |
| `POST /auth/refresh`, 60/h per token family | 60 successful rotations of one family pass and the 61st is `429 rate_limited` with `Retry-After`; a second login is another family and stays 200 | `rate-limits.test.ts`::«rate-limits the 61st refresh of one token family and leaves another family alone» |
| Stream, download, cover, artist image, 600/min per account | `GET /artists/{artistId}/image` serves 200 for 600 calls and the 601st answers `429 rate_limited` with `Retry-After`; the route shares the cover-art bucket | `apps/api/test/integration/artist-image.test.ts`::«shares the cover-art 600/min per-account bucket and answers 429 after it» |
| `POST /artists/{artistId}/enrich`, `POST /albums/{albumId}/enrich`, `POST /tracks/{trackId}/enrich`, 10/min per account shared | Ten calls spread across the three routes succeed; the 11th enabled call on each route answers `429 rate_limited` with a positive integer `Retry-After` (1–60 s); with enrichment disabled every call (11 per route) answers 404 `not_found` with `details.reason: enrichment_disabled` without spending quota | `apps/api/test/integration/enrichment.test.ts`::«spends one bucket across artists, albums and tracks and limits the 11th request», «answers 404 on 11 calls to every enrich route without spending a rate limit»; `apps/api/test/security/enrichment-ssrf.test.ts`::«answers 404 not_found with reason enrichment_disabled on every enrich route» |
| `POST /soulseek/searches`, 30/min per account | The 31st search answers `429 rate_limited` with `Retry-After`; with the flag off every call answers 404 `details.reason: soulseek_disabled` without spending quota | `apps/api/test/security/rate-limits.test.ts`::«soulseek search window (SECURITY §5.3: 30/min per account)»; `apps/api/test/integration/soulseek.test.ts`::«omits the capability and answers 404 soulseek_disabled without spending quota» |
| `POST /soulseek/downloads`, 60/min per account | The 61st download request answers `429 rate_limited` with `Retry-After`; ten active records additionally answer 429 `details.reason: too_many_active_downloads` | `apps/api/test/security/rate-limits.test.ts`::«soulseek download window (SECURITY §5.3: 60/min per account)»; `apps/api/test/integration/soulseek.test.ts`::«rejects an unknown search result and caps active downloads» |

One limit is asserted by mechanism rather than by count: the `POST /playback/events` 60/min
per-device limit has the same shape as the account bucket already asserted in `rate-limits.test.ts`.
The chunk `PUT` and import-poll limits are now reachable over HTTP, because transfers no longer
consume the shared read window. `GET /health/ready` (60/min per account) requires a bearer token
and carries the same account-bucket shape as that read window; it is not a container healthcheck.
The surfaces, their limits and their bases are pinned to `docs/api/API.md` §11 and
`docs/SECURITY.md` §5.3 by `scripts/docs-truth-audit-limits.test.ts`.

## 5. Contract testing

Three gates run inside `pnpm verify`. They are the ones ADR-0014 relies on:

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

The client side: the desktop consumes generated TypeScript types from the same document.
`pnpm contract:types` writes `packages/contracts/src/generated/openapi.d.ts` (API, worker, desktop)
and `apps/desktop/src/main/api-paths.g.ts` (the desktop's route table), and `pnpm verify` runs the
command and then `git diff --exit-code` over both paths, so a
contract change that was not regenerated fails with the diff in the log (ADR-0014). The
desktop reaches the shapes through typechecking, and `api-paths.test.ts` (§2) proves the generated
route table equals the document.

3. **Document lint** (`pnpm contract:lint` → `redocly lint`, `@redocly/cli` as a root
   devDependency, rules in `redocly.yaml`): the `recommended` ruleset over
   `docs/api/openapi.yaml`. Error-level violations fail the lint; the one warning the
   current document produces is the deliberate `http://localhost:8080/api/v1` server
   entry and stays visible in the output. The gate's first run (2026-12-10) caught two
   real defects, both fixed in the document rather than configured away: the license
   object lacked the SPDX identifier ADR-0013 accepted (AGPL-3.0-only), and the
   `ImportIds` parameter example was a comma-joined string where its schema is an
   array. Per-rule severity overrides do take effect under `@redocly/cli`
   2.88.0 — verified 2026-12-10 on a scratch copy of `redocly.yaml`: setting
   `no-server-example.com: off` removes the warning above and `: error` makes
   the lint exit 1 — so none is configured, precisely because the warning is
   deliberate and stays visible in the output.

A fourth gate runs on pull requests, outside `pnpm verify`:

4. **Breaking-change detection** (`contract-breaking` CI job →
   `scripts/check-contract-breaking.sh` → `oasdiff breaking origin/<base>:docs/api/openapi.yaml docs/api/openapi.yaml --fail-on WARN`):
   any breaking change against the PR base fails the job. It is a CI job with a
   pinned, checksum-verified oasdiff 1.42.0 binary, not a `verify` step, because
   oasdiff is a Go binary and `pnpm verify` must run in a clean clone after
   `pnpm install` with no fetch beyond the lockfile. Exercised on 2026-12-10 with a
   deliberate breaking change on a scratch copy (a required response property
   removed from the `Track` schema): oasdiff reported 8 errors and exited 1, and
   against the unchanged document it reports no breaking changes and exits 0 — the
   M3 exit criterion in §11, met locally; the job itself had not yet run on a
   hosted runner at the time of writing. The job reports on every PR but is not
   yet in the required-checks list (CI_CD §6); requiring it is a branch-protection
   setting, not a workflow change.

The remaining planned gates stay planned, for stated reasons:

| Planned gate | What is missing to make it exist |
| --- | --- |
| `schemathesis` property-based conformance and `prism mock` | Schemathesis is implemented as the standalone nightly workflow (`.github/workflows/schemathesis.yml`, pinned `scripts/schemathesis-requirements.txt`: boots the shipped compose stack, logs in as the seeded admin, runs against `docs/api/openapi.yaml`), plus a deterministic local seeder (`scripts/seed-fixtures.ts`, `pnpm seed:fixtures`: imports the three committed fixtures through the real pipeline). **Local runs green on two seeds, 2026-12-12** (A23, re-earned after an independent re-run against a HEAD-built image exited 1 with ST302): fresh compose stack from a locally built image per run, 3 fixtures seeded through the real pipeline, then `schemathesis run docs/api/openapi.yaml` (pinned 4.35.3, `--max-time 600`, `--max-failures 20`, config `schemathesis.toml`) — **seed 101 exit 0, 86,728 cases generated and passed; seed 202 exit 0, 84,604 generated and passed**; 55/55 operations, all four phases green both times, with the same four warnings both times (authentication failed on the 2 auth operations, rate limited on 51 operations mostly returning 429, missing test data on 10 operations repeatedly returning 404, schema-validation mismatch on 15 operations). The earlier single-seed exit-0 claim (87,090 cases) is superseded by these two runs. Triage across the 2026-12-11 first run (exit 1, 20 unique failures), the independent ST302 reproduction and the seed-101 reruns: document fixes first (readiness schema incl. the down-state `detail`, missing 400/409, `method_not_allowed`, PlaylistCreate `not`, documented 422 on `GET /search`), server fixes where the document was right (405+`Allow` and automatic OPTIONS, multipart 415, Postgres 22021 → 422, RFC 3339 `startedAt` offsets, `maxParamLength` 200→2048 so over-long ids answer the documented 400 instead of an undocumented 414, header-size cap 64 KiB), and per-operation `schemathesis.toml` allowances only where the rejection is documented behaviour (stale cursors, unknown ids, DELETE /playlists on a missing playlist answering its documented 404 — ST302, `ensure_resource_availability` off for that operation only — and 429 masking the missing-header 400 under fuzz volume). No hosted run has been observed yet (owner-only O12, §11.1). `prism mock` remains not installed |

There are no MSW handlers in this repository: the desktop's API client is exercised in Vitest
through the IPC suites (§7.2), which drive the real preload module.

## 6. Performance and load

Thresholds come from [ARCHITECTURE §10](../ARCHITECTURE.md) and
[PRODUCT_SPEC §10.1](../product/PRODUCT_SPEC.md); sizing context from
[DEPLOYMENT §7](../ops/DEPLOYMENT.md). It is **measured, not automated**: `scripts/load-test.ts`
(`pnpm bench:load`) seeds a catalogue, runs the five default phases plus the opt-in
browse-under-import phase described in
[`LOAD_TEST.md`](LOAD_TEST.md) against a stack whose api, worker and postgres are each capped at
1 CPU / 1 GB, and prints per-endpoint p50/p95/p99. The two measurements that need files rather than
rows use `scripts/seed-real-library.ts` (`pnpm seed:real`, 2 000 hard-linked 180 s MP3s with real
`file_path`s) and `scripts/bench-organise.ts` (`pnpm bench:organise`); the method, the numbers and
what they do *not* cover live in [`LOAD_TEST.md`](LOAD_TEST.md) and §6.1. This section states which
documented target each script answers.

| Target | Source | How | Measured |
| --- | --- | --- | --- |
| Library browse p95 < 150 ms at 2k tracks | ARCHITECTURE §10 | `pnpm bench:load --run`, burst phase at the contract's rate ceiling | 27.9 ms p95 (2026-12-07) |
| Stream TTFB < 300 ms on LAN | ARCHITECTURE §10 | `pnpm bench:load --run`, device A, 150 Range requests | 3.2 ms p95 on loopback — a floor, not a LAN number |
| Import > 40 tracks/min on a Pi 5 | ARCHITECTURE §10 | `scripts/bench-import.ts` on the reference Pi 5 | not measured on that hardware |
| Desktop cold start < 2 s | ARCHITECTURE §10 | `pnpm smoke:desktop -- --cold-start=5`: spawn→`domcontentloaded` plus the first harness IPC (the harness's first successful `window.berry.session.get()`, polled every 5 ms) of the unpacked binary, fresh profile per run, window hidden (§7.4) | **475 ms median** (2026-12-10, §7.4) — this host only, that proxy endpoint, not first paint and not the app's real first IPC |
| 50 rps for 60 s | PRODUCT_SPEC §10.1 | **Unreachable by contract**: API §11 caps the single account at 600 authenticated reads/min, so 10 rps is the ceiling and 50 rps is 3 000 requests per window of 429 | 31 % refusals at a deliberate 15 rps probe |
| `GET /search` p95 < 200 ms @ 2k | ROADMAP M3 exit 1 | `pnpm bench:load --run`, search phase at the contract's 120/min | **63.7 ms p95** over 229 requests, worst kind 68.6 ms, 0 empty/0 misses (2026-12-10, run7) — met, `LOAD_TEST.md` §7.5 (run5 measured 990.9 ms before the fix) |
| Browse p95 < 250 ms while 200 files importing | ROADMAP M3 exit 1 (second half) | `pnpm bench:load --run --browse-under-import-only` (200 paced uploads, browse at 250 ms pace) on the capped stack; the phase is opt-in, runs sequentially after the burst/search/radio phases rather than concurrently with the 8 rps burst, with its single browse client alone at 250 ms pace | **23.5 ms p95** over 798 requests, 200/200 imported in 199.7 s, 0 × 429 (2026-12-10, `LOAD_TEST.md` §7.7) |
| Radio p95 < 300 ms, 20 explained items | ROADMAP M4 exit 2 | `pnpm bench:load --run`, recommend phase | 37.8 ms p95, 100/100 full lists (2026-12-10) |
| Recommendations: ≥ 30 % of the top 20 played in the following week | ROADMAP M4 exit 4 | `pnpm bench:recommendations` (`scripts/bench-recommendations.ts`, `--week=8` default), synthetic held-out week, recency-weighted top 20 as of week N | **70.0 % completed-only (14/20; any-play also 14/20) at week 8 on synthetic history** — met at fixture scale, not measured on real listening (2026-12-10, §6.2) |
| Organise 2k: plan + apply, browse and play responsive | ROADMAP M3 exit 5 | `pnpm seed:real` then `pnpm bench:organise` against the load stack | plan 341 ms for 20 000 moves, apply 42.8 s, browse p95 247 ms, stream p95 254 ms (2026-12-10, §6.1) |
| Audio features for ≥ 95 % of 2k within 24 h | ROADMAP M4 exit 1 | `pnpm seed:real`, then the `features.analyze` sweep; rate from `track_features` | **met at fixture scale 2026-12-10**: loudest-20 s window (default `ANALYSIS_WINDOW_SECONDS=20`) measured 16.27 tracks/min through the capped pipeline over 40 real 180 s files (143.8 s first→last, §6.1) — ≈23 400 in 24 h against 19 000 needed; the pre-window whole-decode rate was 2.1 tracks/min (28.9 s/track) |

The wall on a 1 CPU / 1 GB container is not CPU or memory (api peaked at 16.4 % of one core and
7.0 % of the cap): it is the account-wide read window, which every device of the single user
shares. `scripts/bench-browse.ts` and `scripts/bench-import.ts` stay as narrower tools; an earlier
local browse smoke (2026-12-05) recorded p95 9.3 ms on `/tracks` and 20.8 ms on `/albums`, and the
load test supersedes it.

The load test is not part of `pnpm verify` and is not a gate: it needs a running capped stack and a
seeded catalogue. `LOADTEST_FAIL_ON_MISS=1` makes it exit non-zero on a missed target; the weekly
`perf` workflow (`.github/workflows/perf.yml`, Mondays 03:00 UTC) runs it that way.
The gate's bite was proven locally 2026-12-11 with a deliberate miss (a 400 ms delay
proxy in front of the stack: browse p95 445.9 ms against the 150 ms target, exit 1;
[`LOAD_TEST.md`](LOAD_TEST.md) §9).

### 6.1 Organise and analysis at 20 000 real files (2026-12-10)

Both measurements need a library whose files exist; the load catalogue's rows point at paths that
do not (`LOAD_TEST.md` §6). The fixture: one 180 s 128 kbps MP3 generated by the runtime image's
ffmpeg, hard-linked 20 000 times under `seed/flat/`, and 20 000 rows inserted with distinct
`sha256` and a real `file_path` — `pnpm seed:real` does it in 14 s, one inode of disk. Stack:
`deploy/loadtest` overlay, api/worker/postgres each 1 CPU / 1 GB, host ext4. Commands:
`pnpm seed:real`, `pnpm bench:organise`, and the sweep is triggered by restarting the worker.

**Organise (M3 exit 5).**

| Step | Result |
| --- | --- |
| `GET /library/organise/plan` | 20 000 tracks, **20 000 moves**, 0 unchanged, 0 collisions, 0 blocked — 341 ms |
| `POST /library/organise/apply` | `202` in 12 ms; the worker finished in **42.8 s** (2.1 ms/track) |
| Plan after apply | 0 moves, 20 000 unchanged — 246 ms |
| Browse during the apply (`GET /tracks?limit=50`) | 172 requests, 0 errors, p50 26 ms, **p95 247 ms**, max 292 ms |
| 64 KB Range during the apply (`GET /tracks/{id}/stream`) | 21 requests, 0 errors, p50 4.1 ms, **p95 254 ms**, max 263 ms |
| Files | 20 000 under `Real Bench Artist/…`, none left in `seed/` |

Verdict: the throughput and responsiveness halves are met. Two halves are **not** proven here:
the host's ext4 is case-sensitive, so "on a case-insensitive volume" rests on
`packages/fs/src/organise.test.ts`; and the fixture's titles are unique, so 0 collisions is by
construction — the collision path is covered by that unit suite and the 300-track integration test
(§2).

**Audio features (M4 exit 1).**

| Measurement | Result |
| --- | --- |
| `essentiaFeatures` on one 180 s track, host, uncapped (benchmark) | decode 0.3 s + essentia **10–12 s** |
| Through the pipeline, 1 CPU cap | **28.9 s/track** — 21 rows in 607 s, worker at 102 % of its core |
| Rate | **2.1 tracks/min ≈ 124/h** |
| 20 000 tracks | ≈**161 h**; in 24 h ≈2 900 = **14.5 %**, against the 95 % the criterion asks |
| Sweep enqueue | ~5 jobs/s; 2 797 of the first sweep's 10 000 cap in 9 min, so enqueue alone takes ~33 min |

The criterion was **missed**, not unmeasured, at that measurement, and by ~6.6×. `essentia.js`
at 44.1 kHz over a whole file does not cost the 1–3 s/track
[ADR-0012](../adr/0012-recommendations-approach.md) budgets; the cap matters less than the
algorithm, because `features.analyze` runs `batchSize: 1` — a 4 vCPU VPS buys nothing. At
that point two engineering candidates were named — an analysis window or a lower analysis
sample rate (22 050 Hz) — both changing what the row means and both needing ADR-0012 amended
first. ADR-0012 has since been amended (2026-12-10): the shipped window is the **loudest**
20 s by default (not the first 60 s), and 22 050 Hz was rejected; see below. A longer fixture
would be slower still, so these numbers are optimistic for a real library.

**After the amendment (2026-12-10): loudest-window analysis, measured bench and capped sweep.**
ADR-0012 is amended (measured budget qualified per window at the unchanged 44.1 kHz rate,
window definition, comparability) and the window is implemented behind
`ANALYSIS_WINDOW_SECONDS` (default 20, range 10–300; 300 = whole-decode).
`pnpm bench:analysis` (`scripts/bench-analysis.ts`) runs the functions `analyzeTrack` composes —
decode → `selectAnalysisWindow` → `essentiaFeatures` → `buildEmbedding` — over 6 hard-linked
copies of the same generated 180 s 220 Hz sine MP3. One sine, six runs per window;
content-dependent cost is not measured here — essentia's `RhythmExtractor2013`/`KeyExtractor`
work is content-dependent, so the rates below are that sine's, not established for music.
A pure tone is not music, so the feature values are meaningless. Steady-state excludes track 1,
which carries the WASM load. The capped runs are the same bench inside
`docker run --cpus=1 --memory=1g` on the `berrydisco:0.1.0` image (ffmpeg 5.1.9, node v22.24.0);
decode of the whole 180 s contributed ≈0.58 s/track of every capped figure.

| Window | Host, one core pinned (`taskset -c 0`) | Under the 1 CPU / 1 GB cap |
| --- | --- | --- |
| 300 s (pre-amendment behaviour) | 10.28 s/track steady-state (63.2 s for 6) | 24.99 s/track steady-state (150.6 s for 6) = **2.40 tracks/min** |
| 60 s | 4.14 s/track steady-state (25.6 s for 6) | 9.14 s/track steady-state (55.3 s for 6) = **6.56 tracks/min** |
| 30 s | 2.55 s/track steady-state (15.9 s for 6) | 5.00 s/track steady-state (30.6 s for 6) = **12.00 tracks/min** |
| 20 s (new default) | 2.02 s/track steady-state (12.6 s for 6) | 3.69 s/track steady-state (22.6 s for 6) = **16.26 tracks/min** |

Commands: `BENCH_ANALYSIS_DIR=<dir> BENCH_ANALYSIS_AFFINITY=taskset-c0 taskset -c 0 pnpm exec tsx scripts/bench-analysis.ts --window <300|60|30|20> --count 6`
for the host column, and the same script via
`docker run --rm --cpus=1 --memory=1g --entrypoint sh -v "$PWD:/work" -v <benchdir>:/bench -w /work berrydisco:0.1.0 -c 'BENCH_ANALYSIS_DIR=/bench BENCH_ANALYSIS_AFFINITY=docker-cpus1 ./node_modules/.bin/tsx scripts/bench-analysis.ts --window <N> --count 6'`
for the capped column. The `affinity=` header field is operator-declared
(`BENCH_ANALYSIS_AFFINITY`): Node cannot read scheduler affinity back, so the script prints the
declared label — or `unknown (declare with BENCH_ANALYSIS_AFFINITY)` when none was declared —
never a measured schedule; the result line repeats that label instead of claiming "host-uncapped".

**Criterion 1 re-run on the capped stack (2026-12-10): met at fixture scale; the original
budget remains unmet and is superseded.** The criterion needs 13.19 tracks/min under the cap
(19 000 tracks in 24 h). Window 20 is the longest measured window above that rate under the
cap (window 30: 12.00, window 60: 6.56 tracks/min capped). The sweep was then re-run through
the real pipeline on the capped stack (§8 steps 1–3 with a freshly built image, api/worker/
postgres each verified `NanoCpus=1000000000` / 1 GB; `SEED_COUNT=40` with
`SEED_DATABASE_URL`/`SEED_DOCKER_VOLUME` set, `pnpm exec tsx scripts/seed-real-library.ts`, the
`deploy/loadtest` overlay, sweep triggered by restarting the worker as above): 40/40 rows
`done` (`source = 'essentia'`, `analyzer_version` ending `+window20s`), first→last
`analyzed_at` span 143.8 s over 39 intervals = **16.27 tracks/min steady-state (3.69 s/track)**,
restart→40th row ≤166 s by 15 s polling (boot and enqueue included). At 16.27 tracks/min a
24 h run covers ≈23 400 tracks, above the 19 000 the criterion asks — the same sampling shape
as the original 21-row measurement (21 rows in 607 s), now from the other side. The full
20 000-track capped sweep was not run (≈20 h at this rate), and the rate is one sine fixture's,
so the claim is exactly as wide as that evidence: **met on this fixture, content-dependence
unstated by any measurement in this repository.** At that measurement no feature-quality
evaluation existed for any window length, so the 20 s default rested on the criterion's
rate, not on summarisation quality (ADR-0012 amendment); the quality probe below
(2026-12-11) is the first such measurement. The original 1–3 s/track budget was never met for whole-file
analysis (10.28 s/track host, 24.99 s/track capped whole-decode above) and is not met by the
20 s default under the cap either (3.69 s/track); ADR-0012 replaces it with these measured
per-window costs. The sample rate is not the variable that decides this: every figure above
is at the same 44.1 kHz decode and only the analysed length changes. The 22 050 Hz candidate
was rejected in the amendment (RhythmExtractor2013's wrapper passes no sample rate, so its
BPM is computed on 22 050 samples as if they were 44.1 kHz; re-measured 2026-12-10 the probe
read 74.9 BPM in 6.50 s against 112.0 BPM in 11.76 s at 44.1 kHz). Re-runnable probe
(resamples in the decoder's ffmpeg invocation; the per-track `bpm=` line carries the evidence):
`pnpm exec tsx scripts/bench-analysis.ts --window 300 --count 1 --sample-rate 22050` against
the same command with `--sample-rate 44100`. A terminally failed re-analysis now clears the
previous window's features/embedding and writes `source = 'none'`,
`analyzer_version = 'none'` (asserted in `apps/worker/src/features/features.test.ts` and
`apps/worker/test/integration/features.test.ts`), so a `failed` row never keeps stale
window features.

**Feature quality on real music (2026-12-11): window-20 vs whole-file BPM on a stated
12-track sample.** The bench pins the mp3 demuxer (`container`/`codec: 'mp3'` in
`scripts/bench-analysis.ts`), so the sample is MP3 files only. Selection, reproducible on
this host: `/mnt/datos/Musica` holds 30 MP3s across 14 artists; the sample is the first
MP3 (sorted path) of each of 12 evenly spaced artists. T3 is a 6-hour ambient rain
recording, a non-music control (both runs decode-capped at 300 s). Per track:
`pnpm exec tsx scripts/bench-analysis.ts --source <mp3> --count 1 --window 20` and the
same with `--window 300` (host, uncapped; `BENCH_ANALYSIS_DIR` on the source filesystem,
because the bench hard-links the source).

| Track | Decoded | BPM window 20 | BPM whole (window 300) | \|Δ\| |
| --- | ---: | ---: | ---: | ---: |
| T1 | 60.0 s | 113.0 | 112.6 | 0.4 |
| T2 | 121.0 s | 156.4 | 156.4 | 0.0 |
| T3 (ambient rain) | 300.0 s (cap) | 112.8 | 129.2 | 16.4 |
| T4 | 168.8 s | 135.8 | 136.0 | 0.2 |
| T5 | 184.8 s | 104.6 | 103.9 | 0.7 |
| T6 | 163.4 s | 152.7 | 153.4 | 0.7 |
| T7 | 258.2 s | 119.5 | 119.3 | 0.2 |
| T8 | 268.1 s | 97.7 | 96.1 | 1.6 |
| T9 | 229.4 s | 98.1 | 98.1 | 0.0 |
| T10 | 156.2 s | 139.3 | 136.5 | 2.8 |
| T11 | 258.0 s | 125.2 | 125.2 | 0.0 |
| T12 | 150.5 s | 147.2 | 147.0 | 0.2 |

On the 11 music tracks the median |ΔBPM| is 0.2, 8 of 11 agree within 1.0 BPM, and the
largest music disagreement is 2.8 BPM (T10); the 54.9 BPM disagreement in the earlier
3-track probe was not reproduced in this sample. That is a stated-sample result, not
library-wide quality equivalence, and no stronger claim is made. Content-dependent cost
on music, host-uncapped: window-20 wall time was 1.75–2.34 s/track regardless of decoded
length (60–300 s), while whole-file took 4.14–18.95 s/track, scaling with duration and
content (the 180 s sine fixture's 10.28 s host figure sits inside that range). These are
not capped-stack rates at scale; the capped music rate remains the sine fixture's until
the full sweep exists (§11.1).

### 6.2 Recommendation quality against held-out play history (2026-12-10)

`scripts/bench-recommendations.ts` (`pnpm bench:recommendations`) is the offline harness ROADMAP
M4 exit criterion 4 names. It builds a seeded synthetic catalogue (240 tracks, 40 albums,
20 artists) and one deterministic 63-day play history from a mulberry32 stream (`--seed`,
default 20261210), inserts the training days, then reads `play_events` back by calling the
shipped `mostPlayedTrackIds` in `apps/api/src/repositories/recommendations.ts` directly
(`sum(exp(-(as_of - started_at) / 30 days))` over `PLAY_DECAY_SECONDS` imported from the same
module, ordered by score DESC, latest play DESC, track id ASC) as of the week-N boundary
over plays strictly before it — the following week is hidden from the ranking by time, and a
guard throws if any play at/after the boundary exists before scoring. `--week=<1..8>` chooses
N (default 8: day-56 boundary, week 9 held out). The held-out week is inserted afterwards; the
primary printed share is completed-only hits/20 (ADR-0012: a skip, `ms_played / duration <
0.25`, is a negative signal, not a play), with the any-play share (skips counted) alongside.
Determinism, the timestamp split (including a chosen week), strict flag parsing and an
end-to-end Postgres run are asserted by `apps/api/test/integration/recommendation-bench.test.ts`,
which also asserts the exact recorded result on the frozen default seed (14/20 completed) and
`completedShareOfTop20 >= TARGET_SHARE` (30%), so a regression in the shipped ranking below
target fails `pnpm verify`. Generator parameters (heavy-tailed
track appeal, Zipf-ranked artist affinity, three rotating focus artists per week at 3x weight,
8-16 plays/day, 85% completed) were fixed before the first measurement and were not tuned after
it.

**Result (2026-12-10, default seed 20261210, week 8).** Training: 687 plays, 171 distinct tracks.
Held-out week 9: 90 plays, 57 distinct tracks (51 completed-only distinct). Of the top 20 by
recency-weighted score, **14 completed plays in the held-out week: 70.0 % completed-only**
(any-play incl. skips also 14/20 = 70.0 %), against a 21.3 % completed random baseline
(51/240; any-play distinct baseline 57/240 = 23.8 %) and the 30 % target. Across seeds 1, 7, 42,
123 and 20261211 the completed-only share was 45.0-65.0 % (any-play 60.0-70.0 %). The window is
choosable: at the same seed `--week=1` measured 50.0 % completed-only (55.0 % any-play) and
`--week=7` 65.0 % (65.0 % any-play), so the recorded 70.0 % belongs to the week-8 boundary, not
to every week. Two runs on the same day produce byte-identical JSON. Reproduce with:

```bash
TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_lane_gates pnpm bench:recommendations
```

The criterion is **met at fixture scale on synthetic history**: the generated listener revisits
heavy-tailed favourites and rotates weekly focus artists, which is exactly the signal the decayed
score rewards, so 70.0 % describes the shipped ranking on generated listening, not on the owner's.
No real `play_events` history exists on this host to split; running the same boundary evaluation
against a copy of real history remains the recorded follow-up in §11.1 and is not claimed here.

## 7. Desktop testing

### 7.1 Components and stores

**Twenty-one renderer test files (170 cases) run in the node environment** (no DOM):
`components/RuleEditor.test.ts` (4 cases on `serializeRules`: numeric coercion, list splitting,
`all`/`any`), `hooks/useUploadSkips.test.ts` (2), `lib/capabilities.test.ts` (5: the
`search`/`stats.detail`/`library.organise` gates plus enrichment requiring both
`enrichment.musicbrainz` and `features.externalEnrichment`), `lib/dev-credentials.test.ts` (3),
`lib/enrichment-polling.test.ts` (2: the 5 s bounded 60 s polling window, stop/reset on
enrichment/entity/gate), `lib/errors.test.ts` (40: every server error code's one UI line
including `file_damaged` and `queue_incomplete`, the default line for a missing or unknown code and the failure-shape
handling in `failureCode`/`failureMessage`), `lib/organise.test.ts` (3: the plan projection),
`lib/pattern-playlist.test.ts` (15: the six smart-playlist patterns, suggested names, closed-rule
validation and 200-character bounded fallbacks), `lib/playback.test.ts` (7: full album, artist and
search-track cursor pagination with disc/track ordering, rejection of a cursor loop/removal of the
old 100-page cap, and shuffle-start playback beginning at the first slot of the full permutation for
library and album), `lib/query-invalidation.test.ts` (2: Home, For You,
recommendation and stats caches invalidated after a library change, and playlist detail/items with
Home smart-playlist caches invalidated together), `lib/recommendations.test.ts` (5: reason labels
and the capability gates), `lib/resume.test.ts` (5: the cross-device candidate pick and the
mid-track window), `lib/roving.test.ts` (4: arrow-key row movement and clamps, Home/End and 14-row
PageUp/PageDown viewport jumps, null for unhandled keys or an empty list, and the Shift/Ctrl/Cmd+Space
selection chord), `lib/selection.test.ts` (4: the row-selection set behind `Ctrl/Cmd+A`,
`Ctrl/Cmd+click` and the pruning after a delete), `lib/tag-write.test.ts` (3: bounded pending/running
tag-write polling stopping on terminal states, capability/retry window reset, and stable write-back
failure copy), `lib/upload-copy.test.ts` (7), `lib/upload-expiry.test.ts` (9: the five-second
retirement and expiry boundaries), `lib/upload-summary.test.ts` (5), `lib/uploads-cache.test.ts`
(18: the delta reducer), `lib/year-in-review.test.ts` (4: the year totals as rows, and the months
with plays titled by month name with the zero buckets dropped) and `store/player.test.ts` (23:
shuffle permutation and remapping, repeat off/all/one, shuffle-start from the full permutation,
queue mutation order, the pending resume seek, recommendation reasons in the queue, previous
restarting the track or resetting the registered audio element past 3 s, shuffle-order reordering
with raw linear semantics when shuffle is off, removal following the displayed next row/stopping at
the shuffle end, and snapshot/restore round-trip).

**Thirty-five renderer test files (195 cases) render in jsdom** through a
`// @vitest-environment jsdom` docblock (the global environment stays `node`): `App.test.tsx` (12:
the four DOM-media-key fallback cases plus shell shortcuts — Escape closes an open overlay from
text/range inputs, Space drives transport from a range but never a text field, arrows seek and
Ctrl/Cmd+arrows step tracks while guarding native controls, Alt+arrows adjust volume and M mute
restores the previous level, `/` focuses and selects route search, `?` toggles the real help sheet
and refuses to open over another modal, Q/U never fire from range/checkbox/text inputs, and each
arrow seeks once with Shift taking 30 s while Ctrl/Cmd steps tracks without compounding); `components/AddToPlaylistDialog.test.tsx` (3: manual
playlists only, POST of selected track ids with an idempotency key, empty state and server error);
`components/Artwork.test.tsx` (6: artist image through the media proxy, monogram fallback on
absence/error/no base URL, embedded cover through its representative track, and cached external
album cover only when no embedded cover exists); `components/CommandPalette.test.tsx` (5:
navigation/action filtering and running the selected command, Escape close and upload action,
combobox/listbox selection state with a live result count, unmatched-query echo, focus trap and
trigger restore); `components/DeleteTracksDialog.test.tsx` (7: the single-track and batch naming, the
default file deletion with its typed `DELETE` gate, unchecking it, cancel calling nothing, and
onDeleted only after a successful delete); `components/EnrichmentPanel.test.tsx` (18:
artist/album/track facts with null facts omitted and no links, the three enrich routes, loading
label swap, error lines, Deezer popularity counters, reset on entity change and stale
prior-entity success/error ignored); `components/Field.test.tsx` (2: error associated through
`aria-describedby`/`aria-invalid` without entering the label, valid field clean);
`components/NowPlaying.test.tsx` (17: persistent toast inside the dialog away from transport, real
queue/waveform keyboard seek/collapse, shuffle up-next order and Next following the second row,
remove/reorder/clear queue, reordering the displayed shuffle order with correct disabled states,
removing the current row under shuffle continuing with the displayed next track, Undo toasts for
removing the playing row and for Clear queue restoring the previous state, playback error Retry
above the overlay, empty recommendation status, radio failure Retry, a focus-trapped modal with
inert background closing on Escape from the volume range and restoring the dock trigger, the
record's drag scratch bending and restoring `playbackRate`/`preservesPitch`, keyboard arrow pitch
bending with keyup reset, unmount mid-scratch restoring the transport, and the queue thumbnail
play button toggling the current entry and playing/double-clicking another); `components/PatternPlaylistDialog.test.tsx` (4: name
maxLength 200 and trimmed validation messages, Enter double-submit with one request/key and locked
controls, closing while busy drops the response, retry key reuse/payload change);
`components/PlayerBar.test.tsx` (9: MediaSession handlers each invoke their transport once,
`previoustrack` resets the audio element past 3 s, repeat-off natural end stops without replay or
error, repeat-one restarts the same element in place, an interrupted-play `AbortError` is ignored,
the same track source reloads after a queue clear and Undo restore, a real play failure surfaces
`playback_failed`, the dock seek draws the waveform and mutes while scrubbing until release
commits `currentTime`, and a keyboard seek applies immediately without muting); `components/ResumePrompt.test.tsx` (2);
`components/ShortcutsHelp.test.tsx` (1: accessible shortcuts dialog listing the real keys, focus
trap and Escape close); `components/Sidebar.test.tsx` (6: mobile off-canvas inert and hidden while
closed with menu controls, no fake server online card, focus move/trap/restore, backdrop close,
route-link and desktop-viewport close, `aria-current` active link);
`components/TrackDetailPanel.test.tsx` (8: track detail polling stop and gating, panel stays open
while pending and closes with Track saved once written, failed file write with Retry, unsupported
container explanation, a timed-out file write with an honest message that stops polling and resumes
on Retry, modal Escape from a text field, and a clickable panel backdrop while the dock background
is inert); `components/TrackTable.test.tsx` (11:
the selection bar appearing only after a ctrl-click with agreeing count copy, clearing it and
`Remove…` into the delete dialog naming the selected count, thumbnail play without selecting or
opening details, Pause/Play toggle and double-click play, ctrl-clicking the thumbnail not toggling
selection, plus Ctrl/Cmd+A select all and Delete opening the dialog, clearing bulk selection only
after successful delete, one row tab stop exposing only the active row's buttons with
arrows/Home/End/PageUp/PageDown keeping the active row tabbable, Enter playing and modifiers
queueing, and Shift/Ctrl/Cmd+Space toggling selection); `components/UploadDrawer.test.tsx` (4:
named modal dialog, Clear finished disabled until settled/failed rows exist, focus/Escape/topbar
trigger restore, and a clickable backdrop scrim while the background is inert);
`components/UploadRowItem.test.tsx` (4: uploading bytes with a real progressbar and cancel,
retryable failure with one-line error/retry/remove, duplicate Open, and `file_damaged` rendered
Damaged with one line and no Retry, asserted by visible text and the icon wrapper's `title` rather
than a CSS selector); `hooks/useRadio.test.tsx` (5); `hooks/useRouteFocus.test.tsx` (4: initial
focus preserved while the document title is set, navigation scroll resets and focuses/announces
the new h1, detail loading focuses main then moves to the h1, and an async deep-link heading updates
the title without stealing focus or announcing); `lib/keyboard.test.ts` (15:
text-input classification excluding range sliders, `Space` toggling for buttons/links/rows/body
and never text fields, Space claimed from range sliders while checkbox/radio/file/colour inputs
stay native, alt/meta/ctrl/shift, repeat and IME guards, media keys working from a text field and
mapping on their own, and q/u obeying the same guards); `lib/overlay-focus.test.tsx` (3: focus
inside, inert background, Tab trap, Escape close and focus restore; nested layers close only the
top layer; IME Escape ignored); `pages/AlbumPage.test.tsx` (4: polling stop and enrichment-off
gating, Play/Add to queue draining every album track page, and using the embedded track cover for
the album hero instead of the enrichment route); `pages/ArtistPage.test.tsx` (12: the radio cases,
enrichment gating and bounded polling, plus Play artist/Add to queue draining every cursor page
and Load more reaching albums past the first page); `pages/ForYouPage.test.tsx` (3: library
fallback without recommendations, seed tracks/discovery cards/forgotten favourites with reasons,
seed radio and Surprise me fetching a real track); `pages/GateScreen.session.test.tsx` (1:
successful login replaces the gate even with a concurrent unsigned session get);
`pages/GateScreen.test.tsx` (4: connect then sign in with accessible labels, connect error with
Test again, first-click connect while blur reachability is pending, login error outside the label
with password described/invalid); `pages/HomePage.test.tsx` (2: real sections and playback from
the hero, alphabetical artist fallback labelled library artists); `pages/NeedsReviewPage.test.tsx`
(8: table contract and only changed fields saved then advance, Skip without saving, required-field
validation sending nothing, empty feed, waiting for the file write to settle before advancing,
failed edit stays open with Retry without advancing, a timed-out write with Retry that stops
polling and re-checks the track, unsupported container stays on the card with an index-only notice); `pages/OrganisePage.test.tsx` (3: dry-run diff and typed dialog confirmation,
zero-move Library organised, collision and blocked facts); `pages/PlaylistsPage.test.tsx` (3:
`From pattern` creates a smart playlist and shows an error banner on failure);
`pages/PlaylistPage.test.tsx` (3: playlist table single tab stop, arrow/Home/End navigation, Enter
play and Shift/Ctrl queue with truncation titles; thumbnail play button queueing the playlist and
toggling Pause/Play without restarting, and double-click playing instead of leaving the row paused); `pages/SearchPage.test.tsx` (3: capability
redirect, accessible Search textbox and grouped results, query echoed in the no-results empty
state); `pages/SettingsPage.test.tsx` (3: real server/account/appearance/cache facts and controls,
sign-out confirmation, keyboard-help entry); `pages/StatsPage.test.tsx` (4: stat cards, monthly
chart and exact e2e headings, no-plays empty state, error banner with Retry, `stats.detail`
redirect); `pages/TracksPage.test.tsx` (5: server-search filter and Play all drain every matching
page without scanning loaded pages, scanning every search page before applying genre/codec facets,
Play all and No matches, activated filtered row queues the complete set, no matches only after
search completes with no next page, filter disabled without the search capability);
`preload/links.test.ts` (3, jsdom, outside the renderer: external-link gesture forwarding and
same-origin app links left to the router).

`@testing-library/react` and jsdom are root devDependencies, so neither reaches the production
bundle or the packaged app; there is no MSW, and no Zustand store test beyond
`store/player.test.ts`. The delete dialog and the selection bar are covered here and end to end by
`pnpm test:e2e:desktop` (`specs/delete.spec.ts`); `apps/desktop/**` carries a per-glob coverage
floor in `vitest.config.ts` (§2), so a regression of about 441 desktop lines below the
measurement fails `pnpm coverage`. The rule to follow as
more of them land: assertions on roles, accessible names and visible text, never on CSS classes or
component internals.

### 7.2 IPC contract

Preload and main share Zod schemas from `packages/contracts` (`ipcChannels` and the payload
schemas), and the renderer reaches main only through `contextBridge` in
`apps/desktop/src/preload/index.ts`.

`apps/desktop/src/main/ipc.test.ts` (11 cases, part of `pnpm test`) asserts the surface without
launching Electron: `electron` is replaced by a fake IpcMain that captures `.handle` registrations
and, like the real one, throws on a duplicate channel, and the preload module is imported for real,
so the channels it invokes are the channels the test observes. What it proves:

- every request/response channel in `ipcChannels` has exactly one `ipcMain.handle`, and the three
  main → renderer channels (`sessionChanged`, `uploadChanged`, `uploadSkipped`) have none;
- driving every method of the exposed `window.berry` bridge reaches every one of that set, counted
  per channel — `uploads.list()` and `uploads.snapshot()` are two bridge methods on `uploadList`,
  so that channel is the only one invoked twice, and any other count names a method wired to the
  wrong channel. A channel added on one side only fails here, naming the channel, instead of
  failing at runtime with "no handler registered for berry:…";
- the preload subscribes to exactly the three event channels;
- an untrusted sender (`senderFrame.url` outside `app://berrydisco`) is refused with
  `{code: 'forbidden', status: 403}` on all 18 handlers before any payload is parsed, and an
  invalid payload is answered `{code: 'invalid_request', status: 422}` without touching the engine
  behind it (`telemetry.enqueue` is the one channel with no result to carry an envelope: it rejects
  with a `ZodError`, and the preload swallows it). The list of payload channels is a declaration,
  so a second case derives the set from the handlers — every handler that rejects a `null` payload
  must be on that list, and one added without a row fails there with its name;
- `apiRequest` refuses a path `docs/api/openapi.yaml` does not define (`404`), refuses `/auth/*`,
  `/uploads/*` and `/imports/*` at the schema (`422`), forwards the idempotency key as a header, and
  maps both a successful and a failed API answer to `ApiResult`.

### 7.3 E2E (Playwright, packaged app)

`electron-builder --dir` once per job, then Playwright launches the unpacked binary
(`apps/desktop/release/linux-unpacked/berrydisco`), never a dev server. Eleven spec files, nineteen
tests (the delete and hardening files carry three each, search-stats-organise carries five, and each of the
other seven carries one; `accessibility-manual` is the automated replacement for the manual §9
keyboard script and carries no axe scan):

1. **Login** — wrong password shows the generic error; the correct one reaches the library.
2. **Upload** — three files with one duplicate: two progress rows, one "already in library", no
   `5xx`, `GET /imports/{id}` polled to `succeeded`.
3. **Play** — hover a track row and click its thumbnail play button (Enter and double-click remain
the keyboard and row gestures), assert `currentTime` advances and the audio element reports
`canplay`; click the thumbnail Pause button and assert playback stops and the control returns to
Play, click it again to resume; then focus a non-player button, press `Space` and assert the
player toggles without activating that button (the upload drawer stays closed).
4. **Seek** — seek to 70% and assert playback continues and the request carried `Range`. This is
   the byte-range regression test Chromium will not write for us.
5. **Offline banner** — stop the API process the suite owns, assert the offline banner and retry
   appear, restart it, assert the retry restores the route and nothing is silently queued (the
   removed sidebar badge is no longer asserted).
6. **Tag edit** — rename an album, assert the list updates and the file is **not** moved on disk
   ([ADR-0005](../adr/0005-audio-storage-and-streaming.md)).
7. **Delete** — the row action and a `Ctrl+click` selection open the same confirm dialog: the
   confirm button stays disabled until `DELETE` is typed, the rows leave the table,
   `GET /tracks/{id}` answers 404 and the files are gone from `data/library`. With the checkbox
   off the file stays, and a `pnpm cli rescan` indexes it again under a new id (AC-30,
   [ADR-0019](../adr/0019-track-deletion-semantics.md)).
8. **Hardening** — the renderer is served from `app://berrydisco` under the shipped CSP — the meta
   tag and the response header are the same policy — navigation away is refused, `window.open`
   returns `null`, and no URL outside the configured server reaches the OS
   ([SECURITY §4.1](../SECURITY.md)).
9. **Search, stats and organise** (M3, capability-gated) — the seeded track is found through
   `GET /search`; a recorded play appears in the stats lists and in the current year's
   year-in-review section (the `Year in review` and `By month` headings, month rows titled
   by month name); the album page's `Play radio` starts radio from the album seed — asserted
   on the outcome (the player names the seeded track under the album's context and the queue
   panel rows carry the server's reason), not on the album page's own track table; the artist
   page's `Play radio` does the same from the artist seed (reached through the album page's
   artist link, asserted on the player naming the seeded track under the artist's context and
   the queue reasons); and the
   organise dry-run moves
   nothing, with the apply waiting for the typed `ORGANISE` word before the file moves.
10. **Playback modes** (M3) — shuffle toggles its pressed state; repeat cycles off → all → one
    and a natural end under repeat-one restarts the same track in place instead of advancing
    the queue.

**M2 status (2026-12-05):** the flows were first exercised by hand against a real API/worker
(including a revoked refresh token, a real MP3 upload, proxy playback, telemetry, playlist reorder
and a smart-rule edit), then scripted. The suite lives in `apps/desktop/e2e/` and runs from the
repository root:

```bash
pnpm test:e2e:desktop   # electron-builder --dir, then playwright test
pnpm test:e2e           # alias for the line above
```

Every launch sets `BERRYDISCO_E2E_WINDOW=hidden`, the second test seam in
`apps/desktop/src/main/index.ts`: the window is created and laid out but `show()` is never called,
and background throttling is off so the media and slider tests keep decoding
([ADR-0020](../adr/0020-e2e-without-visible-windows.md)). On a workstation no window appears in
`wmctrl -l`; the X11 window object is still unmapped, so a display is still required. CI keeps
`xvfb-run -a pnpm test:e2e:desktop`, which supplies that display without a desktop. To watch a
test while debugging, `BERRYDISCO_E2E_WINDOW=visible pnpm test:e2e:desktop`; nothing else puts a
window on screen. A window that is never composited is slower to drive: the `play` journey takes
2.0 s with `visible` and 9.7 s hidden, so the suite is 2.6 min instead of 46 s on this host
(measured 2026-12-07, ADR-0020's costs).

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
- **Delete fixtures.** The delete scenario imports `01-test-track.flac`, `04-untagged.mp3` and
  `bomb-cover.flac`, because no other journey uses them: `02-mp3-track.mp3` and
  `05-second-track.flac` belong to the upload scenario and `03-alac.m4a` is rejected on purpose.
  `04-untagged` and `bomb-cover` settle as `partial` (low metadata confidence, artwork dropped),
  which `waitForImport` treats as terminal because the contract does.
- **Offline.** The API process is stopped and restarted by the test itself. A renderer reload
  forces every query to run again, which is what surfaces the offline banner and the retry; the
  retry refetches the route queries. There is no sidebar badge: the sidebar server box was removed
  in the 2026-12-14 polish slice.
- **Accessibility.** Twenty-five `expectAccessible(page, screen)` calls from
  `apps/desktop/e2e/support/axe.ts` (§9) across the ten scanned spec files: `login.spec.ts` scans
  five times (connect, home, library, artists list and genres list, the last two reached through
  the sidebar in the same journey), `delete.spec.ts` three times (the remove dialog, needs-review
  in the kept-file journey on the re-indexed untagged track the rescan restored, and the
  delete-selection dialog), `hardening.spec.ts` three times (the connect screen under the shipped
  CSP in each of its three cases), `search-stats-organise.spec.ts` seven times across its five
  journeys (search results, stats lists, the album and artist radio panels, organise plan and
  dialog, and settings on the screen the organise journey already opens), `tag-edit.spec.ts`
  twice (albums list, then track details), and the five other single-test files (`offline`,
  `play`, `playback-modes`, `seek`, `upload`) once each; `accessibility-manual.spec.ts` reaches no
  scan by design (keyboard assertions instead).
  The scan runs `@axe-core/playwright` with all four tags `wcag2a`, `wcag2aa`, `wcag21a` and
  `wcag21aa`, zero critical or serious violations, moderate/minor ones attached as `axe:advisory`
  annotations. Two implementation facts are load-bearing. axe runs with `setLegacyMode(true)`,
  because its default multi-frame path finishes on a new blank page and Playwright's Electron
  context cannot open one (`browserContext.newPage: Protocol error (Target.createTarget): Not
  supported`); legacy mode is lossless here because the renderer frames nothing (`default-src
  'none'`, `frame-ancestors 'none'`). Injection goes through `page.evaluate`, so `script-src 'self'`
  does not block it — the hardening scenario asserts that by scanning the connect screen under the
  shipped policy.
- **Visual snapshots (opt-in, `pnpm test:e2e:visual`).** `specs/visual.spec.ts` resets the library
  to three fixtures, then commits four baselines: `library` and `upload-drawer` at 1280 × 800 and
  1440 × 900, with animations disabled. It is a separate Playwright project (`--project=visual`)
  for two measured reasons: the hidden window seam (`BERRYDISCO_E2E_WINDOW=hidden`) never
  composites, so `page.screenshot()` waits for a frame that never arrives, and the suite therefore
  launches a visible window for this project only (`launchApp({window: 'visible'})`); and both
  token faces are now bundled (`@font-face` for Bricolage Grotesque and for Inter under
  `font-src 'self'`, licences beside the files), so the spec's guard asserts both bundled faces
  resolve: body text computes to Inter and headings to Bricolage Grotesque (first in every heading
  tokens stack), via loaded `@font-face` checks plus canvas probes against the computed `fontFamily`,
  and fails closed elsewhere.
  The four committed baselines predate the bundling (taken 2026-12-10, when the stack resolved
  to Inter, and then diffing at 0 px over two consecutive runs), so `pnpm test:e2e:visual` is
  expected to diff until all four are re-taken on the bundled faces from one settled run;
  that re-take and the two-consecutive-0 px confirmation are owner-only steps (A8, §11.1),
  because they need the composited window ADR-0020 forbids an agent to map. Regenerate with
  `--update-snapshots` on the host you intend to gate. `pnpm test:e2e:visual` packages the app (`electron-builder --dir`) before it runs, like
  `pnpm test:e2e:desktop`. Token v2.0.0 (Afterglow, [ADR-0030](../adr/0030-afterglow-visual-language.md))
  and the renderer redesign land together, so the four committed captures are also pre-Afterglow
  baselines; `pnpm test:e2e:visual` is expected to diff until the owner-only re-take on the new
  layout and bundled faces.

The NSIS installer and the macOS DMG are still unbuilt on this host: `electron-builder --mac dmg zip`
stops at `spawn sips ENOENT` and there is no wine. Both are built unsigned: `mac.identity` is `null`
and `notarize` is `false`, and the owner deferred code signing and notarisation for macOS and
Windows on 2026-12-10 (a certificate-acquisition problem, not an engineering one), so no run of
this project has produced or verified a signed artefact. Both are built by the `desktop-package` CI matrix
([CI_CD](../ops/CI_CD.md) §8), which runs on `workflow_dispatch` and `v*` tags only, and no run of
it has been observed from this host. What *is* produced and asserted here is the feed: the Linux
AppImage (`latest-linux.yml`, 372 B, sha512 matching the 132 821 858 B artefact) and the macOS zip
(`latest-mac.yml`, 345 B).

### 7.4 Packaging smoke and cold start

`pnpm smoke:desktop` (`scripts/smoke-desktop-package.mjs`) is the packaging smoke that has its
own script, beside the Playwright suite that remains the journeys' smoke. It builds the unpacked
app (`pnpm --filter @berrydisco/desktop package:dir`), asserts the artefact layout the main
process needs — the unpacked binary exists and is executable; `resources/app.asar` carries
`out/main/index.js` (the packaged `main` entry), `out/preload/index.js`
(`join(__dirname, '../preload/index.js')` in `main/index.ts`) and `out/renderer/index.html`
with a JS bundle (`serveRenderer(join(__dirname, '../renderer'))`); and the `package.json`
embedded in the asar — the metadata `app.getVersion()` reads — carries the version in
`apps/desktop/package.json` — then launches the binary directly for a 5 s hold and fails if it
exits early, if no `desktop.ready` line appears, if `desktop.ready` reports
`windowVisible:true` (the `BERRYDISCO_E2E_WINDOW=hidden` seam must never map a window,
[ADR-0020](../adr/0020-e2e-without-visible-windows.md)), if no `desktop.renderer.ready` line
appears (main's `did-finish-load` hook — `desktop.ready` alone proves only that main booted,
not that the renderer loaded), or if its output carries an uncaught/boot failure
(`desktop.boot.failed`, `desktop.renderer.failed` for a main-frame load failure or a gone
renderer, `Uncaught`, `UnhandledPromiseRejection`, `Unhandled Rejection`, `FATAL:`,
`Segmentation fault`; host noise such as this host's `MESA-LOADER` line is not a failure). `--skip-build` reuses the last
`package:dir` output. The `--cold-start=N` mode adds the §6 measurement, over the seams defined
once in `apps/desktop/e2e/support/packaging.js` and shared with `e2e/support/app.ts`/`env.ts`
(the same module both import: throwaway `BERRYDISCO_USER_DATA_DIR` profile,
`BERRYDISCO_AUTO_UPDATE=off`, sandboxed unless `E2E_ELECTRON_NO_SANDBOX=1`, and the
platform/arch `appOutDir` — `mac`/`mac-arm64` on macOS, never `mac-unpacked`, as
app-builder-lib builds it):

```bash
pnpm smoke:desktop -- --cold-start=5   # build + layout + launch, then 5 timed launches
```

**Where it runs, and where it does not.** It needs a display — Chromium connects to one even
for an unmapped window ([ADR-0020](../adr/0020-e2e-without-visible-windows.md)) — so it runs on
a workstation, or headless as `xvfb-run -a pnpm smoke:desktop` (that form is **not**
exercised on this host: xvfb is not installed here and cannot be installed without a
password, ADR-0020). Only Linux/x64 has been exercised; the macOS/Windows layouts above are
derived from electron-builder's `appOutDir` rules, not measured on those hosts. The window stays hidden:
`BERRYDISCO_E2E_WINDOW=hidden` is forced by the script, never taken from the caller, the
direct launch fails if `desktop.ready` reports a visible window, and the cold-start mode
asserts no window is visible, as `launchApp` does. It is **not** part of
`pnpm verify` (packaging takes minutes and needs the display); the `desktop-package` CI matrix
([CI_CD](../ops/CI_CD.md) §8) stays the installer and update-feed gate, on dispatch and tags
only, and the nineteen Playwright tests stay the launched-app behaviour gate. A renderer bundle that
throws while mounting can still pass this smoke — `did-finish-load` fires and nothing reaches
main's stderr — so a mount-time renderer failure is caught only by the Playwright journeys.

**Cold start, measured 2026-12-10 on this host** (`pnpm smoke:desktop -- --cold-start=5`, one
command: `package:dir`, the layout assertions above, the 5 s launch hold — `desktop.ready` at
351 ms — then five launches, fresh profile each, no server involved. The endpoint named
"first harness IPC" is `domcontentloaded` plus the harness's first successful
`window.berry.session.get()`, polled every 5 ms: a conservative proxy, not the app's real
first IPC — the renderer already calls the same bridge at mount (`lib/session.ts`) and module
scripts run before `domcontentloaded`, so the app's first IPC precedes this endpoint by at
least one round trip, and Playwright's `_electron.launch` adds its own instrumentation
(`--inspect`/remote debugging plus injected helpers) around every launch. The 5 ms poll tick
plus one `evaluate` round trip quantises each run, so read the median, not per-run
millisecond digits):

| Run | spawn → `domcontentloaded` | spawn → first harness IPC |
| --- | --- | --- |
| 1 | 594 ms | 604 ms |
| 2 | 445 ms | 456 ms |
| 3 | 452 ms | 513 ms |
| 4 | 461 ms | 475 ms |
| 5 | 454 ms | 471 ms |
| **Median** | **454 ms** | **475 ms** |

Host caveat, stated rather than implied: this is the maintainer workstation (`togu`; AMD Ryzen 5
3600, 6 cores / 12 threads, 15 GiB RAM, Linux Mint 22.3 (Ubuntu 24.04 base), kernel 7.0.0-38-generic; Node v24.14.0,
Electron 45.6.1), with the OS page cache warm from the build and the launch hold that precede the
timed runs — it is not a reference VPS, a Pi, or a cold-cache reboot measurement, and no other
host may be read from it. The endpoint is the first harness IPC above, not first paint: the hidden window is never
composited (ADR-0020), so a visible first paint — `show()` plus compositing — is **not** measured
here and would add to these figures. Against the §6 target (< 2 s, ARCHITECTURE §10) the
first-harness-IPC median is inside it on this host by roughly 4×; the measurement is recorded, not gated
(the script prints it and exits on layout/launch failures only), because a timing floor on one
workstation would flake on any other machine that runs it by hand. Installer artefacts remain the
`desktop-package` matrix (§2), and the macOS/Windows ones are unsigned (owner exception,
2026-12-10).

### 7.5 Screenshots of the running app

The committed snapshots live in §7.3 (`pnpm test:e2e:visual`, four baselines). For a look at a
screen no baseline covers, write a throwaway spec beside the others, run only it, and delete it (a
PNG for a screen nobody diffs rots). The Playwright context that §7.3 launches is a real window at
1280 × 800, so `page.screenshot()` is the picture — but only with a visible window: the default
hidden seam never composites, and the screenshot then waits 20 s for a frame and fails:

```ts
// apps/desktop/e2e/specs/zz-screenshot.spec.ts -> run, look, delete
test('shot', async () => {
  const state = readStack();
  const { page, close } = await launchApp({ window: 'visible' });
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

## 8. CI gates and `pnpm verify`

Job names and triggers mirror [CI_CD](../ops/CI_CD.md) §4; this table states what each job must
assert. "Blocking" means the PR cannot merge. There are **seven** jobs in
`.github/workflows/ci.yml`, plus the standalone weekly `audit` workflow
(`.github/workflows/audit.yml`, §2):

| Job | Asserts | Blocking |
| --- | --- | --- |
| `verify` | The whole chain below: `pnpm verify`, then `pnpm coverage` (the same suite instrumented, enforcing `coverage.thresholds`), then `pnpm contract:types && git diff --exit-code packages/contracts/src/generated/openapi.d.ts apps/desktop/src/main/api-paths.g.ts`, then `pnpm tokens && git diff --exit-code packages/design-tokens/dist`, then `pnpm --filter @berrydisco/desktop build`, then `pnpm build` | Yes |
| `contract-breaking` | PRs only: fetches the PR base branch, installs the pinned checksum-verified oasdiff 1.42.0 binary, and runs `scripts/check-contract-breaking.sh` (`oasdiff breaking` against `origin/<base>`, `--fail-on WARN`; §5). Not a `verify` step — `pnpm verify` must run in a clean clone with no fetch beyond the lockfile | No — reports on every PR, not yet a required check (CI_CD §6) |
| `image` | `docker build -f deploy/Dockerfile -t berrydisco:ci .`, `docker run --rm berrydisco:ci node --version`, then a Trivy scan of the built image (HIGH/CRITICAL fixable, `--ignore-unfixed`, exit 1, `.trivyignore.yaml`; A24). No registry push and no multi-arch here — those stay in `publish-image`, which re-scans the pushed digest before signing | Yes |
| `publish-image` | `v*` tags only, after `image`: multi-arch (amd64+arm64) buildx build and push to GHCR with SBOM and provenance, a Trivy scan of the exact pushed digest (HIGH/CRITICAL fixable, `--ignore-unfixed`, exit 1, `.trivyignore.yaml`; A24) before cosign signing (CI_CD §7). No PR run exists to observe yet (A24) | No — tag-only; a red scan blocks the release |
| `desktop-e2e` | `xvfb-run -a pnpm test:e2e:desktop`: `electron-builder --dir` plus the 19 §7.3 tests in 11 spec files against a real API, worker and `postgres:16` service; Playwright report and `.e2e/logs` uploaded on failure. Not path-filtered | Yes |
| `docs` / `audit` / `e2e-nightly` / `perf` / `schemathesis` / `trivy` | Standalone workflows (CI_CD §4): docs gates on doc paths; audit on every PR and Mondays; nightly desktop e2e; weekly capped-stack `bench:load` with `LOADTEST_FAIL_ON_MISS=1`; nightly Schemathesis against the compose stack; weekly Trivy image scan (in addition to the `image`-job scan, row above). None is a required status check | No (CI_CD §6) |
| `desktop-package` | On `workflow_dispatch` and `v*` tags only, after `verify`: the three-OS matrix `electron-builder --linux AppImage deb` / `--win nsis` / `--mac dmg zip`, all `--publish never`, then a `yaml` parse asserting each feed's version and that **every** file it lists exists (on Linux the `.deb` is listed second, behind the AppImage) ([CI_CD](../ops/CI_CD.md) §8) | No — never runs on a PR. Green on all three runners on the `v0.1.0` tag (2026-12-08), after the NSIS feed-name fix; the Linux `.deb` target was measured on the dev host on 2026-12-09 |
| `release` | `v*` tags only, after `publish-image` and `desktop-package`: downloads both tag jobs' artefacts, asserts `.deb` + `.AppImage` are both present, extracts the `CHANGELOG.md` section for the tag version into the notes, and creates the GitHub Release (`gh release create`, `-rc.` as prerelease; `--clobber` upload on a re-run) with every artefact including the Windows/macOS installers, the feeds and the blockmaps | No — tag-only; a dispatch dry run never reaches it. On a tag, a red package job means no release page |

Before pushing, a developer runs one command:

```bash
pnpm verify
```

which is, in order (`package.json` → `scripts.verify`): `pnpm docs:check` → `pnpm contract:check` →
`pnpm contract:lint` → `pnpm typecheck` → `pnpm lint` → `pnpm audit:test` → `pnpm test:security` →
`pnpm test` → `pnpm contract:types` + `git diff --exit-code` →
`pnpm tokens` + `git diff --exit-code`. Note what the count is not: `test:unit` and
`test:integration` are not separate stages, because `pnpm test` runs both in one Vitest
invocation, and there is no `test:contract` script. `test:security` runs the §4 suite alone, so CI
reports a security-specific result before the full run repeats it. `pnpm coverage` is the one gate
CI runs that `pnpm verify` does not: it is the same suite instrumented, and it is deliberately not
part of the local chain because it adds ~11 s and writes `coverage/`.

`pnpm verify` is not runnable on a machine without Postgres: `pnpm test` includes every
integration file. `pnpm test:db` starts the container the default `TEST_DATABASE_URL` points at, or reuses a
existing Postgres container already published on 55432 (such as `berrydisco-dev-db` from
`pnpm dev:desktop`) and creates the `berrydisco_test` database inside it when missing.
The two generated artefacts it diffs are the contract types and the design tokens:
`pnpm contract:types` writes `packages/contracts/src/generated/openapi.d.ts` and
`apps/desktop/src/main/api-paths.g.ts`, and `pnpm tokens` writes `packages/design-tokens/dist`.
Both trees are committed, so regeneration is the check.

### 8.1 Planned jobs, deliberately not in the workflow

Everything below appears in [CI_CD](../ops/CI_CD.md) §4 as target state. The rows marked
implemented exist as standalone workflows with the stated limits (none is a required status
check, and none has had a hosted run observed yet); the rest do not exist, so a PR that relies
on them is relying on nothing:

| Planned job | Why it is not there |
| --- | --- |
| `docs` (`lychee`, mermaid check) — implemented, with limits | `.github/workflows/docs.yml` runs `scripts/check-docs.mjs` (via `pnpm docs:check`), `node scripts/check-mermaid.mjs` (closed, non-empty fences) and `node scripts/check-mermaid.mjs --render` (every block rendered through the pinned `@mermaid-js/mermaid-cli@11.12.0` `mmdc`, failing on a render error; first local render 2026-12-11 passed 8/8 blocks after fixing one sequence-diagram parse error) and lychee (`lychee.toml`) for external links on doc-path PRs; `pnpm contract:lint` (Redocly, `redocly.yaml`) runs inside `verify` (§5). Still missing: a hosted run observed, and required-check status (CI_CD §6) |
| Separate `lint`, `typecheck`, `unit`, `integration` jobs | They run inside `verify`, one job, no task runner. Splitting them would buy parallelism and cost a second Postgres service |
| `contract` as a required check (`oasdiff` + a client regeneration diff) | The `contract-breaking` job exists (§5) and the two regeneration diffs run in `verify`; what is missing is only the branch-protection setting that requires the job by name (CI_CD §6) |
| `build-api-image` (buildx amd64+arm64, SBOM, provenance, Trivy) — implemented, with limits | The build half exists as `publish-image` (tag-only, multi-arch, SBOM, provenance, cosign). Trivy runs in the build path (A24): the `image` job scans the freshly built `berrydisco:ci` (HIGH/CRITICAL, `--ignore-unfixed`, exit 1, `.trivyignore.yaml` exceptions) before `publish-image` can run, and `publish-image` re-scans the exact pushed digest before cosign signing. The standalone weekly `trivy.yml` remains as a schedule-only repeat. First recorded scan (local, 2026-12-11, SECURITY §9): 55 fixable HIGH/CRITICAL on the local image, worked the same day (Debian `apt-get upgrade` in the runtime stage; the shipped image no longer carries Node's bundled npm/corepack/yarn or the pnpm store, which nothing at runtime spawns) — rescan of the rebuilt image (`sha256:6a11df5b…`) found 0 fixable HIGH/CRITICAL at the unchanged exit-1 gate, with `.trivyignore.yaml` still empty. No hosted run has been observed yet (owner-only O12) |
| Nightly `e2e`, `perf`, `schemathesis` | Implemented as standalone workflows (`e2e-nightly.yml`, `perf.yml`, `schemathesis.yml`; CI_CD §4) with these limits: no hosted run of any of them has been observed yet (that observation is the remaining step, owner-only O12); `perf` reuses `scripts/load-test.ts`, there is still no k6 script. The compose-stack smoke now exists (A21): `e2e-nightly.yml`'s `compose-smoke` job pulls the published `sha-<short>` image for the latest `v*` tag, brings up the shipped `deploy/docker-compose.yml` on it (`--no-build`), logs in, asserts `/health/ready` with the token, imports a fixture via `scripts/seed-fixtures.ts`, asserts `Range: bytes=0-1023` → 206, and uploads compose logs on failure |
| Weekly `audit` as a gate | Exists and blocks the weekly run and, since 2026-12-11, pull requests (§2): `audit.yml` has no `continue-on-error`, a `pull_request` trigger, and is not a required status check (CI_CD §6); `pnpm audit:check` fails on any finding not listed in `audit-exceptions.json`, any stale or expired entry, and any severity/dev-flag/version-range mismatch, and `pnpm audit:test` tests the matching logic in `pnpm verify` (§8). **Zero-finding run recorded 2026-12-12:** all five upgrade groups landed (tar/glob/minimatch overrides, Vitest 4, css-what override, Zod 4), the 41 exceptions were deleted, and `pnpm audit:check` reports 0 findings in the root workspace (`audit-exceptions.json` is empty; §11.1 A15 row) ([ADR-0010](../adr/0010-testing-and-ci-gates.md) §Follow-up names the weekly dependency-audit job) |
| `release` (installers on the release page) | Done: the GitHub Release is automatic on a tag since 2026-12-09 (`release` job: `.deb`/AppImage/feeds from `desktop-package`, image from `publish-image`, CI_CD §8/§10). There is no store upload to automate |
| Branch protection requiring `docs`, `lint`, `typecheck`, `unit`, `integration`, `contract` | Those check names are never produced by `ci.yml`, so requiring them would block every merge. What GitHub sees is `verify`, `contract-breaking`, `image`, `publish-image`, `desktop-e2e`, `desktop-package`, `release` |
| Security suite in `integration` | **Closed.** 17 files, 148 cases counted on 2026-12-22 (15 files / 118 cases last run green 2026-12-11 before `enrichment-ssrf.test.ts` and `http-limits.test.ts` were added), all 28 §4 ids covered (§2, §4); the suite runs inside `pnpm test` and as a named step of `pnpm verify` via `pnpm test:security` (`vitest run apps/api/test/security`), so CI reports a security-specific result; `ci.yml` `verify` job runs that chain on every PR (CI_CD §4) |

## 9. Accessibility testing

Automated checks catch perhaps half of real issues; the manual script covers the rest. Both are
required before a release.

- **Desktop, automated and wired** (`apps/desktop/e2e/support/axe.ts`, §7.3). `@axe-core/playwright`
  scans at 25 `expectAccessible` calls across the ten scanned spec files, behind the journeys that
  reach each state, with all four tags `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa`: connect (four
  times — once from the login journey, once from each of the hardening journey's three cases so the
  scan is proven to run under the shipped CSP), home, library, upload drawer (two imported rows and
  a duplicate), player, playback-modes player, player after a seek, offline library, track details,
  remove dialog, search results, stats lists, album radio, artist radio, organise plan, organise
  dialog, settings, albums list, artists list, genres list, needs-review and the delete-selection
  dialog. Zero
  **critical or serious** violations fail the test; `moderate` and `minor` are pushed as
  `axe:advisory` annotations so the HTML report carries them for triage. Measured 2026-12-10: the
  first run found one serious violation, `aria-prohibited-attr` on `.playing-mark` (a generic span
  cannot be named), fixed by giving it `role="img"` in `TrackTable.tsx` and `QueuePanel.tsx`; the
  full suite has been green since, and the five scans added 2026-12-10 (settings, albums list,
  artists list, genres list, needs-review) produced no `axe:advisory` annotation in the runs that
  reached them. The only journey test that reaches no scan is `accessibility-manual` (keyboard
  assertions, §9); the other eighteen tests reach the 25 scanned states between them.
- **Desktop, keyboard and reduced motion, automated** (`apps/desktop/e2e/specs/accessibility-manual.spec.ts`, in `pnpm test:e2e:desktop`, hidden window per ADR-0020) — this spec is the automated replacement for the old by-hand release script: Tab reaches interactive elements in DOM order including the player bar, a focused element carries a visible focus indication, Space does not scroll while a control is focused, Escape closes a dialog and returns focus to its trigger, and there is no focus trap in the upload dialog. Reduced motion is asserted, not eyeballed: under `prefers-reduced-motion: reduce` emulation the media query must match **and** the computed `transition-duration`/`animation-duration` of an element whose transition uses a `--motion-duration-*` token must resolve to `0s` (the `tokens.css` override), against a non-zero no-preference baseline. The spec was strengthened to the computed-duration assertion on 2026-12-11; it runs in the `desktop-e2e` job (its latest hosted run is owner-only observation O12, §11.1).
- **Screen reader checklist** (NVDA): the player announces title, artist and elapsed time
  politely and never per tick; seek and volume expose `valuenow`/`valuetext`; upload progress is
  announced at start, 50%, done and failed, never per chunk; the duplicate warning is announced,
  not merely shown; every icon-only button has an accessible name.

## 10. Flakiness policy

A flaky test is a broken test. The rules, enforced by review:

1. **No `sleep`.** Wait on a condition: `expect.poll` and `vi.waitFor` (Vitest),
   `page.waitForResponse` (Playwright). A timeout means the
   condition is wrong, not that the wait was too short.
2. **Max 2 retries in CI, 0 locally.** `retries: process.env.CI ? 2 : 0`. A retry is a bug report,
   not a fix ([ADR-0010](../adr/0010-testing-and-ci-gates.md)).
3. **Quarantine within 24 hours.** A flaky test gets `test.fixme` (or `skip: 'flaky: #issue'`), an
   issue link and a date, and keeps running in a non-blocking job. Fixed or deleted within 14
   days; deletion requires filing the coverage gap it leaves.
4. **Deterministic fixtures.** Fixed clocks (`vi.setSystemTime`, or an injected `now`), ids derived
   from the frozen clock, seeds printed on failure, and `TZ=UTC`. A test that fails only in
   another timezone is a bug in the test.
5. **No shared mutable state.** Files run one at a time (`fileParallelism: false`, §3.1) and each
   integration file truncates the tables it uses, so ordering must not matter; no assertion on a
   wall-clock duration: `toBeLessThan(150)` belongs in §6, measured over a percentile, not in an
   idle unit test.

## 11. Definition of done per milestone

These are the criteria, not a status report. Where a criterion is not met, the gap list below says
so rather than quietly rewording the criterion.

**M1 — backend usable.** Every MVP route — every operation in `openapi.yaml` **without**
`x-berry-milestone: M3`, plus `GET /search`, the one M3 operation that now ships — has an
integration test for the happy path, an auth failure and a validation failure
(`apps/api/test/integration/search.test.ts` for search, [API §13](../api/API.md)); all 28 SEC-*
cases pass; the branch floors in §2 are enforced; the fixtures import end to end against a real
Postgres; and the required checks in §8 are green. No client tests exist yet.

**M2 — the desktop client.** Ten e2e scenarios (nineteen tests) green, axe clean on every
scanned state, visual snapshots stable on the host that produced them, packaging smoke green (an
unsigned artefact: signing is an owner exception, §11.1), IPC contract tests on every channel. Contract drift stays
at zero while the client consumes the document, which is the point of
[ADR-0014](../adr/0014-contract-source.md).

**M3 — confidence at scale.** The §6 thresholds measured on a capped local stack (1 CPU / 1 GB per
container, [LOAD_TEST](LOAD_TEST.md)), not on the reference Pi 5; checked against the sizing table in
[DEPLOYMENT §7](../ops/DEPLOYMENT.md) and pasted into the release notes. Browse, TTFB and radio are
inside their targets; **`GET /search` is** (p95 63.7 ms against 200 ms over 229 requests, worst
kind 68.6 ms, 0 empty/0 top-3 misses, 2026-12-10 run7; pre-fix run5 was 990.9 ms,
[LOAD_TEST §7.5](LOAD_TEST.md)); the offline mutation queue (playlist edits only) has replay and duplicate-delivery
tests using the same `Idempotency-Key` cases as SEC-19. The `oasdiff` gate has been exercised by a
deliberate breaking change on a scratch branch, so we know it fires. Quarantine is empty, or every
entry has an owner and a date.

Server side of the offline queue, recorded 2026-12-10: `POST /playlists/mutations` is covered by
`apps/api/test/integration/playlist-mutations.test.ts` (ordered application, duplicate delivery
under one key — sequential and concurrent —, key/body mismatch, atomic rollback naming the
failing operation, `remove_item`/`delete_playlist`, 401 and 422/400 validation). The desktop
client does not queue playlist edits, so the replay path has no client caller (ADR-0023). Every
owner-only item (signing certificates, and the rest) is registered either in
[PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md) (the deferral decisions) or, for operational
owner blocks, in the document that owns it (DEPLOYMENT §12.8, CI_CD §6/§7/§8, SECURITY
§9/§12, LOAD_TEST §7.1, ROADMAP M2 exit 5), with a one-line index row per item in
PRODUCT_SPEC §6.1 pointing at that document; §11.1 cross-links them and does not restate them.

### 11.1 Gap list (2026-12-10; register closed out 2026-12-11; re-stated after the sweeps 2026-12-12)

Honest status of the criteria above, so a new agent does not read intent as fact. Every row
ends in exactly one state:

- **Closed** — dated, with the evidence and the command that reproduces it in the row.
- **Owner-only** — the missing thing is the owner's to supply (a device, a certificate, a
  specification, owner data, a visible-window run). The register is [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md)
  for deferral decisions, plus the owning document for operational owner blocks (see the index
  rows in §6.1); this table cross-links it and does not restate it.
- **Open** — engineering still to do. The exact missing step is named in the row; an open
  row blocks the criterion in its second column and nothing here claims it passed.

| Gap | Criterion it blocks | State, evidence and command — or the exact missing thing |
| --- | --- | --- |
| All 28 §4 cases have a file in `apps/api/test/security/**` (SEC-01 … SEC-28, §4 names the case per id); the F1–F4 defects §4.1 recorded are fixed in the tree (multipart content-type → 415 in `app.ts`, truncated part → 413 in `routes/uploads.ts`, query-string credentials redacted by `redactUrl`, non-string path → `PathRejected`); §4.1 lists four fixed defects and none open | M1 "all 28 SEC-* cases pass" | **Closed 2026-12-10.** Evidence: §4 maps every SEC id to a named case; re-run 2026-12-11 green at 15 files / 118 tests; counted 2026-12-21 at **17 files / 144 tests** after `enrichment-ssrf.test.ts` and `http-limits.test.ts` (supersedes the 99-case count dated 2026-12-07 in §2). Command: `npx vitest run apps/api/test/security` (also inside `pnpm test`). Keep the suite green; the remaining §4 notes are wording drift between a row and the contract, not missing cases |
| ~~Coverage floor for `domain/rules.ts` branches~~ | M1 "branch floors in §2 are enforced" | **Closed 2026-12-10** (`chore/coverage-rules-floor`): `apps/api/src/domain/rules.test.ts` (38 cases) drives every field, operator, artist branch and compiler fallback through `rulesCondition`; the unreachable `artist` case in `expression()` was removed. Evidence: `pnpm coverage` passes with `rules.ts` at 100 % on every axis (102 lines / 69 branches) and `domain/**` at 100/100/100/100 (§3.1); re-run 2026-12-11 green (38 tests). Commands: `npx vitest run apps/api/src/domain/rules.test.ts`, `pnpm coverage` |
| ~~No migration test; snapshot equality absent~~ | M1 integration completeness | **Closed 2026-12-10:** `packages/db/src/migrate.test.ts` covers idempotent double-run, the advisory-lock race, a bad filename, an empty file, the worker's wait and its refusal to boot naming the pending files (§3.3), and `packages/db/src/schema-snapshot.test.ts` (2 cases) compares a structural snapshot (tables/columns/types/nullability/defaults/indexes via `information_schema`/`pg_catalog`, not `pg_dump`) built from the live migrated database against the committed `packages/db/src/schema-snapshot.json`, regenerated with `pnpm schema:snapshot`. Evidence: both suites re-run green 2026-12-11; the committed snapshot held **20 tables / 170 columns / 64 indexes** on 2026-12-11, held **20 tables / 170 columns / 71 indexes** after the additive `0009_list_sort_indexes.sql` (2026-12-14 audit, PERSIST-1: seven list-sort indexes, guarded by `packages/db/src/sort-indexes.test.ts`), held **21 tables / 176 columns / 74 indexes** after the two additive `0010_audit_*.sql` migrations (2026-12-20 audit, PERSIST-4: `albums_year_idx` and `albums_year_desc_idx`) and the additive `0010_metadata_enrichment.sql` (one table, six columns, its composite primary-key index), and holds **22 tables / 180 columns / 75 indexes** after the additive `0011_metadata_enrichment_attempts.sql` (one table, four columns, its composite primary-key index; ADR-0027), stays at **22 tables / 180 columns / 75 indexes** after `0012_enrichment_fallback_sources.sql` (check-constraint widening and `musicbrainz_id` nullable; ADR-0029), and holds **23 tables / 211 columns / 79 indexes** after the additive `0013_soulseek_downloads.sql` (one table, three indexes; ADR-0031). Command: `npx vitest run packages/db/src/migrate.test.ts packages/db/src/schema-snapshot.test.ts`. The `503`-from-`/health/ready` clause was a claim about behaviour that does not exist (the API migrates before it listens) and is deleted, not open |
| ~~Desktop: no component renders in Vitest and `apps/desktop/**` has no coverage floor~~ | M2 desktop half, and §1's "coverage is measured and gated" | **Closed 2026-12-10** (`test/desktop-renderer-tests`, extended by the radio/year-in-review merge): `@testing-library/react` + jsdom are root devDependencies; `DeleteTracksDialog.test.tsx` (6 cases), `TrackTable.test.tsx` (3), `pages/ArtistPage.test.tsx` (4) and `hooks/useRadio.test.tsx` (5) render under a per-file jsdom docblock, and `apps/desktop/**` is gated at 33/74/67/33. Evidence: all four files re-run green 2026-12-11 (18 tests); scoped coverage measured `ArtistPage.tsx` at 87.01 % lines and `useRadio.ts` at 100 % (2026-12-11, §2). Commands: `npx vitest run <the four files>`, `pnpm coverage` |
| Desktop axe: settings, albums, artists, genres and needs-review unscanned (A9) | M2 "axe clean" | **Closed 2026-12-12 (A9).** Evidence: full `pnpm test:e2e:desktop` run on this tree **19/19 green in 4.8 min** (Playwright duration; hidden window, ADR-0020), including accessibility-manual; the 24 `expectAccessible` calls then in the tree (§7.3; the final tree has 25 across ten scanned spec files) ran in it. Command: `pnpm test:e2e:desktop` |
| Three of the eighteen desktop journeys reach no axe scan; `moderate`/`minor` findings are `axe:advisory` annotations with no tracker entry (none were produced by the 2026-12-10 runs) (A9/A13) | M2 "axe clean on every scanned state" | **Closed 2026-12-12 (A9, A13).** Evidence: the same 19/19 run (4.8 min, hidden) with `accessibility-manual` passing in-suite (keyboard reachability, focus visibility, Escape, no trap, Space, reduced motion by computed duration). The advisory half remains standing policy: no `moderate`/`minor` annotation was produced by the 2026-12-10 runs, so there is no advisory to open an issue for yet — open one per first advisory when one appears. Command: `pnpm test:e2e:desktop` |
| Desktop visual snapshots are host-bound (A8): both token faces are now bundled (`BricolageGrotesque.ttf` OFL + Inter variable, `font-src 'self'`, licence beside the file); `visual.spec.ts` asserts both bundled faces resolve — Inter for body text and Bricolage Grotesque for headings — before comparing | M2 "visual snapshots stable" | **Owner-only (A8, steps 2–3).** Step (1) closed 2026-12-12: faces bundled, guard updated to probe the bundled headings face, and later both the Inter body and Bricolage heading resolution. Until step (2) lands, `pnpm test:e2e:visual` is expected to diff — the four committed baselines were taken 2026-12-10 while the stack resolved to Inter and now gate Afterglow renders (Inter body, Bricolage headings) — so a red run here is the stale-baseline state, not a renderer regression. Exact missing things, both needing a composited (visible) window an agent may not map (ADR-0020): (2) re-take all four baselines from one settled run on the bundled faces, (3) two consecutive `pnpm test:e2e:visual` runs at 0 px diff. Registered in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md). Command when done: `pnpm test:e2e:visual --update-snapshots`, then `pnpm test:e2e:visual` ×2 |
| ~~No packaging smoke script of its own and no cold-start measurement~~ | M2 "packaging smoke green" | **Closed 2026-12-10** (`test/packaging-smoke-coldstart`): `pnpm smoke:desktop` (`scripts/smoke-desktop-package.mjs`) builds the unpacked app, asserts the asar layout and launches it hidden (ADR-0020). Evidence: `--cold-start=5` reproduced 2026-12-10 with the full build — median **475 ms** over five runs (samples 604, 456, 513, 475, 471 ms; §7.4). Command: `pnpm smoke:desktop -- --cold-start=5` |
| macOS and Windows code signing and notarisation: every desktop artefact is unsigned (`mac.identity: null`, `notarize: false`) | M2 packaging (unsigned artefact accepted as the M2 state, §11) | **Owner-only** — see the single register row in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md) (status table in [CI_CD §8.2](../ops/CI_CD.md)). Missing thing: a macOS Developer ID certificate and a Windows code-signing certificate, then a signed build verified on each OS |
| Visible first paint of the packaged desktop app is unmeasured (the hidden smoke seam never composites) | M2 "packaging smoke green" (first-paint half only; the smoke itself is closed above) | **Owner-only** — see the single register row in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md). Missing thing: one visible-window timing run by the owner (agent/unattended runs may not open a visible window, ADR-0020) |
| ~~`redocly`/`oasdiff` half of contract tooling~~ | M3 "the `oasdiff` gate has been exercised" | **Closed 2026-12-10:** `pnpm contract:lint` runs in `pnpm verify` (§8) and the `contract-breaking` job runs pinned oasdiff 1.42.0 on PRs, exercised locally with a deliberate breaking change (§5). Commands: `pnpm contract:lint`, `scripts/check-contract-breaking.sh` |
| `schemathesis`/`prism` not installed; the `nextCursor` example/`q`-fingerprint and flat readiness-503 defects make hosting it fail (A23; defect halves A6/A7 below) — `.github/workflows/schemathesis.yml` hosts Schemathesis nightly over the shipped compose stack with the pinned requirements file; `scripts/seed-fixtures.ts` (`pnpm seed:fixtures`) deterministically seeds committed fixtures through the real pipeline. `prism mock` remains not installed | M3 §8 nightly row (not an M3 exit criterion) | **Closed (local half) 2026-12-12 (A23), re-earned on two seeds.** Evidence: fresh compose stack from an image built from HEAD per run, three fixtures seeded, then pinned schemathesis 4.35.3 (`--max-time 600`, `--max-failures 20`) — **seed 101 exit 0 (86,728 cases passed) and seed 202 exit 0 (84,604 cases passed)**, 55/55 operations, all four phases green, the same four warnings on both runs (authentication failed: 2 ops; rate limited: 51 ops mostly 429; missing test data: 10 ops repeatedly 404; schema-validation mismatch: 15 ops). This replaces the earlier single-seed exit-0 claim (87,090 cases), which an independent re-run against a HEAD-built image did not reproduce (exit 1, one ST302: POST /playlists 201, then DELETE /playlists/{id} answering its documented 404 — decided as documented behaviour, not a server bug: the document promises 404 for a missing playlist and API.md §4.4 promises idempotent replays of the stored response; `ensure_resource_availability` is therefore disabled for DELETE /playlists/{playlistId} only, in `schemathesis.toml`). The seed-101 reruns also earned: `maxParamLength` 2048 (an over-long fuzzed path id answered an undocumented Fastify 414; handler UUID validation now answers the documented 400), a documented 422 on `GET /search` (Postgres 22021 on `q=%00` → `validation_failed`), and 429-masking allowances on the missing-header check for POST /playlists and POST /uploads matching the sibling operations already carrying them. Document-first fixes from the earlier triage stand (readiness schema, missing 400/409, `method_not_allowed`, PlaylistCreate `not`; server: 405+`Allow`, multipart 415, 22021 → 422, RFC 3339 offsets). The hosted observation half is the next row. Command: the sequence in `.github/workflows/schemathesis.yml` with `--seed 101` and `--seed 202`, each on a fresh stack |
| Readiness-503 example drift: the `ServiceUnavailable` example now matches the shipped nested body `{status, checks: {database, jobs: {…, queued}, storage}}` (A6) | M3 §8 nightly row, §5 contract row | **Closed 2026-12-12 (A6).** Evidence: example corrected in `docs/api/openapi.yaml` (database down carries `detail`, storage carries only `status`), types regenerated (`pnpm contract:types`), exact-key assertions added in `apps/api/test/integration/health.test.ts` (4 cases green). Commands: `pnpm contract:check`, `npx vitest run apps/api/test/integration/health.test.ts` |
| Cursor-example `q` fingerprint gate recomputes the fingerprint (A7) | M3 §8 nightly row, §5 contract row | **Closed 2026-12-12 (A7).** Evidence: `scripts/check-contract.ts` requires `/^[0-9a-f]{16}$/` and equality with the recomputed `queryFingerprint` of each example's documented query (default `/tracks` and `/search?q=aphex`); the shipped examples were re-issued with the correct `q`. Proof recorded 2026-12-12: committed document exits 0 (`Contract check passed: 45 paths, 55 operations, 79 schemas`); a temporarily appended wrong-`q` token (`0000000000000000`) exits 1 naming the expected fingerprint. Commands: `pnpm contract:check` |
| Bulk-import `ANALYZE` (A16) | M3 perf (§6, §7.2) | **Closed 2026-12-12 (A16), browse-p95 re-run blocked.** Evidence: (1) `apps/worker/test/integration/import-analyze.test.ts` runs a real `import.scan` through a recording client against the test Postgres — exactly one `ANALYZE` per bulk table on import, none on a no-op rescan (1 case green); (2) LOAD_TEST §7.2 rewritten as closure text. (3) A capped-stack `pnpm bench:load` browse-p95 re-run was not re-taken (no capped-stack run in this pass); recorded blocked rather than claimed. Commands: `npx vitest run apps/worker/test/integration/import-analyze.test.ts`, `pnpm bench:load --run` |
| One observed *hosted* `schemathesis` run (the nightly workflow, green) | M3 §8 nightly row (observation half) | **Owner-only** — see the single register row in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md) (O12 hosted-runner observation). Missing thing: the owner observing one hosted run of `.github/workflows/schemathesis.yml` |
| ~~`pnpm audit` wired weekly but non-blocking~~, gate half | M2/M3 §8 rows | **Closed 2026-12-10** (`ci/audit-exceptions`): `audit.yml` drops `continue-on-error`, runs on pull requests and Mondays, and `pnpm audit:check` fails on an unlisted, stale or expired entry in [`../../audit-exceptions.json`](../../audit-exceptions.json) (§2); `pnpm audit:test` passes in `pnpm verify`. Command: `pnpm audit:check`, `pnpm audit:test` |
| The audit findings themselves (A15) | M2/M3 supply-chain rows (§2, §8.1) | **Closed 2026-12-12 (A15).** Evidence: all five upgrade groups landed — `tar`/`glob`/`minimatch` overrides, Vitest 4.1.12 (tinypool 2, @vitest/mocker), the `css-what` 8 override, Zod 4.6.7 (`bool.prefault`, two-argument `z.record`) — and `pnpm audit:check` reports **0 findings in the root workspace** (was 32, plus 9 in the removed mobile workspace); all 41 entries deleted from `audit-exceptions.json` in the same change. Commands: `pnpm audit:check`, `pnpm audit:test`, `pnpm test` |
| §6 perf numbers are recorded on this host and on the capped local stack (`bench-browse`, `bench-import`, `bench:load`, `bench:organise`, §6.1); there is no k6 script and no Pi 5 measurement; the weekly `perf` workflow (CI_CD §4) re-takes the capped-stack numbers with `LOADTEST_FAIL_ON_MISS=1`, and the gate bite is proven locally (§6, LOAD_TEST §9) | M3 perf (§6 rows) | **Owner-only** — the host numbers are closed evidence in §6/§6.1, not restated here; both remaining observations are registered in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md): the Pi 5 run (Pi 5 reference measurement row) and one observed hosted `perf` run (O12 row). No engineering step remains in this row |
| ~~Audio features missed on the 1 CPU cap~~, at fixture scale | M4 exit 1 | **Closed at fixture scale 2026-12-10:** ADR-0012 amended with the measured cost qualified per window at 44.1 kHz (whole-decode 10.28 s/track host / 24.99 s/track capped; the 1–3 s/track budget was never met whole-file and is superseded, not claimed met); loudest-window analysis shipped behind `ANALYSIS_WINDOW_SECONDS` (default 20 s — the longest window measured above exit criterion 1's 13.19 tracks/min under the cap; 22 050 Hz rejected, BPM 74.9 vs 112.0 on the probe); a terminally failed re-analysis clears previous features/source/version (asserted in `apps/worker/src/features/features.test.ts` and `apps/worker/test/integration/features.test.ts`); capped pipeline re-run: 40/40 `done` essentia `+window20s`, 143.8 s first→last `analyzed_at` = **16.27 tracks/min** ≈ 23 400 in 24 h against 19 000 needed (§6.1). Commands: `pnpm bench:analysis` (per-window rates), the capped-sweep method in §6.1 |
| ~~Feature-quality check of the 20 s window covered three tracks only~~ | M4 exit 1 (quality half) | **Closed at a stated sample 2026-12-11:** widened from 3 to 12 real MP3s (11 music + 1 ambient control; selection method, per-track table and commands in §6.1). On the 11 music tracks, median \|ΔBPM\| window-20 vs whole-file is 0.2, 8/11 agree within 1.0 BPM, the largest music disagreement is 2.8 BPM, and the ambient control disagrees by 16.4 BPM; the earlier probe's 54.9 BPM disagreement was not reproduced in this sample. This closes the stated-sample half only — library-wide quality equivalence is not claimed. Commands: `pnpm bench:analysis --source <mp3> --count 1 --window 20` and `--window 300` per track (§6.1) |
| The full 20 000-track capped analysis sweep (≈20 h at the fixture rate of 16.27 tracks/min) was not run; essentia's content-dependent cost on music is now measured on the 12-track sample (§6.1, host-uncapped) but not at 20k scale under the cap (A2) | M4 exit 1 beyond fixture scale | **Open (A2)** — registered in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md) as open, not owner-only: the missing thing is wall-clock time (≈20 h at 16.27 tracks/min), not a credential or device only the owner holds. Missing thing: one completed capped sweep record in §6.1 (achieved rate and ≥95 % coverage from `pnpm seed:real` at `SEED_COUNT=20000` under the `deploy/loadtest` overlay, sweep triggered by a worker restart). Until that record exists the criterion is met on the sine fixture at 40 tracks plus the 12-track quality sample only, and that wording is the same in ROADMAP M4 exit 1. **Still not run as of 2026-12-12:** the ≈20 h wall-clock sweep exceeds any single agent session on this host; recorded blocked on that allocation, not claimed and not owner-only. This branch does not close A2, and no summary of it claims the register is closed while this row is Open: it stays Open in PRODUCT_SPEC §6.1 and ROADMAP M4 exit 1 until the sweep record exists. Commands: `pnpm seed:real`, `pnpm bench:analysis --window 20` |
| Search correctness (expected track in the top 3) is asserted over a 60-track synthetic catalogue for 50 hand-written queries (`apps/api/test/integration/search.test.ts`), and at 20k tracks for the five `bench:load` benchmark queries (0 misses in run7). The latency half was first measured **missed** (run5: p95 990.9 ms), then fixed and re-measured **met** | M3 exit 1 (ROADMAP), both halves | **Closed 2026-12-10:** the per-branch margin caps with deterministic retention landed (exact branch ranked by `ts_rank` inside a lowest-id margin, trigram margins tie-completed by id, final order `score DESC, id ASC` per API.md §6; asserted in `apps/api/test/integration/search.test.ts`), and the capped-stack rerun (LOAD_TEST §8 steps 1–6, then `pnpm exec tsx scripts/load-test.ts --run --browse-under-import`) measured **search p95 63.7 ms over 229 requests** (worst query kind 68.6 ms, 0 empty results, 0 top-3 misses) against the 200 ms target — run7, LOAD_TEST §7.5; run5's 990.9 ms stands there as the pre-fix measurement. The browse-under-import half closed the same day: `--browse-under-import-only` measured **browse p95 23.5 ms over 798 requests** while 200 files imported in 199.7 s (LOAD_TEST §7.7), and 25.0 ms over 801 requests in the combined run7. Commands: `pnpm exec tsx scripts/load-test.ts --run --browse-under-import`, `pnpm exec tsx scripts/load-test.ts --run --browse-under-import-only` |
| ~~No client consumes `GET /server/stats/year-in-review`, and radio starts only from a track although the contract accepts `album` and `artist` seeds (`seedType`)~~ | M3 stats surface and the M4 radio surface (ADR-0012 names any track/artist/album) | **Closed 2026-12-10:** the desktop renders a year-in-review section (Stats page; totals, monthly rows and top tracks, absent for a year with no plays; the server's current year only, no year selector) and starts radio from track, album and artist seeds (track panel, album and artist pages), each behind its capability gate. Evidence on the integrated tree 2026-12-11: `pnpm test:e2e:desktop` **18/18 green in 4.6 min** (album- and artist-radio journeys and both axe scans included, hidden window per ADR-0020); the artist path is covered by `ArtistPage.test.tsx` (4 cases) and `useRadio.test.tsx` (5 cases), re-run green 2026-12-11, scoped coverage 87.01 % / 100 % lines. That e2e run predates the accessibility-manual spec (§2: the tree now carries 19 tests, re-counted from the specs, not re-run) | Commands: `pnpm test:e2e:desktop`, `npx vitest run apps/desktop/src/renderer/src/pages/ArtistPage.test.tsx apps/desktop/src/renderer/src/hooks/useRadio.test.tsx` |
| ~~`search_doc` writers unasserted~~ | M1 "every route has an integration test" for `GET /search` | **Closed 2026-12-10:** `apps/api/test/integration/search-doc.test.ts` (2 cases) uploads `08-accented.mp3` (`Jóga / Björk / Homogenic`) through the real pipeline and asserts the stored lexemes are `joga`/`bjork`/`homogenic` with no accented survivor, then `PATCH`es the row and asserts the vector was recomputed. Evidence: re-run green 2026-12-11. Command: `npx vitest run apps/api/test/integration/search-doc.test.ts`. The `0006_search_tuning.sql` backfill on rows written before the writer change is verified by that migration's SQL alone; testing it would need a frozen pre-0006 fixture, which the repo does not keep |
| ~~Recommendations never evaluated against held-out play history~~, at fixture scale on synthetic history | M4 exit 4 | **Closed at fixture scale 2026-12-10:** `scripts/bench-recommendations.ts` (`pnpm bench:recommendations`) calls the shipped `mostPlayedTrackIds` directly as of the week-8 boundary over training plays only and measures it against the following held-out week — **70.0 % completed-only (14/20; any-play also 14/20) against the 30 % target** (687 training plays / 171 distinct tracks, 90 held-out plays / 57 distinct, 51 completed-only distinct; 21.3 % completed / 23.8 % any-play random baseline; completed-only 45.0–65.0 % across seeds 1, 7, 42, 123, 20261211; §6.2). The exact 14/20 and `>= TARGET_SHARE` are asserted by `apps/api/test/integration/recommendation-bench.test.ts`. Command: `pnpm bench:recommendations` |
| The held-out recommendation evaluation has never run against real `play_events`: no real listening history exists on the measuring host, so 70.0 % describes the shipped ranking on generated listening, not on the owner's (§6.2) | M4 exit 4 beyond fixture scale | **Owner-only** — see the single register row in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md). Missing thing: a copy of real `play_events` to run the same boundary evaluation against |
| TESTING §8's CI job table omitted the `publish-image` job that `ci.yml` and CI_CD §4 both carry (multi-arch build, SBOM, provenance, cosign, Trivy-on-digest) (A14) | §8 gate list | **Closed 2026-12-12 (A14).** Evidence: the `publish-image` row sits in §8 after `image`, matching CI_CD §4/§7. Command: `grep -n "^  [a-z][a-z-]*:" .github/workflows/ci.yml` (verify, contract-breaking, image, publish-image, desktop-e2e, desktop-package, release) |
| `perf` workflow gate scope (A20) | M3 perf (§6, §8) | **Closed 2026-12-12 (A20).** Evidence: `LOADTEST_FAIL_ON_MISS=1` scoped to the run step only (seed step split out, no flag), and `perf-report.json` uploaded via `actions/upload-artifact` with `if: always()`. Deliberate-miss re-recorded on the fixed shape 2026-12-12: run step with the flag exits 1 (`MISS: Browse p95 < 250 ms while 50 files are importing … 4/50 files imported`). The Pi 5 / hosted-observation halves stay in the Owner-only perf row above. Commands: `pnpm bench:load -- --seed`, `pnpm bench:load -- --run` with `LOADTEST_FAIL_ON_MISS=1` |
| Nightly published-image compose smoke (A21, local half) | §8 nightly row | **Closed (local half) 2026-12-12 (A21).** Evidence: the `e2e-nightly.yml` `compose-smoke` sequence run locally against a locally built `berrydisco:current` image on the shipped compose file — `/health/ready` ready with the login token, `scripts/seed-fixtures.ts` imported the three fixtures, `Range: bytes=0-1023` answered **206**. Pulling the published `sha-<short>` image needs the public package (O9) and observing the hosted job is the Owner-only O12 row. Commands: that sequence in `e2e-nightly.yml` (`compose-smoke`) |
| Docs job rendering/links have no recorded green run on this tree: `docs.yml` runs `check-docs`, `check-mermaid --render` (pinned `mmdc`) and lychee, but no run record with counts exists here (A22) | §8 docs row | **Closed (local half) 2026-12-12 (A22).** Evidence: `node scripts/check-mermaid.mjs --render` → `Mermaid rendering passed: 8 block(s) rendered with @mermaid-js/mermaid-cli@11.12.0`, exit 0; `pnpm docs:check` is step 1 of `pnpm verify`. The hosted `docs` workflow run remains unobserved — that half is the Owner-only O12 row, not this one. Commands: `node scripts/check-mermaid.mjs --render`, `pnpm docs:check` |
| Trivy in the build path, hosted observation (A24) | §8/§2 supply-chain rows | **Owner-only (A24 → O12).** The missing thing is one observed hosted run of the `image` job and one `publish-image` run on a tag — a hosted-runner observation this host cannot produce, registered as O12 in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md). The local 55→0 evidence stands where it belongs ([SECURITY §9](../SECURITY.md)); the scan itself already exists in `ci.yml` |
| PUID/PGID mismatch and matched-uid operation are proven only against a scratch local data directory; the owner's production data directory has not had the mismatch/restart run (A25) | DEPLOYMENT §11/§12.3 | **Owner-only (A25)** — see the single register row in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md) and the owning record in [DEPLOYMENT §12.3](../ops/DEPLOYMENT.md). Missing thing: on the owner's host, the operator-default mismatch (`1000:1000` data dir, container `1001:1001` → `EACCES` at boot) and the matched-uid upload + api/worker restart + `GET /tracks/{id}` 200, against the production data directory. The 2026-12-11 scratch-local run (DEPLOYMENT §12.3) is the local half only, not this row's closure |
| Image-level upgrade across `BERRYDISCO_TAG` versions (A26) | ROADMAP M2 exit 5 | **Closed (local + nightly job) 2026-12-12 (A26).** Evidence: `scripts/upgrade-smoke.sh --image 0.1.0 0.1.1` run locally green — old image boot, 3 fixtures + playlist imported, in-place upgrade to the next tag, ids unchanged, migrations 5 → 11 applied once and stable across an api restart, `Range` 206. A nightly `upgrade-smoke` job in `e2e-nightly.yml` runs the same command across the latest two tags **from the workflow's own checkout** (the job no longer checks out `$TO` first: the `--image` mode does not exist in the v0.1.0/v0.1.1 tag trees, and the script builds the from-image from a `v$FROM` worktree; the exact job body — derive the two latest tags, run the script — was re-run on this host 2026-12-12 and exited 0 with the same OK line). The hosted observation of that job is the owner-only O12 row; the dogfood-copy and O3 remainders are owner-only (§12.8). Registered in [DEPLOYMENT §12.8](../ops/DEPLOYMENT.md). Command: `bash scripts/upgrade-smoke.sh --image 0.1.0 0.1.1` |
| restic `sftp:` backup/restore is proven only against a containerised scratch SFTP server; no restore against the owner's backup target has reproduced a track with matching sha256 (A27) | DEPLOYMENT §12.5 | **Owner-only (A27)** — see the single register row in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md) and the owning record in [DEPLOYMENT §12.5](../ops/DEPLOYMENT.md). Missing thing: one `deploy/backup.sh` run against the owner's `sftp:` repository (init/backup/`check`) plus a restore of the library snapshot whose sha256 matches the backed-up track. The 2026-12-11 scratch run (DEPLOYMENT §12.3/§12.5) is the local half only |
| Load-test overlay trap row does not name its remedy file: DEPLOYMENT §11's internal-network row pointed at LOAD_TEST §7.3 without naming `deploy/loadtest/docker-compose.load.yml`, and §7.3 did not point back (A28) | M3 perf (§6) | **Closed 2026-12-12 (A28).** Evidence: `grep -n "docker-compose.load.yml" docs/ops/DEPLOYMENT.md docs/qa/LOAD_TEST.md` shows the named override file in the §11 row and the back-pointer in §7.3; production compose unchanged deliberately. Commands: that grep, `pnpm docs:check` |
| Live Soulseek network verification (A29) | Soulseek AC-31–AC-34 (post-M4, opt-in, ADR-0031) | **Owner-only (A29)** — see the single register row in [PRODUCT_SPEC §6.1](../product/PRODUCT_SPEC.md). Missing thing: one real search plus one completed download and import through the `soulseek` compose profile on the owner's host with the owner's Soulseek account (credentials never enter the repository). A 2026-12-31 dev-host run with a throwaway Soulseek account and a local slskd container verified real search, download and import end to end, and found two live-only defects fixed in the branch (`searchTimeout` sent in seconds instead of milliseconds; a 409 duplicate enqueue that failed the row before the transfer became visible). The compose-profile/owner-account half of A29 stays open. CI covers the full flow against an injected fake companion (`apps/api/test/integration/soulseek.test.ts`, `apps/worker/test/integration/soulseek.test.ts`) and never touches the real network; do not claim the live half from those tests |
| 2026-12-20 audit (17 findings: 6 persistence, 6 documentation, 5 architecture; 1 refuted) | this register, §2, §4.2, §11.1 | **Closed 2026-12-20:** each finding was confirmed by three adversarial refuters and by a guard test that failed on `48ac86b` and passes on the fix; the evidence, the reproduction commands and the resolution of all 17 are in [`AUDIT_2026_12_20.md`](AUDIT_2026_12_20.md). New guards: `packages/db/src/track-features-constraints.test.ts`, `packages/contracts/src/contracts.test.ts`, `apps/api/test/security/http-limits.test.ts` and `scripts/docs-truth-audit-{db,drift,limits,observability}.test.ts`; extended: `apps/api/test/security/idempotency.test.ts`, `apps/api/test/security/rate-limits.test.ts`, `apps/api/test/integration/uploads-edge.test.ts`, `apps/desktop/src/main/api-paths.test.ts`, `apps/desktop/src/main/upload-engine.test.ts`, `packages/db/src/sort-indexes.test.ts`. Suite: 102 files / 879 cases green |

# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning:
[Semantic Versioning](https://semver.org/spec/v2.0.0.html), with `0.x` versions treated as
unstable snapshots until the M2 exit criteria in [`docs/product/ROADMAP.md`](docs/product/ROADMAP.md)
are met (first `1.0.0`).

## [Unreleased]

### Added

- **The desktop playback/recommendation slice and the Android playback/offline/recommendation
  slice are integrated into one tree.** The merge resolutions keep both sides' behaviour: the
  `contract:lint` step in the `verify` chain alongside the current suite counts, the Android
  player's download-aware stream resolver together with its cross-device resume lookup, both
  Settings rows (pending playlist edits and the capability-gated Stats/Downloads entries), the
  merged `en.json` (twelve namespaces, 189 leaves), the desktop's capability-gated Search, Stats,
  Organise and Recommendations surfaces, and both players' shuffle/repeat, cross-device resume
  and recommendation surfaces. The desktop branch's migration renumbering (0006 → 0007/0008) is
  not taken: `schema_migrations` keys rows by filename, so the files keep the names an applied
  database already knows (`0006_playback_position.sql`, `0006_search_tuning.sql`,
  `0006_track_features.sql`, the last with the retryable-failure semantics the integrated worker
  implements) and no instance re-runs a migration under a new name. Generated contract types are regenerated from
  the merged `openapi.yaml`. No physical-device or signing claim is made: Android on a physical
  device and macOS/Windows signing/notarisation remain owner-deferred (TESTING §12.1).

- **The Android client ships M3 playback and M4 recommendations: shuffle and repeat, resume from
  another device, an offline playlist queue, and the three recommendation surfaces.**
  - *Shuffle and repeat.* `PlayerState` carries a play order over the queue's indexes: the identity
    permutation or a seeded Fisher-Yates permutation with the playing row pinned first
    (`domain/playOrder.ts`). Next and Previous walk that order, so Previous after a shuffle plays
    the row the user actually heard; removing a track remaps the order instead of reshuffling the
    rest; repeat is `off`, `all` (wraps the order) or `one` (replays the row that ended without
    reloading it). Both controls are real now, with state in the accessible name and
    `aria-selected`, never in colour alone (`DESIGN.md` §5.6).
  - *Multi-device resume.* Every telemetry record carries `positionMs`, and the player asks
    `GET /server/playback?trackId=` after playback starts. `domain/resume.ts` keeps the answer
    honest: this device's own rows and finished listens are ignored, and only a position past five
    seconds and before 95 % of the track is offered. The offer is one button above the seek
    (`Continue from 3:03`) that seeks when pressed; nothing blocks audio and nothing is a dialog.
  - *Offline playlist queue.* The four playlist writes that return no body (reorder, add, remove,
    delete) queue in the app's one SQLite database (`playlist_mutations`, schema version 2, next to
    `upload_tasks`), one `Idempotency-Key` per batch stored with the rows, and replay once at launch
    and on every foreground against `POST /playlists/mutations`. Rows are discarded only on a 200,
    so a lost response replays the same bytes and the server answers with its stored result: a
    second attempt cannot duplicate a reorder, an add or a delete. A create and a rename stay
    online-only, because a create has no server id yet and a rename returns the playlist the screen
    renders. Settings → Diagnostics shows `Pending edits` while the queue is not empty.
  - *Recommendations.* A `For you` chip on the Library tab lists Forgotten favourites and Discovery,
    and a track's detail screen starts radio from that row. Every row shows its reason as a badge
    (`Similar`, `You play`, `Rediscover`) — a name, not a sentence — and plays its own list.
    Unknown reasons from a newer server keep their row. The ranking is the API's (metadata plus play
    history); no surface reads `track_features` yet.
  - *Verification, and its limits.* Jest covers the order arithmetic, the resume rule, the batch
    key and the replay (including a lost response and a duplicate delivery), the repository paths
    and both screens, and the design gate renders the two new surfaces at 390 × 844. **Not proven:
    anything on a physical Android device.** The owner deferred device testing on 2026-12-10, so
    the queue's SQLite statements, a replay from a phone and the resume offer on a real device are
    unproven; the 30-day dogfood does not cover them. No lyrics work was done: the now-playing tab
    keeps its `Arrives in M4` placeholder, which is where `DESIGN.md` §11.5 and the M4 scope leave it.
- **The Android client ships the M3 surfaces: search, stats and offline downloads.**
  `SearchPlaceholderScreen` is gone; the Search tab is a real field against `GET /search`,
  grouped by entity, normalised the way the server normalises it, silent under two characters,
  and gated on the `search` capability — a server that lacks it shows `Search unavailable` and
  opens no field. A new `/stats` screen renders the three `stats.detail` rankings as independent
  sections (own skeleton, own one-line failure with Retry, `Not enough plays yet` under the
  design's thirty plays) and is gated on `stats.detail`; it is reached from a Settings row, as is
  the new offline manager. Offline audio is the `queued|downloading|ready|failed` machine of
  ADR-0007 implemented for real: explicit `Keep offline` on an album, one serial attempt at a
  time, a failure recorded as a row with a retry, least-recently-used eviction with the playing
  track pinned, a `download_tracks` SQLite table, and a player resolver that prefers a `ready`
  local file over the stream — so a downloaded album plays with the server stopped, its metadata
  marked stale and no track it never had. Jest covers the machine, the eviction order, the
  offline album projection and the server-stopped playback through the engine over an in-memory
  store; the Android device behaviour (real `expo-sqlite`, real document-directory writes) stays
  **unproven** and deferred by the owner (2026-12-10, `docs/qa/TESTING.md` §8.2). The design gate
  grew three states (a real search query, the capability gate, the stats rankings and the empty
  offline manager) and its mock now advertises the real capability strings.

- **Desktop gained the M3 search, stats and organise surfaces.** Search is a capability-gated
  route (`search` / `features.search`) with grouped track, album and artist results from
  `GET /search`; Stats is gated on `stats.detail` and renders the per-track, per-album and
  per-artist play aggregates; Organise library (Settings → Library, gated on `library.organise`)
  shows the dry-run `from` → `to` diff and applies only from a typed `ORGANISE` confirmation —
  the plan alone moves nothing. All three are TanStack Query reads (no `useEffect` fetching) over
  the existing token-only styles, and `search-stats-organise.spec.ts` covers the journeys end to
  end against the packaged app, including a file that moves only after the typed word. The desktop
  i18n table follow-up is not in this change: renderer copy still lives in components and pure
  `lib/` modules, as before.
- **Desktop playback modes, cross-device resume and recommendation surfaces.** The player bar's
  shuffle and repeat controls are live: shuffle is a permutation of queue slots with the current
  track first (previous walks it backwards; adds, play-next, removals and reorders remap it),
  repeat cycles off → all → one (repeat-one restarts at a natural end; manual next still
  advances), and telemetry now reports `positionMs`. When the server advertises
  `playback.resume`, another device's mid-track stop is offered once per session as a
  persistent toast (never a modal) and resumes through a pending seek. The capability-gated Recommendations screen lists
  forgotten favourites and the discovery mix with each row's server `reason` visible, the track
  panel gains `Play radio` seeded by that track, and the queue keeps the reason while a radio
  queue plays. Settings → Updates shows the auto-update phase main pushes over
  `berry:auto-update:changed` (no signing change: macOS/Windows signing stays deferred by the
  owner, 2026-12-10, and no physical-device or signed-build run is claimed). Semantics are covered
  by `store/player.test.ts`, `lib/resume.test.ts` and `lib/recommendations.test.ts`; bandwidth
  cap was not built — no server setting backs it.
- **`GET /search` is implemented, ranked and typo-tolerant.** The operation was reserved in the
  v1 contract since M0; it now ships, and `/server/info` advertises the `search` capability with
  `features.search: true`. Results stay grouped by entity, each group capped by `limit` (1–50,
  default 10), and ranked in Postgres by `tsvector` over title/album/artist names, accent-folded
  with `unaccent`, plus `pg_trgm` similarity for misspellings — no external search engine. The
  contract change is additive: the response gains `nextCursors` (one opaque cursor per requested
  group) and the request gains `cursor`, which is only valid together with a single `types` value
  because a cursor is a position in that group's ranking. Migration `0006_search_tuning.sql` adds
  the two trigram indexes the fuzzy branches need (`albums.title_key`, `artists.name_key`) and
  backfills `tracks.search_doc` with `unaccent`, which the import and tag-edit writers now apply
  as well. `apps/api/test/integration/search.test.ts` asserts the M3 acceptance case (expected
  track in the top 3 for 50 hand-written queries) plus auth, validation, cursor and capability
  behaviour.
- **Listening stats and multi-device resume are served by the API** (capabilities `stats.detail`
  and `playback.resume`; `features.statsDetail` / `features.multiDeviceResume` now `true`).
  `GET /server/stats/tracks`, `/albums` and `/artists` rank aggregates derived from `play_events`
  at read time (`playCount`, `lastPlayedAt`, `totalMsPlayed`, `completedCount`) over an optional
  `[from, to)` window; `GET /server/stats/year-in-review` returns one UTC calendar year's totals,
  monthly buckets and top tracks. The artist identity is the credited performer with the
  album-artist fallback, matching `Track.artists`. `GET /server/playback` returns the latest
  event per `(deviceId, trackId)` pair, so a client on another device can resume where playback
  stopped; clients report the playhead as the additive `positionMs` field on
  `POST /playback/events` (migration `0006` adds the nullable `play_events.position_ms` column,
  and older events resume at `msPlayed`).
- **`organise library` is an explicit, two-step action.** `GET /library/organise/plan` returns the
  rename diff into the canonical `{AlbumArtist}/{Album}/{NN} {Title}.{ext}` tree without touching
  anything, with `from`/`to` per track and a `collision` when a ` (2)` suffix was needed; names are
  compared case-insensitively over the whole path because SMB, NTFS and default APFS volumes fold
  case. `POST /library/organise/apply` requires `{"confirm": true}`, answers `202` and enqueues a new
  `library.organise` pg-boss queue, so the worker — not the request — does the renaming and updates
  `tracks.file_path`; the destination is reserved with an exclusive create, so a sibling the index
  does not know about is never overwritten. Import and organise now share one definition of the
  canonical path (`packages/fs/src/organise.ts`), and the dry-run is deterministic and covered by a
  unit test; apply is covered end to end on a 300-track fixture. The 20k-track wall clock is not
  measured, and no client exposes the action yet (ADR-0005, API.md §8.3).
- **Prometheus `/metrics`, off by default and never anonymous.** With `METRICS_ENABLED=true` the
  API serves the families in `docs/ops/OBSERVABILITY.md` §6 in text format; `METRICS_TOKEN`
  (≥ 32 bytes) is mandatory and the server refuses to boot without it, so an enabled endpoint is
  never open. While the flag is off the route is not registered at all. HTTP request count,
  duration histogram and response bytes are recorded per templated route (never a raw path), plus
  stream Range/byte counters, `import_jobs` status counts, queue depth, library size, inbox bytes,
  this process's pool connections and the readiness gauge. `/metrics` is an ops surface, not part
  of the JSON contract in `openapi.yaml`.
- **The server can replay an offline playlist queue exactly once.** `POST /playlists/mutations`
  (API §8.3, capability `playlists.mutations.replay`) takes 1–100 queued playlist edits
  (`create_playlist`, `patch_playlist`, `add_items`, `replace_items`, `remove_item`,
  `delete_playlist`) and applies them in request order inside one transaction under one
  required `Idempotency-Key`: a duplicate delivery returns the stored response with
  `Idempotent-Replay: true` and changes nothing, a failed operation rolls the whole batch
  back, and a create may carry a client-generated `clientId` that later operations in the
  batch reference until the server id comes back in the result. This is the server side of
  ADR-0007's M3 queue; the Android client sends batches from 2026-12-10 (see below), and replay
  from a physical Android device is deferred by the owner (2026-12-10) and not claimed as tested.
  Proven by `apps/api/test/integration/playlist-mutations.test.ts` (9 cases, including concurrent
  duplicate delivery).
- **The transcode cache is implemented: ALAC, APE, WMA and DSD play when `TRANSCODE_ENABLED` is
  on.** A new pg-boss queue, `media.derivative`, is drained by the worker at one job in flight; it
  spawns `ffmpeg` (bundled in the image, `MEDIA_THREADS` threads) and writes
  `derived/transcode/{sha256}/aac-160.m4a`, the content-addressed path ADR-0005 reserved. The API
  serves that file from `GET /tracks/{id}/stream` (and `HEAD`) with the existing Range/ETag/416
  machinery, adds `X-Berry-Audio-Source` and `X-Berry-Transcode-Profile`, and enqueues the job with
  a pg-boss singleton key when a play finds no derivative, so the play itself never waits for an
  encoder. `GET /tracks/{id}/download` keeps returning the original. The cache is capped by
  `TRANSCODE_CACHE_MAX_MB` (default 4096) with least-recently-used eviction by mtime; `library.gc`
  reaps derivatives whose digest no track owns. Tests cover the job, the cache hit (ffmpeg not
  invoked twice), LRU eviction and the HTTP behaviour end to end (ADR-0021, TESTING §3.7).
- **M4 audio analysis: `track_features` backfilled by the worker.** Migration
  `0006_track_features.sql` adds one
  row per analysed track (bpm, key/scale, energy, valence, loudness, danceability, a 512-dim
  embedding as `double precision[]` — the shipped Postgres images carry no pgvector). The new
  low-priority `features.analyze` queue (`apps/worker/src/features/`) decodes each track with
  ffmpeg and computes features with essentia.js (WASM, external to the production bundle so
  its `.wasm` stays resolvable); when the WASM analyser cannot run, deterministic signal
  estimators produce the row instead, recorded as `signal-fallback` — never as essentia.
  Valence is BerryDisco's documented heuristic in both paths (essentia core has no valence
  algorithm). The backfill is resumable: only terminal rows are stored, the sweep re-sends
  tracks without a `done` row, and a restart recomputes none of them. Progress is visible in
  `GET /server/stats` (`featuresAnalyzedCount`, `featuresPendingCount`,
  `featuresFailedCount`). The runtime image now ships ffmpeg, which M4 decoding requires.
- **Recommendations exist, and every row explains itself.** M4's three surfaces are served from
  the track index and play history with no new table, no model and no external service:
  `GET /recommendations/radio?seedType=track|album|artist&seedId=…` returns 20 rows by default,
  never the track seed (an album or artist seed is a similarity source, not a ban), ordering
  metadata similarity (album, album artist, genre, year ±10) before the recency-weighted play
  score and then untouched tracks; `GET /recommendations/forgotten` lists tracks played at least
  once and silent for 30 days, most-played first; `GET /recommendations/discovery` lists
  never-played tracks nearest the account's most-played genres and album artists. Each row carries
  `reason` (`similar_to`, `because_you_play`, `rediscover`), the order is deterministic, and
  `GET /server/info` now advertises the `recommendations` capability and
  `features.recommendations: true`. Cold start degrades honestly: with no play history radio
  fills from metadata and labels the fill `rediscover`, Discovery returns the newest never-played
  tracks, and Forgotten favourites is empty. In an empty library Forgotten favourites and
  Discovery answer `200 {items: []}`; radio answers `404` instead, because its seed id is required
  input and an empty library contains no seed to name (API.md §15).
  Contract-first: the three paths and the `RecommendationList`/`RecommendationItem` schemas went
  into `docs/api/openapi.yaml` before the Zod query schemas and the generated types (API.md §15,
  ARCHITECTURE §6/§7). Audio-feature similarity (ADR-0012 signal 1) is not populated yet, so
  `similar_to` means metadata resemblance, not "sounds like".
- **The planned contract and coverage gates now run.** `parseRange` moves from an unexported
  inline function in the stream route to `apps/api/src/lib/ranges.ts` — the module ADR-0010
  names at 100% — with unit tests for the malformed, open-ended, multi-range, suffix and
  unsatisfiable cases, and the file is gated at 100% on every coverage axis (measured
  2026-12-10; `domain/` branches at 64.81% remain the one documented ADR-0010 deviation, and
  the global floors were re-measured to 48/71/74/48). `pnpm contract:lint` (Redocly, new
  `redocly.yaml`) runs inside `pnpm verify` and caught two stale spots in the contract
  document on its first run — the license object now carries the AGPL-3.0-only SPDX
  identifier ADR-0013 accepted, and the `ImportIds` example conforms to its array schema
  (generated types regenerated). Breaking changes against the PR base are checked by a new
  `contract-breaking` CI job (pinned, checksum-verified oasdiff 1.42.0 via
  `scripts/check-contract-breaking.sh`; exercised 2026-12-10 with a deliberate breaking
  change on a scratch copy, which it caught). A separate weekly `audit` workflow runs
  `pnpm audit` over both workspaces, non-blocking while findings are non-zero (36 measured
  2026-12-10). Schemathesis and a Trivy CI step stay deferred, with the reasons recorded in
  TESTING §5 and CI_CD §4.1/§7.

### Fixed

- **M4 track-features review corrections.** The `featuresPendingCount` description in
  `openapi.yaml` is now quoted (the unquoted comma split the flow mapping and dropped the
  pending/failed formula from the contract and both generated artefacts) and the
  `GET /server/stats` response example carries the three counters. Stats now count only
  terminal failures (`failed` with `attempts >= 3`) as `featuresFailedCount`; a retryable
  `failed` row counts as pending, matching the sweep. Analysis decoding uses the validated
  `FFMPEG_PATH`/`config.ffmpegPath` instead of an undocumented `BERRYDISCO_FFMPEG` env var.
  The backfill sweep pages until the backlog is enqueued (bounded at 10,000 jobs per run)
  instead of 500 tracks per 6-hourly GC. ADR-0012 records the `double precision[]`
  embedding decision in place of pgvector.
- **Both clients can delete tracks, and the delete now deletes the audio file.** The route has
  existed since M1 (`DELETE /tracks/{trackId}`) and no client ever called it, so the only way to
  remove a mis-tagged import was `curl`. This adds `POST /tracks/delete` — one request per
  selection, up to 200 ids, `{trackIds, deleteFiles}` in and `{deleted, missing, deleteFiles}`
  out, idempotent by key, with ids the server no longer had reported in `missing` instead of a
  404 (ADR-0019, API.md §8.2) — and the UI that uses it. Desktop: a `Remove from library` row
  action, a track-detail button, `Ctrl/Cmd+click` selection with `Ctrl/Cmd+A`, and `Delete` for
  the selection, all behind one confirm dialog. Android: the track detail screen gets the action
  and rows get a long-press sheet. `deleteFiles` defaults to `true` and requires typing `DELETE`;
  keeping the file is the alternative in the same dialog. The player queue drops deleted tracks on
  both clients, and stops when the playhead itself is deleted.
- **The desktop client now consumes its update feed.** `electron-updater` (^6.8.11) and the
  main-process wiring (`src/main/auto-update.ts`, ADR-0022): `autoDownload` and
  `autoInstallOnAppQuit` on, a check on launch and every 6 h, `allowPrerelease` only for
  `-rc.` builds, the resolved feed URL logged on every check. Builds are still unsigned
  (macOS/Windows signing deferred by the owner, 2026-12-10), so a downloaded update installs
  only after an explicit unsigned-build dialog — declining it also disarms install-on-quit, so
  nothing installs silently. The 6 h scheduling, prerelease gating, feed logging and dialog
  policy are unit-tested against a fake updater (15 cases); no real-install execution is
  claimed, and the rollback procedure is documented but unexecuted in `docs/ops/RUNBOOK.md` §15
  until signing exists. The feed itself has been published since v0.1.1 (CI_CD §8.2).
- **The desktop journeys now fail on an accessibility regression.** `@axe-core/playwright` scans
  fourteen stable states (connect, library, the upload drawer, the player before and after a seek,
  the playback-modes player, the offline library, track details, the remove dialog, search results,
  the stats lists, the organise plan and dialog, and the connect screen again under the shipped
  CSP) with `wcag2a`, `wcag2aa` and `wcag21aa`; critical and serious violations fail the test and
  moderate ones are attached to the report as `axe:advisory` annotations
  (`apps/desktop/e2e/support/axe.ts`, TESTING §10). The first run found one serious violation —
  `aria-prohibited-attr` on the playing mark, a generic span that a label may not name — fixed by
  giving it `role="img"` in `TrackTable.tsx` and `QueuePanel.tsx`. axe runs in legacy mode because
  Playwright's Electron context cannot open the blank page `axe.finishRun` needs, and legacy mode
  loses only cross-origin frame analysis, of which the renderer has none.
- **The IPC surface has a contract test.** `apps/desktop/src/main/ipc.test.ts` keeps Electron out of
  it — a fake IpcMain captures `.handle` and refuses a duplicate channel, and the real preload
  module is imported — and asserts that all 18 request/response channels are registered once and
  reached through the bridge (counted per channel: `uploads.list()` and `uploads.snapshot()` share
  `uploadList`, every other method invokes one channel once), that the preload subscribes to
  exactly the three main → renderer channels,
  that an untrusted sender is refused on every channel before parsing, that an invalid payload is
  `invalid_request` (or, for `telemetry.enqueue`, a rejected invoke), and that `apiRequest` refuses
  a path the document does not define and forwards the idempotency key (TESTING §7.2).
- **Four committed visual baselines, opt-in.** `apps/desktop/e2e/specs/visual.spec.ts` resets the
  library to three fixtures and captures `library` and `upload-drawer` at 1280 × 800 and 1440 × 900
  with animations disabled; `pnpm test:e2e:visual` runs it as its own Playwright project. It stays
  out of `pnpm test:e2e:desktop` for two measured reasons: the hidden-window seam never composites,
  so a screenshot needs a visible window, and the renderer ships no font files, so text follows the
  host's fontconfig and a baseline is valid only on the image that produced it (TESTING §7.3).

### Changed

- **The transcode cache is off by default, so v1 behaviour does not move.** With
  `TRANSCODE_ENABLED=false` (the default) AC-21's import rejection stands for ALAC, APE, WMA and
  DSD, and `/server/info` advertises neither `transcode.cache` nor the extra extensions. Turning it
  on adds `wma`, `ape` and `dsf` to `limits.allowedCodecs` and `features.transcodeCache`, and the
  rejection message now names the switch instead of saying transcoding "arrives in M4". The
  runtime image installs `ffmpeg`; `.env.example`, `DEPLOYMENT.md` §5/§7, `ARCHITECTURE.md`
  §5.2/§5.4/§6/§10, `API.md` §7.3/§8/§9/§13 and `openapi.yaml` describe the switch. Derivative
  playback on a physical Android device is **not** verified: the owner deferred physical-device
  testing on 2026-12-10, and the evidence here is HTTP plus desktop-side byte checks. The client
  pickers do not offer `.wma`, `.ape` or `.dsf` yet (their codec tables map neither id); `.m4a`
  (ALAC) is selectable today, and the mapping is named as client follow-up in ADR-0021.

- **The desktop E2E suite runs without a window on the machine running it.** The sixteen tests
  still launch the packaged binary, but the launcher now passes
  `BERRYDISCO_E2E_WINDOW=hidden`, the main process skips `show()` for that run and disables
  background throttling so the media and slider tests keep decoding; `wmctrl -l` stays empty on a
  workstation and CI keeps `xvfb-run -a` (ADR-0020, TESTING §7.3).
  `BERRYDISCO_E2E_WINDOW=visible` restores a window for debugging.
- **The desktop delete dialog is covered end to end.** `apps/desktop/e2e/specs/delete.spec.ts`
  runs the three paths of AC-30 against the packaged app: the row action with the files deleted
  (the confirm button disabled until `DELETE` is typed, then the row, `GET /tracks/{id}` and the
  file on disk all gone), `deleteFiles` switched off (the row leaves the index, the bytes stay,
  and a `pnpm cli rescan` indexes them again under a new id), and a `Ctrl+click` selection of two
  rows pressed `Delete` (one batch, both ids 404, both files gone). The suite is now sixteen tests
  in ten spec files; `waitForImport` treats `partial` as terminal, which the contract already said it
  was, and the fixtures the journey imports avoid the ones the upload scenario owns (TESTING
  §7.3).
- **`design/DESIGN.md` §6.4 and §7.1 now say what the product does**: track removal deletes the
  file by default behind a typed confirmation, instead of "remove from the index, bytes stay"
  deferred to M3. `PRODUCT_SPEC` AC-29 keeps its cascade promise and gains AC-30 for the client
  path.

### Fixed

- **M4 track-features review corrections.** The `featuresPendingCount` description in
  `openapi.yaml` is now quoted (the unquoted comma split the flow mapping and dropped the
  pending/failed formula from the contract and both generated artefacts) and the
  `GET /server/stats` response example carries the three counters. Stats now count only
  terminal failures (`failed` with `attempts >= 3`) as `featuresFailedCount`; a retryable
  `failed` row counts as pending, matching the sweep. Analysis decoding uses the validated
  `FFMPEG_PATH`/`config.ffmpegPath` instead of an undocumented `BERRYDISCO_FFMPEG` env var.
  The backfill sweep pages until the backlog is enqueued (bounded at 10,000 jobs per run)
  instead of 500 tracks per 6-hourly GC. ADR-0012 records the `double precision[]`
  embedding decision in place of pgvector.
- **A grouped `GET /search` page can be continued, which is what the contract always said.**
  The cursor fingerprint hashed the whole `types` set of the request, so a token issued by a
  default grouped request (`types` = all three groups, the only shape a first page has) was never
  accepted by the documented continuation (`types=tracks&cursor=…`, API.md §6
  and `SearchCursors` in `openapi.yaml`): every grouped page failed `decodeCursor` with 400
  `cursor_query_mismatch`, and the paging test passed only because it started from a
  single-group request. The fingerprint is now `{q, limit, page}` — the group the cursor belongs
  to, not the set it was issued under — with `page` still rejecting a token used for another
  group, and a limit or query change still returning `cursor_query_mismatch`.
  `apps/api/test/integration/search.test.ts` takes `nextCursors.tracks` from a grouped
  `?q=…&limit=1` response and pages with `types=tracks&cursor=…` to completion, asserting no
  repeats. Non-normative `ServerInfo`/`ServerFeatures` examples in `openapi.yaml` also stop
  advertising `features.search: false` and the pre-search capability list.
- **The organise planner stays inside the suffix range the contract declares.** The loop in
  `packages/fs/src/organise.ts` treated `MAX_ORGANISE_SUFFIX` as inclusive, so a destination whose
  ` (2)`..` (50)` names were all taken emitted ` (51)` with `collision.suffix: 51` — a plan the
  `OrganiseCollision` schema rejects (`minimum: 2`, `maximum: 50`), instead of reporting the track
  as `blocked`. The bound is now exclusive, the last legal suffix is ` (50)`, and the boundary is
  tested in both directions (` (2)`..` (49)` occupied → ` (50)`; ` (2)`..` (50)` occupied →
  `blocked: 1`), so the previous
  test that occupied up to ` (51)` cannot mask the off-by-one again. `openapi.yaml` and `API.md`
  §8.3 now say ` (50)` rather than "up to 50 attempts".
- **Ten flow-mapping descriptions in `openapi.yaml` are quoted, so they stop creating phantom
  properties.** An unquoted flow mapping (`{type: integer, description: Entries in the plan,
  before limit truncation.}`) ends its value at the first comma, so YAML read the rest as a
  new key: `OrganisePlan.summary.moves` carried a property literally named
  `before limit truncation.`, and the five `playlistId` variants in `PlaylistMutation*`,
  `OrganiseApplyAccepted.jobId`, `ServerFeatures.transcodeCache`, `ServerStats.featuresPendingCount`
  and `YearInReviewStats.uniqueArtistCount` lost their descriptions the same way. `pnpm
  contract:lint` reported all ten as `struct` errors and exited 1, so `pnpm verify` was red on
  this branch before the change. The descriptions are now double-quoted, which is the only edit:
  no schema, route or example semantics changed, and the regenerated types
  (`openapi.d.ts`, `schema.g.ts`) drop the phantom keys and carry the full sentences as doc
  comments. Two obsolete examples were corrected in the same pass, both of which lint flagged:
  `GET /server/stats` now shows the three `features*` counters the schema requires (and they sum
  with `trackCount`), and `GET /server/stats/year-in-review` shows the twelve `byMonth` buckets
  `minItems: 12` requires, their `playCount` summing to the example's `playCount` and their
  `totalMsPlayed` to its `totalMsPlayed`. `pnpm contract:lint` exits 0 with the single deliberate
  `no-server-example-com` warning the config documents.
- **The contract's own examples agreed with the code again.** `GET /server/info`'s response
  example in `docs/api/openapi.yaml` still advertised `recommendations: false` and a
  `capabilities` list without `recommendations`, while the `ServerFeatures`/`ServerInfo` schema
  examples in the same document, `apps/api/src/routes/server.ts` and
  `packages/contracts/src/index.ts` all say `true`; the operation example now matches, so a
  client reading either example gates the M4 surfaces the same way.
- **The empty-library promise now names the surface it belongs to.** The radio description and
  API.md §15, ARCHITECTURE §7 and the entry above claimed `200 {items: []}` for all three
  surfaces. Radio takes its seed id as required input, and a seed id the library does not contain
  is `404 not_found` (its own documented response), so an empty library has no radio answer at
  all — only Forgotten favourites and Discovery answer `200 {items: []}` there. The wording was
  corrected rather than the behaviour: `404` for a seed that does not exist is the useful answer.
  The integration suite asserts the scoped claim per surface.
- **The accessibility scope is stated as measured, not as intended.** TESTING §1, §2 and §7.3 said
  every desktop journey ends in an axe scan; the committed suite makes fourteen `expectAccessible`
  calls over ten spec files, and `delete.spec.ts` (one of three tests) and `hardening.spec.ts`
  (one of three) leave four of the sixteen tests unscanned. The three passages now say fourteen
  states across ten files and name the four tests, which is what §10 and the §12.1 gap list already
  said. The same pass deletes a verbatim duplicate `Mobile, automated` bullet in §10, separates
  the visual tolerance (`threshold: 0.2` is per-pixel colour distance, `maxDiffPixelRatio: 0.002`
  is the 0.2 % of pixels) and makes `pnpm test:e2e:visual` package the app first, as
  `test:e2e:desktop` does, instead of failing on a clean tree for a missing
  `release/linux-unpacked/berrydisco`.
- **The recommendations, auto-update and desktop-QA slices are integrated, and the counts they
  carried are restated against the merged tree.** `GET /server/info`'s response example in
  `openapi.yaml` now lists the `recommendations` capability *after* the M3 capabilities
  (`search`, `stats.detail`, `playback.resume`, `library.organise`) instead of in place of them;
  ADR-0012 keeps the track-features implementation note and gains a second one for the three
  recommendation surfaces, because the analysis pass exists while no surface ranks on it yet;
  and the generated contract types are regenerated from the merged document rather than picked
  from one side. Measured after the merge: `pnpm test` reports 72 files / 595 cases, and the
  desktop unit subset is twenty-one files / 191 cases, which is what AGENTS.md §7 and TESTING.md
  §2 now say.
- **The gate-chain and Redocly documentation now say what runs.** `AGENTS.md`, `README.md` and
  `CONTRIBUTING.md` list `contract:lint` as a step of `pnpm verify` (eight steps, matching
  `package.json`), ADR-0010 gains a 2026-12-10 amendment recording that layer 3 now includes
  Redocly lint and the `oasdiff` breaking-change job, and `redocly.yaml` / TESTING §5 no longer
  claim that per-rule severity overrides do not work under `@redocly/cli` 2.88.0 — verified
  2026-12-10 on a scratch config (`off` removes the warning, `error` fails the lint), so none
  is configured and the deliberate localhost-server warning stays visible. `ByteRange` in
  `apps/api/src/lib/ranges.ts` is no longer exported; only `parseRange` is imported anywhere.
- **`Keep offline` could not have reached `ready` on a device, and a download queued during a
  running pass could be stranded in `queued`.** `SqliteDownloadStore.save()` built its upsert with
  a second list of anonymous placeholders in `ON CONFLICT(track_id) DO UPDATE SET` but bound only
  the `VALUES` list; SQLite numbers every `?` in one sequence, so each save was sixteen bindings
  short and the `queued → downloading` write either failed the bind count or wrote NULL into the
  `NOT NULL` columns, which is where the engine flow stopped. The `DO UPDATE` half now reads
  `excluded.<column>` and binds nothing extra, and `sqliteDownloadStore.test.ts` runs the
  statements through a stand-in driver that binds the way SQLite does, so the insert-then-update
  round-trip is asserted on this host — the real driver round-trip stays a device check
  (`docs/qa/TESTING.md` §8.4). `DownloadEngine.drain()` also returned immediately while a pass was
  running: a second `Keep offline` or `Retry downloads` saved its rows, resolved, and left them
  `queued` with nothing to pick them up, invisible to the offline manager, which draws only
  `ready` and `failed` rows. Passes are now chained, so every caller's rows are downloaded before
  its `keepOffline` resolves (`downloadEngine.test.ts`).
- **Desktop search/stats/organise gate and documentation drift.** The three new journeys in
  `search-stats-organise.spec.ts` now scan the search results, the stats lists and the organise
  plan and dialog (§10 of `docs/qa/TESTING.md`); the auto-update ADR is
  renumbered from the duplicated 0021 to 0022 (transcode cache keeps 0021) and its cross-references
  updated; `track_features` migration references point at 0008; `DESIGN.md` §3.1 and `mockup.html`
  describe the implemented capability-gated Search/Stats/Organise shell instead of the M3 preview;
  and the `verify` table in `AGENTS.md` lists `contract:lint` as step 3. No physical-device or
  code-signing claim is made: Android on a physical device and macOS/Windows signing/notarisation
  remain owner-deferred exceptions (TESTING §12.1).
- **The desktop playback/recommendations slice is merged with the Android one, and two renderer
  states are corrected.** The desktop player's shuffle/repeat, the cross-device resume toast and
  the `/for-you` and radio surfaces now sit beside the Android ones in a single tree, and both
  clients appear in the screen inventory (`DESIGN.md` §3.1, §4, §5.6). Measured after the merge:
  the journey suite is **sixteen tests in ten spec files**, axe scans **fourteen states** over
  twelve of them (the kept-file and selection cases in `delete.spec.ts` and the navigation and
  external-link cases in `hardening.spec.ts` reach no scan), and the desktop unit subset is
  **twenty-one files / 191 cases**. `ResumePrompt` no longer loses its offer when another toast is
  on screen when the track fetch resolves (the toast is now an effect dependency; the offer is
  settled only once shown), and Settings → Updates reads `Unknown`, not `Current`, before main
  reports a phase. No physical-device or signed-build run is claimed.

## [0.1.1] - 2026-12-09

### Added

- **Every release now delivers its `.deb`, its AppImage and its signed `.apk` on a GitHub Release.**
  A `v*` tag finishes with a new `release` job that downloads the package jobs' artefacts,
  asserts the three assets are present, takes the notes from the dated `CHANGELOG.md` section
  for the version, and publishes the release (a prerelease for `-rc.`) with the Windows and
  macOS installers, the update feeds and their blockmaps alongside. Linux gains a `.deb` target
  next to the AppImage (`deb.maintainer` and a package `homepage`, which fpm requires, and one
  `linux.artifactName` so the package is `BerryDisco-<version>.deb` instead of the scoped
  `@berrydisco/desktop_…` name; the feed keeps the AppImage first, which is what
  `electron-updater` resolves). Android gains a tag-only `android-package` job that re-asserts
  the merged manifest, reconstructs the upload keystore from the `ANDROID_KEYSTORE_*` secrets —
  failing closed instead of debug-signing a release asset — and verifies with `apksigner` that
  the certificate is the upload key's; `scripts/apply-release-signing.mjs`
  (`pnpm signing:release` in `apps/mobile`) wires that keystore into the generated
  `build.gradle`, which the Expo template otherwise leaves pointing at the debug config. A
  `workflow_dispatch` run packs the same artefacts without creating a release, so the package
  jobs can be proven before a tag depends on them (CI_CD §8, §9, §11; TESTING §2).

### Fixed

- **The Android manifest gate asserted the wrong build.** `manifest` ran
  `processDebugManifest`, and its first runner run — the one that published 0.1.0 — failed on four
  counts: the debug source set Expo generates allows cleartext for Metro and re-adds
  `SYSTEM_ALERT_WINDOW`; the merger consumes `tools:node="remove"` and drops it, so "blocked" can
  only be asserted as absence; AndroidX adds a `DUMP`-guarded `ProfileInstallReceiver`; and
  expo-file-system's `FileSystemFileProvider` grants scoped URI access. The gate now asserts the
  **release** merge, checks that no blocked permission is granted, pins the profile installer's
  `DUMP` guard, allows only the document-picker provider to grant URI access, and prints the merged
  file when it fails. The release merge also carried `READ_MEDIA_IMAGES` (from
  expo-screen-capture), which is now blocked: the app blocks capture and never reads an image.
  SECURITY M2 and M3 were wrong about both and are corrected.

## [0.1.0] - 2026-12-07

### Added

- **Ready for a public release, with the license settled.** The repository now ships `LICENSE`
  (AGPL-3.0-only for the whole tree), a `"license"` field in every `package.json`, a root
  `SECURITY.md` that routes reports through GitHub's private advisories, `CODE_OF_CONDUCT.md`
  (Contributor Covenant 2.1), issue forms, a pull-request template and Dependabot. ADR-0013 moved
  from Open to Accepted; the README, `CONTRIBUTING.md`, `DEPLOYMENT.md` and `CI_CD.md` now name the
  real repository and image (`ToguDV/BerryDisco`, `ghcr.io/togudv/berrydisco`) instead of
  placeholders.

- **The container image is published on a tag.** `publish-image` builds `linux/amd64` and
  `linux/arm64` on a `v*` tag, pushes `ghcr.io/togudv/berrydisco` with an SBOM and provenance, and
  signs the digest with cosign (keyless). Tags: `vX.Y.Z`, `X.Y`, `sha-<short>`, and `latest` on
  everything that is not an `-rc.`. Nothing is pushed from `main`, so `docker compose pull` in the
  deployment instructions now resolves to a real image instead of a local build.

- **A reference-host load test, and the ceiling it found.** `scripts/load-test.ts` (`pnpm bench:load`)
  seeds a catalogue, starts nothing itself, and drives three simulated devices for ten minutes
  against a stack whose api, worker and postgres are each capped at 1 CPU / 1 GB
  (`deploy/loadtest/docker-compose.load.yml`, project `berrydisco-load`): a desktop streaming a
  track with real-bitrate Range pacing and a seek every 30 s, a phone browsing cursors and
  refreshing its session, and a second phone uploading, editing playlists and batching play events.
  Every documented target that this host can measure was met with room to spare — browse p95
  27.9 ms against a 150 ms target, stream TTFB p95 3.2 ms, zero underruns, zero errors, zero OOM
  kills, api at 16.4 % of one core and 7.0 % of its 1 GB. The wall is elsewhere: the account-wide
  600-reads-per-minute window is shared by every device of the single user, so a deliberate 15 rps
  probe drew 354 × `429` with `Retry-After` 1–20 s, while CPU and memory stood idle. The report says
  which target each number answers, and which it does not: `PRODUCT_SPEC` §10.1's "50 rps for 60 s"
  is unreachable by contract, and the 20 000-track catalogue is 20 real imports plus SQL-inflated
  rows whose paths do not exist — stated in [`docs/qa/LOAD_TEST.md`](docs/qa/LOAD_TEST.md), which is
  linked from TESTING §6 and the M1 exit criterion it measures.

- **`packages/auth`, because a package was importing an application.** `packages/test-utils` reached
  three directories up into `apps/api/src/lib/auth.ts` for `ensureAdminUser`: the layering rule in
  ARCHITECTURE §4 was stated and enforced nowhere, since there is no `turbo` here (ADR-0001's
  no-task-runner amendment) and no eslint boundary rule. Argon2id parameters, the password policy,
  the rehash rule and the single-user bootstrap moved into `@berrydisco/auth`; `apps/api/src/lib/auth.ts`
  re-exports them so no caller changed, and `packages/test-utils` imports the package. The rule is
  now a test: `packages/test-utils/src/layering.test.ts` fails if a package reaches into an
  application, if one application reaches into another, or if anything outside `apps/mobile` reaches
  into the mobile workspace — and it asserts that it actually read the tree, so a broken walk cannot
  make it pass vacuously.

- **SEC-23 and SEC-27, the last two security cases.** The cover bomb is real: `bomb-cover.flac`
  (173 958 B) carries a valid 7000 × 7000 Adam7-interlaced PNG that inflates to 147 MB of RGB, and
  `test/fixtures/generate-bomb-cover.mjs` rebuilds it byte-identically. The interlacing is the point
  — libvips streams a progressive PNG row by row (52 MB peak) and materialises an interlaced one
  (188 MB). The control is `MAX_COVER_PIXELS = 16 000 000` in `apps/worker/src/metadata.ts`,
  enforced from the image header before a pixel is decoded plus `limitInputPixels` on the decode;
  the artwork is dropped with a `cover_skipped` warning naming the cap, the import still succeeds as
  `partial`, and the RSS delta stays under 64 MiB where sharp's own default would have allowed a
  49 MP bomb. SEC-27's timing half is now falsifiable without a wall clock: the unknown-account path
  is asserted, by wrapping `@node-rs/argon2.verify`, to run exactly one real verification against a
  hash with the stored cost parameters — replacing the `DUMMY_HASH` branch with `false` makes the
  test fail with zero calls, which is the property the 15 %-mean-response-time assertion was
  approximating badly.

- **The main process of the desktop app logs, and redacts.** `apps/desktop/src/main/logger.ts` writes
  one JSON object per line to stderr with the API's redaction rules plus one strict rule of its own
  (an absolute path is written as `<redacted>/<filename>`), and it is wired into the boot path, the
  session manager, telemetry, the upload engine and the stream proxy. `logger.test.ts` fails if any
  of six credential shapes survives, if a circular Electron-style error escapes, or if the API's
  rules ever get stricter than the desktop's. Writing it found three of its own bugs: `Bearer` was
  redacted and the token after it was not, JSON bodies leaked because the pair rule only understood
  `key=value`, and a throwing getter took the logger down.

- **The desktop's API paths are generated from the contract.** `pnpm contract:types` now writes a
  third artefact, `apps/desktop/src/main/api-paths.g.ts` (43 operations, prefix read from the
  document's own `servers` block): a typed `apiPath()` that refuses an unknown operation id or a
  missing path parameter, and `resolveApiPath()`, the reverse direction the renderer's IPC channel
  needs. `api-client.ts` contains no hand-written URL — a source-level test says so and is proved to
  bite on a planted snippet — so a route the document does not have is now a type error or a test
  failure rather than a runtime 404.

- **Coverage is measured, and the floor is a gate.** `@vitest/coverage-v8` with the `coverage` block
  in `vitest.config.ts`: off for a plain `pnpm test`, on for `pnpm coverage`, which CI runs in the
  `verify` job. The thresholds are the measurement rounded down, not an aspiration (2026-12-07:
  122 files, 15 025 lines, 49.40 % lines / 71.15 % branches / 74.91 % functions), with per-glob
  floors on `apps/api/src/domain/**` and `apps/api/src/routes/stream.ts`. Two of ADR-0010's floors
  are **not** met and TESTING §2 now says so instead of calling them targets: api lines are 77.07 %
  (80.89 % without `cli.ts`) and `domain/` branches 64.81 %. The ADR also asks for 100 % of
  `apps/api/src/lib/ranges.ts`, a file that does not exist — `parseRange` is module-private in
  `routes/stream.ts`, and the gate points there.

- **The Windows installer and the macOS DMG have somewhere to be built.** Neither can be built on a
  Linux host (no wine; `--mac dmg` stops at `spawn sips ENOENT`), so the configuration now matches
  what ships: a `mac` target (`dmg` + `zip`, unsigned, `identity: null`) and a GitHub publish
  provider, which makes electron-builder emit the update feed the roadmap asks M2 to exercise. A
  `desktop-package` CI matrix builds all three installers on their own runners with `--publish
  never`, asserts each feed names a file that exists with the right version, and never runs on a PR.
  Measured here: AppImage 132 821 858 B in 26.56 s with a matching `latest-linux.yml`, macOS zip
  127 864 832 B with `latest-mac.yml`. `electron-updater` is still not a dependency: consuming the
  feed is M3, and CI_CD §8.2 lists exactly what that commit has to add.

- **A guard for the queue table.** `apps/worker/src/runtime.test.ts` asserts that the queues
  `registerQueues()` hands to pg-boss are exactly the ones `QUEUES` declares, each exactly once.
  Declaring a queue without a consumer is now a failing test instead of a line of dead configuration
  (`media.derivative`, removed below, was one for four milestones).

- **A dev build signs itself in, in both clients.** `pnpm dev:mobile` and `pnpm dev:desktop`
  export `ADMIN_EMAIL`, `ADMIN_PASSWORD` and the API address from `.env` as client-visible dev
  defaults (`EXPO_PUBLIC_BERRYDISCO_DEV_*` for the Expo bundle, `VITE_BERRYDISCO_DEV_*` for the
  Electron renderer); the connect form and the login form arrive filled and submit themselves
  once per launch, so a cold start lands in the library with no taps. Typing the LAN address and
  the admin password on every restart added nothing after the first run, and a stale DHCP address
  was the usual reason a launch failed. Four boundaries: the values exist only when all three are
  present in `.env`, they are read only in a dev build (`__DEV__`, `import.meta.env.DEV`), they
  are never stored in the repository, and one refused probe or refused password stops the
  attempt — the forms are prefilled and editable, and signing out stays signed out. The rules are
  tested on the module and on the store (`devDefaults.test.ts`, `devAutoSignIn.test.tsx`,
  `dev-credentials.test.ts`); a release build has none of it, because `.env` does not reach CI.

- **The Android client is React Native (Expo), replacing the Flutter app
  ([ADR-0018](docs/adr/0018-react-native-client.md)).** Same screens, same copy, same tokens; one
  language for all three clients. expo-router gives every screen a URL, which is what the new
  design gate needs: `expo export --platform web` renders the shipping components through
  `react-native-web`, and Playwright screenshots 17 screens at 390 × 844 next to the four Android
  reference frames from `design/mockup.html` — no emulator and no device. The 131 Dart tests became
  437 Jest cases (the state machines were ported rule for rule, including one telemetry record per
  listen and the upload engine's resume/replay edges), and the two generated artefacts now live in
  the app's own tree: `src/api/schema.g.ts` from `pnpm contract:types` and
  `src/design/tokens.g.ts` from `pnpm tokens`, both committed and diffed by `pnpm verify`.
  Security controls moved with it and are asserted twice: the Expo config test (cleartext denied,
  backups off, exact permission set, no deep-link scheme) and a generated-manifest check after
  `expo prebuild` (one exported component, no smuggled permission, a typed mediaPlayback service).
  Two deliberate changes: the loopback stream proxy is gone because `expo-audio` accepts per-source
  headers, so cleartext is denied everywhere including loopback; and the login screen keeps
  `FLAG_SECURE` through `expo-screen-capture`. Two guarantees are **not** verified on a
  development host and are documented as such: the upload foreground service and the media
  notification. Tapjacking protection (`setFilterTouchesWhenObscured`) has no React Native
  equivalent and is tracked as a device follow-up.

- **The tracks table is virtualised ([ADR-0017](docs/adr/0017-virtualised-upload-list.md)), and a
  finished upload leaves the drawer after five seconds.** Both are the same complaint: the two
  lists that grow with a library were drawn in full. The table keeps its real `<table>`, its
  `<colgroup>`, `table-layout: fixed` and its sticky `thead`; only the rows between the first and
  the last visible index exist, and two `aria-hidden` spacer rows carry the height of the rest.
  That is why the columns, the responsive rules that hide genre/format below 1100 px and the
  sticky header needed no rewrite — the alternative (a CSS-grid table) would have re-derived all
  three. Rows are `memo` on the track's identity plus its index, and each row subscribes to its
  own playing state, so pressing play re-renders one row instead of every visible one. The window
  is computed against `.route-scroll` (the route scrolls, not the table) with `scrollMargin` set
  to the table's offset inside it, because every page renders a header above the list. If no
  scroll container is found the table falls back to rendering every row: a slow list beats an
  empty one. On the drawer side, `done`, `duplicate` and `cancelled` rows leave the list five
  seconds after they settled, so a folder import ends as an empty list with an accurate footer
  rather than as a scroll of things that already happened; failures stay, because `Retry failed`
  lives on them, and the footer counts every row of the batch, retired or not
  (`lib/upload-expiry.ts`). Retirement hides rows in the renderer only — the engine keeps the
  queue, so closing and reopening the drawer does not bring them back and `Clear finished` is
  still what actually drops them. One timeout for the whole list, not one per row. Not ported to
  the Android sheet, which still keeps every finished row (`design/DESIGN.md` §5.4).

- **The desktop upload drawer is virtualised ([ADR-0017](docs/adr/0017-virtualised-upload-list.md)).**
  A 1,039-file folder put 15k–19k nodes in the document and rebuilt them on every emit, so the
  drawer crawled while the engine worked. `.drawer-body` is now the scroll element of a
  `@tanstack/react-virtual` window over `.upload-list`: measured with `measureElement` (the error
  line grows a row from 76 px to 98 px), keyed on `UploadRow.id`, `overscan: 8`, 84 px estimate.
  The 8 px gap is the `<li>`'s bottom padding, so spacing is written down once and is part of the
  measured height. `UploadRowItem` is `memo` with an explicit comparator over the fields it
  renders plus four `useCallback` handlers: a delta may carry a row again with a fresh object
  and a recomputed `retryAfterMs`, so identity alone would never bail out. The one upload context is split into actions,
  rows (the drawer is the only consumer), a one-pass summary (`lib/upload-summary.ts`) and a
  primitive active count, so the topbar, the sidebar and its playlist links stop re-rendering
  behind the scrim; the route tree is built once in `App.tsx`. The progress fill is `scaleX()` on
  a 100 % width instead of a `width` transition, so a tick composites instead of re-laying-out
  the row, and scroll anchoring is kept by hand (`overflow-anchor: none`) because rows are
  removed under the window. One new dependency, `@tanstack/react-virtual` 3.14, renderer-only:
  the virtualisation touches neither the main process nor the IPC contract. The list is virtualised
  for two rows as well as two thousand — one code path, and the one the e2e journeys exercise — and focus returns
  to the list container when a focused Cancel/Retry button scrolls out of the window.

- **The uploads IPC channel carries deltas, not the whole queue.** `berry:upload:changed` sent
  every row every 180 ms: 236 kB of JSON and a 278 kB structured clone per tick at 500 rows, and
  a brand-new array of brand-new objects each time, so no consumer could bail out. It now carries
  `UploadsDelta` — `{rev, upserts, removed}` — the rows that actually moved, tombstones for the
  rows that left, and a monotonic revision that increases by exactly one per delta.
  `uploads.list()` stays the full list and gains `snapshot()` (`UploadsSnapshot`: rows plus the
  revision they are current at) as the resync path, which is the only way a caller can prove
  which rows no longer exist (ADR-0007).
  `apps/desktop/src/renderer/src/lib/uploads-cache.ts` is the reducer: a revision gap
  (`rev > state.rev + 1`) resyncs from the snapshot instead of guessing, a duplicate or
  out-of-order revision is ignored, a repeated id inside one delta is last-write-wins, a row the
  same delta both upserts and removes is removed, and an empty delta keeps the array's identity
  so a 500-row queue that is not moving costs zero renders. `retryAll` is one call:
  `berry:upload:retry-many` (`uploadRetryManyInputSchema`, `{retried}` result) prepares every
  failed row, then writes the queue once and emits one delta, instead of 400 queue rewrites and
  400 copies of the queue. Library refetches are held to one per 1.5 s over the keys an import
  can change, replacing the catch-all invalidation that refetched every active query once per
  imported file.

- **`pnpm bench:upload` (`scripts/bench-upload.ts`).** Measures the three costs the queue pays,
  without a server and without Electron: the public snapshot (`list()`, its JSON, and a
  `structuredClone` round trip — one IPC hop) at 100, 500 and 2,000 rows; the persisted queue
  (`persistNow()`, bytes on disk, and the share of them that is `chunkRanges`); and
  `collectAudioFiles()`, the walk every desktop path into the queue goes through, with `strace -c`
  syscall counts when it is installed. The engine is the real one driven through its real
  `init()` / `list()` / `persistNow()`; the last line is one JSON object of the same data, so two
  runs can be diffed line by line.

- **`GET /imports?ids=` polls a whole importing queue in one request.** The desktop engine polled
  one request per importing row at 1 Hz and then 0.2 Hz, which is ~744 requests/h against a per-job
  budget of 600/h: a job that queued for longer than ~50 minutes was answered `429` and the client
  paused the row. The new operation takes up to 100 comma-separated import ids and answers
  `{items: [ImportJob]}` in request order, reusing the single-id read's query and its `Retry-After:
  1` while anything is unsettled; ids that name no job are omitted rather than answered 404. It
  carries its own per-account bucket (7200/h, `SECURITY.md` §5.3) so it is not starved by the
  600/min read window, and the per-job 600/h of `GET /imports/{id}` is unchanged. The engine's
  scheduler keeps its shape — one timer, `POLL_CONCURRENCY` requests in flight, the shared 429 gate,
  the 10-minute `import_timeout` per row, `cancelAll` clearing every poll — but a tick now costs one
  request whatever N is. `docs/api/openapi.yaml` (`listImports`, `ImportJobList`, `ImportIds`),
  `packages/contracts` (`importIdsQuerySchema`, `MAX_IMPORT_BATCH`), `API.md` §7.1/§10/§11 and the
  Dart client (hand-written until `dart run swagger_parser` runs) follow.

- **"Stop all" for a folder upload, desktop and mobile.** The upload drawer had one cancel per
  row, which is the wrong unit when a folder of 1,039 files is queued. `Engine.cancelAll()` /
  `UploadEngine.cancelAll()` stops rather than hides: it aborts the request in flight (one
  `AbortController` in the Electron main process, one Dio `CancelToken` on Android), clears the
  pending retry/backoff timers so a `Retry-After` cannot wake a cancelled transfer, deletes the
  persisted queue rows so a restart does not resume them, sends the documented
  `DELETE /uploads/{id}` for each open session, and stops the foreground service. Rows already
  `importing` are left alone: the bytes are on the server and the import is queued, so the track
  arrives either way, and an import that finished stays imported. New IPC channel
  `berry:upload:cancel-all` (`ipcChannels.uploadCancelAll`, result
  `{ cancelled: number }` in `uploadCancelAllResultSchema`), exposed through preload as
  `window.berry.uploads.cancelAll()`. The drawer shows one destructive control while anything is
  pending, labelled with the count it will stop, and leaves one settled line (`Stopped 12
  uploads`). No confirmation dialog and no explanatory copy.
- **`retryAfterMs` on `UploadRow`**, so a paced transfer is a state the interface can render
  instead of a failure it has to apologise for.

### Changed

- **The deployment documents were reconciled with a live run of the stack, and three statements
  were wrong.** `DEPLOYMENT.md` §3 claimed the checked-in compose file passes `ACME_EMAIL` (it does
  not) and shows a `LIBRARY_SCAN_ROOTS` line the file never had — the variable is parsed by
  `packages/config` and read by nothing, so the doc now says that instead of implying a scan that
  cannot happen. §12.4 now records that the auto-HTTPS `308` does carry `Server: Caddy`, while the
  site block does not. §11 gained the two failures a first install hits: a `pgdata` volume created
  with a different `POSTGRES_PASSWORD` (Postgres reads it only on first init) and port 80/443 already
  in use. Re-run end to end on one host: `up -d --build`, `api` healthy, login, readiness, a chunked
  upload imported, a `206` range byte-identical to the source, and Caddy with `tls internal` serving
  HTTP/2 with a verified local root.

- **The deployment path was executed, and three of its files were broken.** `deploy/docker-compose.yml`
  plus `deploy/Caddyfile` had never been run on this host, and the first run proved why that matters:
  the Caddyfile could not start at all with the shipped `.env.example` (`email {$ACME_EMAIL}` with an
  empty `ACME_EMAIL` is a parse error, so the container restart-looped), `DEPLOYMENT.md` §2's quick
  start produced a stack that exited 1 because `ADMIN_PASSWORD` was still the placeholder, the
  documented readiness `503` body did not exist, and `deploy/backup.sh` had never run — it had no
  restic invocation, let `DATA_DIR=/data` from `.env` clobber the host path, and staged its dump in a
  host temp file. All four are fixed and the numbers are recorded in `DEPLOYMENT.md` §12: `up -d` to
  the first `206` in 12.79 s median over three runs, a `tls internal` handshake, a 100.9 MiB upload
  through Caddy, and a restic backup and restore with matching row counts and sha256. A Caddyfile
  that cannot start reached the tree because nothing parsed `deploy/`, so
  `apps/api/test/security/deploy-artifacts.test.ts` now does.

- **`.dockerignore` exists, because the build context is the repository root.** `deploy/docker-compose.yml`
  builds from `..`, and nothing excluded `data/` — on a real install that is the entire music
  library. The first measured build attempt transferred 11.75 GB and was still growing when it was
  stopped; with the file, the image builds from a 248 kB context in 1 m 15 s.

- **`media.derivative` is gone.** The queue name was declared in `packages/db/src/queue.ts`, pg-boss
  created it on every boot, ARCHITECTURE §10 listed it as part of the system — and nothing enqueued
  or consumed it, because the transcode cache it exists for is M4. The name and its consumer now
  arrive together in M4, and the roadmap says so.

- **Docs that described behaviour the code does not have.** `SECURITY.md` §7.1 documented a
  `plugins/security-headers.ts`, a CSP, a long `Permissions-Policy`, a `cross-origin` media policy
  and HSTS from the API; the API sends none of those (`onSend` sets `nosniff`, `DENY`,
  `no-referrer`, `interest-cohort=()`, `same-origin`, and HSTS belongs to the proxy, which now does
  send it). §7.3 called `TRUST_PROXY` a CIDR; `packages/config` parses a boolean. ARCHITECTURE §4
  claimed the layering rule was enforced by eslint boundaries and `turbo` — neither exists. The
  contract's terminal import states are `succeeded | partial | failed`, not `done`: fixed in
  ARCHITECTURE §5.1 and in `PRODUCT_SPEC` P2, AC-07, §7 and the upload-success metric.

- **The M2 handoff is retired.** `HANDOFF.md` tallied nine gaps; every one of them is either closed
  above, closed with a measurement, or reduced to something only a physical phone or a real VPS can
  produce — and those are named in TESTING §8.4 rather than in a file that describes a moment in
  time. Its remaining "not verified here" list is the honest evidence list in
  [`docs/ops/DEPLOYMENT.md`](docs/ops/DEPLOYMENT.md) §12 and TESTING §7.3/§8.4.

- **The mobile gates now assert what the review found them assuming.** The design gate checks the
  canvas on all 17 screenshots instead of the first one: every `shoot()` proves a
  `color.surface.canvas` surface covers the viewport, and the expected colour is converted from
  the token rather than copied into the spec (`apps/mobile/e2e/design.spec.ts`).
  `no-raw-values.test.ts` scans `.ts` as well as `.tsx` and covers metric literals — padding,
  margin, gap, inset, size, line height, opacity, elevation — both as style properties and as
  numeric JSX props, plus `boxShadow`; `e2e/` is out of scope by path, not by an allow-list entry.
  The merged-manifest check reads what Gradle actually merged: `manifest` is a blocking job that
  runs `:app:processDebugManifest` and asserts
  `android/app/build/intermediates/merged_manifests/`, and `apk` drops to an advisory compile gate
  (`.github/workflows/ci.yml`, [ADR-0018](docs/adr/0018-react-native-client.md),
  [CI_CD.md](docs/ops/CI_CD.md) §9, `SECURITY.md` §4.2).

- **User-facing copy has one home: `apps/mobile/src/i18n/en.json`.** Every string a screen shows is
  read through `t('dotted.key')` at the call site instead of being written in the component, so a
  screen test that asserts exact English copy and a translator both have one place to look; a key
  missing from the table throws in development. The words themselves are unchanged
  (`apps/mobile/src/i18n/`, [ADR-0018](docs/adr/0018-react-native-client.md)).

- **Documentation follows the code.** ADR-0018, `SECURITY.md` §4.2, `TESTING.md` §8 and
  `CI_CD.md` §9 describe the gates, the per-event telemetry field, the signing-out scope and
  the blocking manifest job as they now are — including the two Android-only guarantees no gate on
  this host can report.

- **The mobile client's batch import poll is generated, not written by hand.** The two files that
  carried `GET /imports?ids=` were hand-written in `swagger_parser`'s style because the toolchain
  looked absent: `which flutter` and `which dart` return nothing on this host, but the SDK is
  installed at `/home/togu/.local/flutter/bin` (Flutter 3.50.2, Dart 3.14.2). Regenerating with
  `dart run swagger_parser -f swagger_parser.yaml` replaced both with the real output — the model
  identical apart from formatting, the client minus its "hand-written" note — so the drift gate in
  `.github/workflows/ci.yml` now compares generated code against generated code. The generator
  refuses to overwrite a file it did not write, so the hand-written model had to be deleted first;
  that is documented in `docs/qa/TESTING.md` §8 with the RAM budget (`flutter test
  --concurrency=1`, ~20 s, 156 cases) and the golden and Playwright screenshot recipes.

- **The desktop engine does one pass per tick, not one pass per row.** At 1,000 queued files
  every row change touched the queue file, the emit and the poller on its own.
  - Queue writes go through one debounced, single-flight chain (`schedulePersist`, 700 ms), and
    `persistNow()` is an awaited barrier only where a caller needs one (`close`, `cancelAll`), so
    500 finishing rows are one write and one rename instead of 500 of each. The file is v2:
    acknowledged indexes are stored as runs (`chunkRanges`), 8 bytes per row instead of 1,641 for
    a 2 GiB file at `CHUNK_SIZE_BYTES`. v1 is still read, because a downgrade or a crash can
    leave one behind.
  - `publicRow` memoises one snapshot object per row per revision and takes the clock once for
    the whole snapshot (two rows with the same `retryAt` report the same `retryAfterMs`); `rows`
    gained an id index, so "is this row still mine" is a lookup instead of a scan; and `pump()`
    coalesces concurrent calls into one queue scan (`pumpRuns` instrumentation).
  - An acknowledged chunk is inserted into the ordered index (`insertChunkIndex`) instead of
    re-sorting the array per chunk: `O(k² log k)` becomes `O(k log k)` for k chunks in one file.
  - sha256 runs in two `node:worker_threads` workers (`HashPool`) instead of the main thread, with
    a fallback to this thread when the runtime refuses a worker: hashing no longer blocks the IPC
    channel or the drawer, and a worker that dies does not fail a file.
  - The selection walk is a bounded pool (`WALK_CONCURRENCY = 12`) instead of one `await` per
    entry, each path is stat'd exactly once and the size travels with it (`PathWithSize`, so the
    engine never stats it again), entries are sorted by code unit rather than by locale, and
    `MAX_FILES_PER_ADD` is applied once after collection over a deterministic list instead of
    mid-recursion.
  - Import status is one scheduler: one timer, `POLL_CONCURRENCY` requests in flight, and a tick
    is one `GET /imports?ids=` (the entry above). A pending poll no longer touches its row, so a
    queue that is only waiting is not rewritten.
  - Tests: `main/upload-engine.test.ts` 6 → 26 cases, `main/selection.test.ts` 8 → 11,
    `integration/uploads-throughput.test.ts` 3 → 5 (statement counts per chunk `PUT`),
    `integration/concurrency.test.ts` 8 → 9, plus the new
    `integration/uploads-batch.test.ts` (7), `lib/uploads-cache.test.ts` (18) and
    `lib/upload-summary.test.ts` (5).

- **A chunk `PUT` is one statement, not seven.** The route read the session, then the session's
  chunk list, then the index, then asked the repository for the index again, inserted,
  re-aggregated `sum(size)` over every chunk of the session and updated the counter — an
  `O(chunks²)` session, ~29 000 statements for 500 files of six chunks. `storeChunk`
  (`apps/api/src/repositories/uploads.ts`) is one `WITH` that inserts the chunk, bumps
  `bytes_received` by the bytes it actually stored and returns the digest already stored for that
  index, so the counter is incremental, a stored chunk cannot exist without a counted one, and a
  retried index is still answered `existing-identical` or `chunk_mismatch` correctly (one extra
  statement only when a concurrent writer's row is invisible to the same snapshot).
  `getUploadState` reads the session without its chunk list on the write path, a session created
  by `POST /uploads` answers `receivedChunks: []` by construction, and `POST /imports` is one
  `INSERT … RETURNING` instead of an insert and a read.

- **The worker writes fewer statements per track.** Assembly used to write `import_jobs.progress`
  once per chunk — the most statement-heavy step of an import, 3,000 UPDATEs for 500 files — so
  progress is now rate-limited to one write per 250 ms with the final chunk always written
  (`PROGRESS_WRITE_INTERVAL_MS`, `apps/worker/src/import.ts`). The `tracks` row and its
  `track_artists` link are one `WITH`, because the link can only exist for a row the transaction
  just inserted. `indexFile` reuses the digest the caller already resolved and the size the
  assembler already counted instead of re-reading them, and it removes the copy it moved when it
  loses the `ON CONFLICT (sha256)` race to another writer.

- **`POST /uploads` is 3600 per hour and 64 open sessions per account, not 60 per hour.** The old
  number was smaller than a library: the developer session's log has 282 `429`s, the hourly bucket
  firing at file 61 with `Retry-After` advertising 43 minutes, so 979 of 1,039 files never left the
  disk. The new pair expresses the two risks worth bounding — a retry loop creating sessions, and
  staged bytes in the inbox — while `limits.maxUploadBytes`, `assertFreeSpace()` and `library.gc`
  keep the disk honest. `GET /imports/{id}` gains its own 600/h per-job budget, and chunk `PUT`s and
  import polls no longer consume the 600/min account read window: a transfer must not starve the
  reads the interface needs to repaint. `docs/adr/0004-single-user-auth.md` carries the amendment,
  `SECURITY.md` §5.3 and `API.md` §7.3/§11 the table, `TESTING.md` §4.2 the cases.
- **Uploads pace themselves.** The desktop engine honours `Retry-After` with jittered backoff
  instead of retrying a 429 after 900 ms, never has more than two files in flight, and treats a 429
  as "wait" rather than "fail": the row keeps its session and its acknowledged bytes and restarts
  when the window opens. Rows the old engine failed with `rate_limited` are healed back into the
  queue on start. The drawer shows one `Paused · 43 min` line for the whole queue instead of one red
  "Too many attempts" per file per attempt, and that copy is gone: `rate_limited` reads "Waiting
  for the server." The mobile engine requeues a rate-limited row for the same reason.

### Fixed

- **The Windows installer was named differently from the update feed.** `electron-builder`'s NSIS
  target writes `BerryDisco Setup 0.1.0.exe` (spaces) while `latest.yml` publishes the URL-safe
  `BerryDisco-Setup-0.1.0.exe`, so the feed named an asset that does not exist. The
  `desktop-package` assertion caught it on the first tag (Windows only; the AppImage and the mac
  zip already matched). `nsis.artifactName` now emits the hyphenated name, so the file on disk and
  the `url` the updater resolves are the same string.

- **A Compose install's library was not gitignored.** `.gitignore` anchored the runtime-data rule to
  the repository root (`/data/`), but `deploy/docker-compose.yml` mounts `./data` relative to
  `deploy/`, so a real install wrote the whole library to `deploy/data/` — one `git add -A` away from
  a committed music collection. The pattern is now `/deploy/data/` too.

- **Every library read from the desktop app answered `not_found`.** The renderer builds its URLs
  relative to the API base (`/tracks?limit=100`) while the generated route table stores the
  document's templates with the server prefix (`/api/v1/tracks`), and `resolveApiPath()` only
  matched the prefixed spelling — so the IPC channel refused all of them, the window showed zero
  tracks, and the status bar said "offline" while the API was perfectly reachable. Both spellings are
  now accepted and pinned in `api-paths.test.ts`. The desktop E2E journeys caught this, not the unit
  suite that shipped with it, which is the argument for keeping them blocking.

- **The library and playlists screens offered two controls for one action, and one test found
  either.** The app bar renders an `Upload` / `New playlist` icon whose accessible name is the
  label; the empty state renders the same action as a button with the same label. With the list
  loaded and empty, both were mounted at once — two identical controls for one action, which
  DESIGN.md §2 forbids ("exactly one action") and a screen reader announces twice. The app bar's
  action now stands down while the empty state carries it, so there is exactly one at any moment.
  It surfaced as a flaky test, not a flaky screen: `playlistsScreen.test.tsx` pressed
  `getByLabelText('New playlist')` and failed with "Found multiple elements" whenever the query
  settled before the press — 1 run in 10 — while its sibling assertion `getByText('New playlist')`
  saw only the button's text and passed either way. Both screen tests now assert the count
  (`getAllByLabelText(...)` is length 1 in both states), which fails against the old screens.

- **Plays are accepted again.** `PlaybackEvent.source` is required and the client never sent it, so
  `POST /playback/events` answered `400` on every flush and no play was ever recorded. The platform
  is stamped on each event as it is sent — `android` — because the batch body is `{events}` with
  `additionalProperties: false` (`apps/mobile/src/features/telemetry/telemetryService.ts`,
  `domain/playEvent.ts`; `API.md` §10).

- **A refresh that cannot reach the server no longer signs you out.** A transport failure or a 5xx
  deleted the keystore's refresh token, so a phone that lost signal came back signed out and the
  next launch had no session to restore. Only a `401` from `/auth/refresh` ends the session now;
  anything else drops the stale access token and keeps the refresh token, so the next attempt is a
  retry rather than a fresh sign-in (`apps/mobile/src/features/auth/data/authRepository.ts`,
  [ADR-0004](docs/adr/0004-single-user-auth.md)).

- **Signing out leaves nothing of the previous session behind.** It now cancels the queries in
  flight, clears the query cache, dismisses the failure banner, empties the cover cache — memory
  and disk, whose keys are server ids — and stops the upload queue, deleting its rows so a restart
  does not resume them (`apps/mobile/src/core/services.ts`, `apps/mobile/app/_layout.tsx`;
  [ADR-0007](docs/adr/0007-client-state-and-offline.md)).

- **A chunk that meets an expired access token rotates instead of failing the file.** The chunk
  `PUT` bypasses `ApiClient`, so it never got the single rotation `API.md` §5 asks for: it now
  rotates once on a `401 token_expired` and replays the same bytes with the new bearer, and it has
  its own 60 s budget (`apiConfig.upload.chunkTimeoutMs`) so a stalled socket is a network failure
  the engine retries rather than a hang (`apps/mobile/src/features/upload/data/apiUploadGateway.ts`,
  `src/core/config/apiConfig.ts`).

- **The upload queue drains while it is making progress, and it starts at launch.** One `pump()`
  was one pass, which transfers two files and stops, so a folder import waited for the sheet to be
  reopened and a rate-limited row waited forever. A pump now runs passes until no row is pending or
  a pass moves neither a byte nor a stage, capped at 20, and the root layout pumps once per
  signed-in session (`apps/mobile/src/features/upload/presentation/uploadsController.ts`,
  `app/_layout.tsx`).

- **Android keeps playing with the screen off.** Each source is registered with the media session
  through `setActiveForLockScreen(true, metadata)` for its lifetime; without it the OS stops the
  audio after about three minutes in the background, which is what background playback needs
  (`apps/mobile/src/features/player/data/expoAudioEngine.ts`). The notification this drives is not
  verified on this host, and neither is the upload foreground service
  ([TESTING.md](docs/qa/TESTING.md) §8).

- **Every progress bar is 4 dp.** The height was a prop with a default of 4, and the one caller that
  passed `border-width.focus` shipped the bar at half the height `DESIGN_SYSTEM` §7.8 requires. It
  is `component.progress.track-height` with pill ends and no prop
  (`apps/mobile/src/design/components/ProgressBar.tsx`, `design/tokens.json`).

- **Signing out asks first.** Both scopes open a confirm dialog, because signing out is an access
  action (`apps/mobile/src/design/components/ConfirmDialog.tsx`,
  `src/features/settings/presentation/SettingsScreen.tsx`; [DESIGN.md](design/DESIGN.md) §6.4).

- **A `Retry-After` longer than a minute no longer reopens the queue early.** `wait()` clamps a
  sleep to one `MAX_WAIT_SLICE_MS` slice (60 s) and returns, and `waitForGate()` used it once: a
  gate advertising 43 minutes came back after one slice, so every request the burst was made of
  re-hit a closed window and collected another 429 (`API.md` §11). `waitForGate()` now walks the
  gate slice by slice until `gateUntil` is actually reached, and `Stop all` still aborts the
  sleeps, so a stopped queue cannot wake on a backoff.

- **An import that loses the digest race no longer leaves an orphan file.** When the `tracks`
  insert's `ON CONFLICT (sha256) DO NOTHING` found a row another writer had just committed, the
  file this job had already moved into `library/` stayed behind with no `tracks` row pointing at
  it. `indexFile` now removes the copy it moved before it returns the other writer's track id
  (`apps/worker/src/import.ts`).

- **Mobile client wired into CI, and its formatting debt paid.** `apps/mobile` had 120 passing
  tests, a clean `flutter analyze --fatal-infos` and a working debug APK, but nothing ran them on a
  pull request, and 96 of its 117 hand-written Dart files were not `dart format` clean.
  - `.github/workflows/ci.yml` gains a `mobile` job (JDK 21, Flutter 3.50.2 pinned with the pub
    cache enabled, Gradle cache): `flutter pub get`, the format gate,
    `flutter analyze --fatal-infos`, `flutter test`,
    `dart run swagger_parser --check -f swagger_parser.yaml`, and `flutter build apk --debug` with
    the APK uploaded. A `changes` job (`dorny/paths-filter`) gates it and is the required check,
    following the guard-job pattern in `docs/ops/CI_CD.md` §6. The build inherits
    `android/gradle.properties` (1.5 GB, two workers, no parallel projects) and a step fails the
    job if that cap drifts.
  - `apk-release` builds the release APK after `mobile`, which is the only step that runs R8 and
    resource shrinking. It is advisory (`continue-on-error`): `android/app/build.gradle.kts` signs
    release with the debug keystore, so it is not the shipping artefact — the signed AAB stays in
    the `release` job (`CI_CD.md` §9).
  - `scripts/check-mobile-format.sh` is the gate: `dart format --output=none
    --set-exit-if-changed` over `git ls-files` for `apps/mobile`, minus `lib/api/**` and
    `**/*.g.dart`. Generated code is excluded because 71 of the 92 generated files are not
    format-clean by design and rewriting them would turn every regeneration into a diff
    (AGENTS.md §2.9); they are proven by regeneration instead. Exposed as `pnpm format:mobile` and
    `pnpm format:mobile:fix`.
  - The `verify` job now diffs `apps/mobile/lib/design/tokens.g.dart` alongside
    `packages/design-tokens/dist`, so a hand-edited token file is a red build.
  - 96 files reformatted, and the 13 `curly_braces_in_flow_control_structures` infos the formatter
    exposed fixed by adding braces (no behaviour change). A second `dart format` run is a no-op
    and the 120 tests still pass.

- **Worker: parallel import batches with per-job settlement.** `WORKER_CONCURRENCY` used to set the
  pg-boss batch size while the handler walked the batch with a `for` loop, so the queue claimed N
  jobs and processed them one at a time; a single throw also settled the whole batch, so one
  unreadable file retried its healthy siblings.
  - `apps/worker/src/batch.ts`: bounded runner (never more than `batchSize` handlers, never rejects)
    and a pg-boss `perJobResults: true` handler, so completion, retry and failure are decided per
    job. `apps/worker/src/runtime.ts` holds the queue wiring so tests and the benchmark can drive it.
  - `WORKER_CONCURRENCY` now means "concurrent import handlers per worker process" and is clamped to
    `MAX_PARALLEL_IMPORTS = 4` (one in-flight import can hold a 16 MiB cover decoded by sharp, ~70 MB
    worst case; 4 × 70 MB fits the 1 GB worker limit, 16 does not). `import.scan`, `tags.write` and
    `library.gc` stay at one job in flight; see [ARCHITECTURE §5.4](docs/ARCHITECTURE.md) and
    [DEPLOYMENT §7](docs/ops/DEPLOYMENT.md).
  - Shutdown stops fetching first (`offWork`), gives the batch in flight 8 s, then fails what is left
    so it is retried on the next start; an unhandled rejection is logged instead of exiting.
  - Measured with `scripts/bench-import.ts` (24 imports over `test/fixtures`, real pg-boss, real
    worker, dev host): 39.9 jobs/s at concurrency 1, 61.2 at 2 (1.53×), 87.9 at 4 (2.20×); per-job
    p95 40 ms / 44 ms / 39 ms. Pool ceiling 4–6 SQL connections + 5 pg-boss, 0 lock waits.
  - Tests: 8 new cases in `apps/worker/test/integration/concurrency.test.ts` — sibling isolation,
    the concurrency ceiling, a rejected job not escaping the batch, the clamp, one and two poisoned
    jobs in a real batch, shutdown mid-batch (in-process and through the real entrypoint under
    `SIGTERM`) leaving no `active` job row, no `running` import, no orphan `tracks` row, no
    referenced-but-missing file and no leftover staging directory. 84 tests total.

- **M2 Android client, phase 1 ([`apps/mobile`](apps/mobile), [ADR-0016](docs/adr/0016-dart-client-generation.md)):**
  Flutter client scaffolded, with auth and library browsing end to end. No emulator on the
  development host, so the evidence is `flutter analyze`, `flutter test` and a debug APK.
  - Structure: `lib/features/<name>/{data,domain,presentation}` for `auth`, `library` and
    `settings`, plus `lib/core/{http,storage,config,errors,json}`, `lib/design/` and the generated
    `lib/api/`. ARCHITECTURE §8.2 updated with the two folders the original list did not name.
  - Token pipeline: `packages/design-tokens/scripts/generate-tokens.mjs` now also emits
    `apps/mobile/lib/design/tokens.g.dart` — one constant class per token group plus a
    `BerryTokens` `ThemeExtension`. `tokens.css` and `tokens.json` are byte-identical to before;
    `pnpm tokens` is idempotent.
  - Generated Dart client: all 42 operations from `docs/api/openapi.yaml` via `swagger_parser`
    (`dart run`, no Java, no `build_runner`). `GET /tracks/{id}/stream` returns
    `Stream<List<int>>` with `Range` and `If-None-Match`, so phase 2 seeking needs no regeneration.
  - Auth: connect (health probe) → login → session restore by refresh-token rotation, single-flight
    refresh on a 401 `token_expired` with exactly one retry, logout including `allDevices`, tokens
    in `flutter_secure_storage` only, `deviceId` persisted and sent per the contract.
  - Library: tracks, albums, artists and genres with cursor pagination, dedupe by server id,
    detail screens, and the empty/loading/error states from `design/DESIGN.md`. Riverpod holds the
    query cache for the session (the TanStack analogue) and drops it when the session ends.
  - Errors: one mapping from the contract's stable `code` values (`lib/core/errors`), so no screen
    writes an error string and no server message is displayed.

- **M2 Android client, phase 2a: uploads, play telemetry and the error surfaces
  ([`apps/mobile`](apps/mobile)):** the client acquires music and reports plays, both outside the
  UI. The player, playlists and the upload sheet are phase 2b.
  - Upload pipeline: `POST /uploads` → `PUT` only the missing chunk indexes →
    `POST /uploads/{id}/complete` → poll `GET /imports/{id}`, driven by
    `features/upload/domain/upload_engine.dart`, which no screen owns. Two files in flight; a chunk
    retried only when a retry can fix it; `alreadyExists` and `409 duplicate_track` become a
    `duplicate` row that keeps the existing track id; `limits.maxUploadBytes` is refused before the
    first byte (AC-10).
  - Persisted queue: `data/sqflite_upload_queue.dart` (new dependencies `sqflite`, `path_provider`),
    one row per file with the server `uploadId`, the chunk size it dictated, the acknowledged
    indexes and the import id. One UPDATE per acknowledged chunk, so the index and the byte count
    move together. Nothing about a queued upload lives in memory.
  - Screen-off survival: `data/foreground_upload_keep_alive.dart` starts
    `flutter_foreground_task`'s service with **no** task handler, so the transfer stays in the app
    isolate and keeps the one single-flight refresh path (ADR-0004) instead of owning a second
    refresh token in a second isolate. Manifest gains `INTERNET` (the release manifest had none),
    `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS` and `WAKE_LOCK`.
  - Resume: the row is a hint and `GET /uploads/{id}` is the truth, so a restart sends only the
    indexes the server does not hold; a session the server forgot is re-created exactly once; a kill
    between `complete`'s 202 and the local commit is recovered from the `409` carrying the
    `importId`.
  - Play telemetry: `features/telemetry` batches `POST /playback/events` at ten events or thirty
    seconds (flushed on `AppLifecycleState.paused`), reuses the ids created at record time so a
    retry is a server-side no-op, keeps a retryable failure and drops a deterministic one, and caps
    the buffer at 200 events / seven days (ADR-0007). Zero UI.
  - Cover art: `lib/core/media` fetches `/tracks/{id}/cover` through the bearer-authenticated client
    and caches it on disk; an album's artwork is reached through a track that reports `hasCover`,
    because the contract has one cover route. `404 no_cover` is memoised and never retried; offline,
    a stale image is served and the monogram stays when there is nothing cached. Artists keep the
    monogram: v1 has no artist artwork.
  - Errors: `lib/core/errors/failure_copy.dart` holds one line per contract `code` (plus the five
    `details.reason` values that change the action, plus the two client-side upload codes), and
    `FailureSurface` + `BerryFailureBanner` is the single mechanism that shows a failure no screen
    owns. `SessionKeys` and the device identity moved to `lib/core/storage` so telemetry and the
    queue use the same install id as login.
  - Tests: 48 new cases (89 total) — upload state machine, duplicates and per-code failures, the
    SQLite queue's persistence and resume-after-kill through `sqflite_common_ffi` (enqueue, stop
    mid-chunks, reopen the database, assert only the missing index is sent), telemetry batching on a
    fake clock, the code→copy table, and the authenticated cover cache.

- **M2 Android client, phase 2b: player, playlists and collections, upload sheet
  ([`apps/mobile`](apps/mobile)):** the phone can now play, curate and ingest from the UI.
  - Player: `just_audio` 0.10.6 + `audio_service` 0.18.19, with the queue state machine in
    `features/player/domain/player_machine.dart` (no widgets, no plugin) and one instance per
    process, so navigation and rebuilds cannot restart a track. Previous restarts after three
    seconds, a queue plays in order and stops at the end (no shuffle/repeat: M3), and the seek bar
    is bounded by the server's `durationMs` rather than the container's.
  - Authenticated streaming: `features/player/data/stream_proxy.dart` serves
    `GET /tracks/{id}/stream` from `127.0.0.1` under a random path segment, fetching upstream through
    the app's own `Dio`. The engine never holds a token, `Range` is forwarded and `206`/`Content-Range`
    relayed, and a `401` mid-track takes the ordinary single-flight refresh (`API.md` §14.3) instead
    of killing playback. The same proxy serves the notification's artwork. `AuthInterceptor` now
    reads the error envelope from a streamed 401 as well as a decoded one, so one policy covers both
    response modes.
  - Media session: `data/berry_audio_handler.dart` publishes the machine's snapshot as
    `playbackState`/`mediaItem` and forwards notification, lock-screen and headset commands back.
    Manifest gains `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, the `AudioService` service and the
    `MediaButtonReceiver`, `MainActivity` inherits `AudioServiceActivity`, and cleartext is allowed
    for loopback only (`res/xml/network_security_config.xml`) because that is where the proxy lives.
    The media notification is `mediaPlayback`-typed and survives a pause; it is not swipe-dismissed
    while paused, by design.
  - Playlists and collections: list, create (manual and smart), rename, delete, add/remove tracks,
    and drag reorder over `PATCH /playlists/{id}/items` as a **full permutation**, applied
    optimistically and rolled back on failure with one line (AC-26, AC-28). Smart collections are
    listed read-only with the server's evaluated count; the rules form uses only the contract's
    closed `field`/`op` vocabulary and refuses an invalid pair client-side before any request
    (AC-27). v1 has no dry-run route (`API.md` §13), so the count shown is the server's last
    evaluation, never a client-side guess.
  - Upload UI: `file_picker` 13.4.1 filtered to the eight accepted extensions, feeding the existing
    `UploadService` unchanged; the sheet renders `UploadSnapshot` per file (stage, acknowledged-chunk
    progress, `duplicate` as "Already in library", the shared failure copy, cancel and retry) and
    never owns a transfer.
  - Navigation: the Playlists tab, playlist detail, collection detail, the rules form, Now playing
    and the mini player replace the three-tab placeholder; `design/DESIGN.md` §3.2 and the screen
    inventory (§4 row 23) now describe what exists. The share target and the deep link remain
    unimplemented and are marked as such.
  - Tests: 30 new cases (120 total) — the queue state machine on a fake `AudioEngine` (server
    duration, linear end-of-queue, previous threshold, seek clamping, buffering, failed load and
    retry, one telemetry record per listen, one machine per process), the loopback proxy over a real
    `HttpClient` (no token in the URL, `Range`/`Authorization` forwarded, `401` refreshed once,
    unrefreshable `401` answered), playlist reorder rollback and the permutation, the closed rule
    vocabulary and AC-27's client-side refusal, and the upload sheet's five states.

- **Tag write-back ([ADR-0015](docs/adr/0015-tag-writeback.md), Proposed):** `PATCH /tracks/{id}`
  now writes the edited tags into the file instead of only into the index, so a rescan keeps the
  edit (PRODUCT_SPEC P1).
  - `apps/worker/src/tags/`: hand-written writers for MP3 (ID3v2.3/2.4, unknown frames preserved),
    FLAC (Vorbis comments, all other metadata blocks preserved) and non-fragmented M4A/MP4
    (`moov.udta.meta.ilst`, `stco`/`co64` shifted when `moov` grows). No new runtime dependency;
    the image is unchanged.
  - Atomic write: temporary file in the same directory, `fsync`, read-back verification with
    `music-metadata`, `rename()`. Mode and ownership preserved, path and filename untouched, mtime
    is the write time so file-sync tools see the change.
  - New queue `tags.write` with the existing retry policy; terminal failures (`read_only`,
    `disk_full`, `file_missing`, `verify_failed`) stop retries, transient ones back off. A
    `library.gc` sweep re-enqueues lost jobs and resolves the crash window between `rename()` and
    the digest update.
  - Migration 0005: `tracks.tag_write_{status,error,revision,sha256,at,claimed_at}` and
    `track_content_hashes` (superseded digests, so re-importing a pre-edit copy is still
    recognised as the same track). Duplicate detection now consults both
    (`findTrackIdByContentHash()`).
  - Additive v1 contract: `Track.tagWriteStatus`, `Track.tagWriteError`, capability
    `library.patch.tag-writeback`. No new route and no new status code.
  - Tests: 9 writer cases (fixtures, audio-payload preservation, idempotence, faststart offset
    shifting, refusal, temp cleanup) and 11 integration cases (pending state, write-through, four
    dedupe cases, `unsupported`, `read_only`, index rebuild, crash-window adoption, capability).
  - Fixture: `test/fixtures/06-aac-faststart.m4a` (AAC, `moov` before `mdat`).

- **M2 desktop client (core MVP flows):**
  - `apps/desktop`: Electron main/preload/renderer with React 19, Vite, TanStack Query,
    Zustand and React Router. Main owns token custody (`safeStorage` with a memory-only
    fallback), refresh single-flight, resumable uploads persisted across launches, playback
    telemetry batching and a loopback media proxy so the renderer never sees a token.
  - Screens: connect/login, tracks/albums/artists/genres with cursor pagination, album/artist/
    genre detail, playlists (manual + smart rule editor), Needs review, metadata edit, upload
    drawer, persistent player bar and queue, settings with capabilities and sign-out.
  - `packages/design-tokens`: `design/tokens.json` → committed `tokens.css` and `tokens.json`;
    no raw visual values in the renderer. `packages/contracts/src/ipc.ts` declares the typed,
    Zod-validated IPC surface shared by main and preload.
  - AppImage packaging and NSIS configuration; Windows packaging is configured but not tested
    on the Linux development host.

M2 remains open on a **physical-device pass**: the Android client ships and its Jest, manifest
and APK gates run on CI, and the packaged desktop app has a Playwright E2E, but the upload
foreground service, the media notification, the lock-screen session and the expo-sqlite driver are
only proved on a phone (`docs/qa/TESTING.md` §8.4). The three desktop installers build on CI; they
are unsigned and have not been installed by anyone but the maintainer.

- **M1 backend (implementation of the frozen v1 contract):**
  - pnpm monorepo with `packages/contracts` (generated OpenAPI types + Zod request schemas),
    `packages/db` (Drizzle schema, SQL migrations, pg-boss queues, UUIDv7), `packages/fs`
    (path policy, sanitisation, container detection, hashing), `packages/config` and
    `packages/test-utils`.
  - `apps/api`: Fastify 5 server implementing auth, tracks, albums, artists, genres, uploads,
    imports, Range streaming, covers, playlists, smart collections and playback events. One
    error envelope, request ids, weak ETags, cursor pagination, idempotency keys, rate limits,
    security headers and a readiness probe.
  - `apps/worker`: resumable-upload assembly, `import.upload`, `import.scan`, `library.gc`,
    tag parsing with `music-metadata`, cover extraction with `sharp`, canonical file placement,
    transaction-safe indexing and retry/dead-letter behaviour through pg-boss.
  - `apps/api/src/cli.ts`: `reset-password`, `revoke-sessions`, `unblock`, `rescan`, `gc`.
  - `deploy/`: multi-stage Dockerfile (bundled `dist/` entrypoints), Compose stack with
    Postgres/api/worker, Caddy TLS profile and a backup script.
  - Tests: unit tests for paths/detection/rules/contracts and integration tests against real
    Postgres for auth rotation, uploads/imports, browse/edit/delete, Range/ETag streaming,
    playlists, smart rules, collections and playback dedupe.
  - CI workflow: docs links, contract drift, typecheck, lint, tests with a Postgres service and
    a Docker image build.


- **Documentation foundation (M0):**
  - `docs/ARCHITECTURE.md` — system context, container view, monorepo layout, data model,
    upload/streaming flows, cross-cutting concerns, risks.
  - 13 Architecture Decision Records (`docs/adr/`) covering toolchain, backend runtime, storage,
    auth, streaming, metadata/classification, client state, contract-first API, design tokens,
    testing, observability, recommendations, and the open license question.
  - `docs/product/PRODUCT_SPEC.md` and `docs/product/ROADMAP.md` — MVP scope, acceptance
    criteria, milestones M0–M4.
  - `docs/api/API.md` and `docs/api/openapi.yaml` — the HTTP contract, conventions, error codes,
    resumable upload protocol, streaming semantics.
  - `design/DESIGN.md`, `design/DESIGN_SYSTEM.md`, `design/tokens.json` and a self-contained
    `design/mockup.html` — UX flows, component specs, and a single source of truth for visual
    tokens.
  - `docs/qa/TESTING.md`, `docs/SECURITY.md`, and `docs/ops/*` — test strategy, threat model,
    deployment, CI/CD, observability, and the incident runbook.
  - `AGENTS.md`, `CONTRIBUTING.md`, `docs/GLOSSARY.md`, `.env.example`.

### Changed

- **Contract direction reversed in ADR-0014:** the reviewed OpenAPI document remains the source; TypeScript types are generated from it and Zod request schemas are checked against it. ADR-0008 is superseded on that point, not on contract-first.
- **`SmartRule.field` gained `metadataConfidence`** (additive within v1) so the seeded
  "Needs review" collection is expressible with the same closed rule vocabulary as every other
  collection. `docs/adr/0006` and `openapi.yaml` were updated together.
- **Failed-login counters are persisted in Postgres** (`login_failures`) instead of process
  memory, so a restart does not clear a lockout and `cli unblock` works across processes. The
  in-process limiter still handles short-window request throttling.
- **Container healthchecks use `GET /health`.** Readiness requires a Bearer token by contract;
  the Compose and quick-start probes were corrected accordingly.
- **Scope: playlists and smart collections moved from M3 into the MVP** (owner decision,
  2026-12-05). The API no longer marks `/playlists*` and `/collections*` as reserved; AC-26–AC-29
  define their acceptance. Roadmap effort and totals were re-estimated accordingly.
- **Design policy: restraint is normative.** `DESIGN.md` gains rules R1–R5 and a copy budget:
  no gradients, glows, shimmer or decorative blur; no helper text, subtitles or explainer
  paragraphs in the interface; icons and shapes before words. Tokens v1.2.0 removes the gradient
  group and `shadow.glow-accent` and adds flat cover colours (`color.artwork.*`).

### Deprecated

- Nothing.

### Removed

- Nothing.

### Fixed

- **The Dart client drift gate proves by regeneration.** The `mobile` job generated the client with
  `dart run swagger_parser --check` and trusted its exit code; it now runs the generator in write
  mode and fails on `git diff --exit-code -- apps/mobile/lib/api` plus an untracked-file check, the
  same `pnpm tokens` shape every other generated artefact uses, so a contract change that reached
  `docs/api/openapi.yaml` without a regenerated `lib/api/**` is a red job with the diff in the log.
  `--check` also compares the working tree rather than the committed one; see
  [`docs/adr/0016`](docs/adr/0016-dart-client-generation.md).

- **Streaming descriptor ownership:** the API now creates the read stream from the retained
  `FileHandle` instead of passing a raw fd from a collectable handle. The desktop playback E2E
  reproduced an `EBADF`/process exit when the handle was finalized mid-stream; the stream route
  now owns the descriptor for its lifetime and a repeated-range test covers it.

### Security

- Auth: Argon2id (OWASP baseline), rotating opaque refresh tokens hashed at rest, reuse
  detection that revokes the family, uniform `invalid_grant`, constant-time unknown-account
  verification and login lockout.
- Uploads: extension + magic-byte allow-list, sha256 dedupe, disk-space preflight, chunk
  `Content-Range` validation, checksum verification and no archive extraction.
- Files: every read/write goes through `resolveLibraryPath()` (traversal, control characters,
  Windows device names, symlink-escape checks, `O_NOFOLLOW`), and tag-derived path segments are
  sanitised.
- HTTP: empty CORS allow-list by default, security headers, redacted logs, request ids, rate
  limits and no stack traces in error responses.
- Containers: non-root user, read-only root filesystem, `cap_drop: ALL`,
  `no-new-privileges`.

---

## Release conventions

- The `Unreleased` section accumulates during a milestone; on release it is renamed to the
  version with the release date and a new empty `Unreleased` section is added on top.
- Entries are written for the **user**, not the committer: "Uploads resume after a dropped
  connection", not "refactor ChunkWriter".
- Security-relevant changes get their own subsection entry and a note in the release notes,
  even when small.
- The application version in `CHANGELOG.md`, `package.json` and the Docker image tag are the
  same string. The OpenAPI `info.version` is the contract version (`1.0.0` for the frozen v1
  document), not the server semver; `/server/info` reports both `version` and `apiVersion`.

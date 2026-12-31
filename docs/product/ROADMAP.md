# Roadmap

> Status: **Accepted** (2026-12-05) · Scope: M0–M4 · Companion to
> [`PRODUCT_SPEC.md`](PRODUCT_SPEC.md)
>
> Milestones are ordered by dependency, not enthusiasm, and each ends with something demonstrable
> end to end. Decisions live in [`../ARCHITECTURE.md`](../ARCHITECTURE.md) and
> [`../adr/`](../adr/README.md).

---

## 1. Effort assumptions

Stated up front so the numbers can be argued with instead of trusted.

- **One developer**, ~25 focused hours per week on this project, familiar with TypeScript and
  React, not learning either.
- **1 ideal week = 30 focused hours** (5 days × 6 h). At 25 h/week, one ideal week costs ~1.2
  calendar weeks; add a **30% buffer** for migrations, packaging, platform quirks and the docs that
  ship with the code. The calendar column below includes it.
- Design is not on the critical path: `design/DESIGN.md`, `tokens.json` and the mockup exist from
  M0, so M2 styles against a fixed token set.
- Estimates exclude: app store review, a public launch, translations, and M3/M4 items that are
  explicitly negotiable after `1.0.0`.

## 2. Milestone table

| Milestone | Goal | Ideal weeks | Calendar (with buffer) | Depends on |
| --- | --- | --- | --- | --- |
| **M0** | Documentation and contract complete enough to build from | 1.5 | 2 weeks | — |
| **M1** | Backend MVP: auth, upload → library → stream, playlists, deployed by Compose | 7.5 | 12 weeks | M0 |
| **M2** | Client MVP: desktop upload, browse, play, playlists | 9 | 14 weeks | M1 contract frozen |
| **M3** | Library UX: search, stats, organise | 6 | 9 weeks | M2 |
| **M4** | Analysis and recommendations: features, transcode cache, surfaces | 9 | 14 weeks | M1 `track_features` schema, M3 play events |

Total to `1.0.0` (M2 exit): **18 ideal weeks ≈ 28 calendar weeks**, call it seven months of
evenings. Full roadmap through M4: ~33 ideal weeks ≈ 51 working weeks, or ~56 calendar weeks once
the five-week post-`1.0.0` review gap is included. The gap between those numbers is the argument
for shipping `1.0.0` at M2 and treating M3/M4 as post-release work.

The M1/M2 numbers include playlists and smart collections, promoted from M3 by the owner on
2026-12-05 (~+0.5 week server, ~+0.5 week client, ~-1.5 weeks removed from M3).

### M0 — Documentation

**Deliverables**

- `PRODUCT_SPEC.md`, `ROADMAP.md`, `ARCHITECTURE.md`, ADR-0001…0013 (0012 proposed), `GLOSSARY.md`.
- `docs/api/API.md` + `docs/api/openapi.yaml`, complete enough to generate clients from (the
  generation itself is M1, once `packages/contracts` exists).
- `design/DESIGN.md`, `DESIGN_SYSTEM.md`, `tokens.json`, `mockup.html`.
- `docs/ops/DEPLOYMENT.md` (including the compose specification), `docs/qa/TESTING.md`,
  `docs/SECURITY.md`.
- `.env.example` with every mandatory variable listed and no usable defaults.

**Exit criteria** (all testable)

1. Every file linked from `README.md` exists; `markdown-link-check` (or an equivalent CI step)
   passes with zero broken relative links.
2. `openapi.yaml` passes a 3.1 linter and every endpoint named in `ARCHITECTURE.md` §7 appears in
   it, or the discrepancy is resolved in the same PR.
3. The mockup opens offline (`file://`, no network) and shows library, upload and player states.
4. The compose specification in `DEPLOYMENT.md` parses as valid YAML and its base and `tls`
   profile both `docker compose config` cleanly when extracted with a throwaway env file; the
   real files under `deploy/` are M1 deliverables. No application code exists; CI is green
   because it only lints and checks links.

**Not in M0:** any executable server, any dependency installation beyond tooling, any database
schema applied to a real database.

### M1 — Backend MVP

**Deliverables**

- `packages/db`: Drizzle schema, migrations, UUIDv7, `tracks.sha256` unique, `search_doc` vector.
- `apps/api`: auth (login/refresh/logout/me), library reads, `PATCH /tracks/{id}`, upload endpoints,
  import status, Range streaming, `POST /playback/events` (ingestion only, deduped on `(deviceId, eventId)`),
  `/health`, `/health/ready`, `/server/info`, `/server/stats`.
- Playlists: CRUD for manual and smart playlists, item append/insert/remove, full-permutation
  reorder (`PATCH /playlists/{id}/items`), and JSONB rule evaluation compiled to a `tracks` query
  with a closed field/operator enum ([ADR-0006](../adr/0006-metadata-and-classification.md)).
- `apps/worker`: `import.upload`, `import.scan`, `tags.write` and `library.gc` consumers with
  retries and a dead-letter table. M4 adds `media.derivative` (ADR-0021): the queue is created and
  worked only when `TRANSCODE_ENABLED` is true, so a v1 deployment still runs four consumers and
  nothing declares a queue it does not fill.
- Tag write-back ([ADR-0015](../adr/0015-tag-writeback.md), Accepted 2026-12-10): `PATCH /tracks/{id}` rewrites
  MP3/FLAC/M4A tags so the edit survives a rescan; other containers report `unsupported` instead of
  pretending the file changed.
- CLI: reset a password, rescan `data/library` (the account itself is seeded from env at first
  boot, per [ADR-0004](../adr/0004-single-user-auth.md)).
- `deploy/`: Dockerfile (one image, two entrypoints), compose with Postgres, optional Caddy TLS
  profile, backup script; CI runs lint, unit, integration against a Postgres service container,
  contract generation and the image build.

**Exit criteria**

1. On a clean host, `docker compose up -d` brings the stack to `health/ready: ok` in under 3
   minutes with images pulled; startup fails with a readable message when `JWT_SECRET` or
   `POSTGRES_PASSWORD` is missing.
2. `POST /auth/login` → `POST /auth/refresh` → `POST /auth/logout` works over HTTPS through the
   Caddy profile, including refresh-token reuse detection.
3. A scripted upload (small single-shot and a 3-chunk resumable file) reaches `done`, and the
   track is readable via `GET /tracks` within 60 s on the reference host.
4. `GET /tracks/{id}/stream` returns `206` for `Range: bytes=0-1023`, with `Accept-Ranges` and a
   stable `ETag`; total TTFB p95 < 300 ms on LAN.
5. Drop the Postgres schema, rescan `data/library`, and the track/album/artist list is identical
   (P1 in the spec). Play history is expected to be empty.
6. Killing the worker mid-import and restarting it leaves no orphan `tracks` row and no file
   referenced-but-missing.
7. A `.wma` upload returns `unsupported_codec`; a duplicate upload returns `alreadyExists: true`.
8. Browse p95 < 150 ms against a 2,000-track fixture, measured as in `PRODUCT_SPEC.md` §10.1.
   **Measured 2026-12-07**: p95 27.9 ms at 8 rps with api/worker/postgres each capped at 1 CPU /
   1 GB ([`LOAD_TEST.md`](../qa/LOAD_TEST.md)). The catalogue is 20 real imports plus 19 980
   SQL-inflated rows; the 10 rps ceiling is the account's read window, not a choice.
  Command: `pnpm bench:load --run`, browse phase (method and caveats in LOAD_TEST §4).
9. The client compiles from the generated TypeScript types of the committed OpenAPI document in CI.
10. A playlist is created via the API, 10 tracks are added, the order is replaced by a
    permutation, and a smart playlist whose rules match 3 fixture tracks returns exactly those 3;
    an invalid rule returns `validation_failed`.

**Not in M1:** any GUI client, text search, stats surfaces, transcoding, offline anything,
multi-library or folder watching.

### M2 — Client MVP

**Deliverables**

- `apps/desktop`: Electron main/preload/renderer, token custody in `safeStorage`, chunked upload
  worker in main (survives renderer reload), library browser, player with queue, and installers
  (AppImage + NSIS + an unsigned macOS DMG, all three built by the `desktop-package` CI matrix; the
  DMG is labelled "requires manual approval", per [`../ops/CI_CD.md`](../ops/CI_CD.md) §8).
  Auto-update is deferred to M3, but the update feed is generated from M2 so the channel is
  exercised: `latest-linux.yml`, `latest.yml` and `latest-mac.yml` are build artefacts and the CI
  job asserts each names a file that exists.
- Playlists: create/rename/delete, add and remove tracks, drag reorder (optimistic, rollback on
  failure), and a rules form for smart collections that shows the evaluated result before saving.
- Quality: one scripted E2E flow against a containerised server (connect → login →
  upload → browse → play → seek), and an error surface for every stable `code` the client can
  plausibly hit, mapped from the contract rather than written per screen.
- Play telemetry: one endpoint, one thin client, zero UI. Events are visible in `play_events`
  and returned by `GET /server/stats` as counts, but no stats screen ships until M3.

**Exit criteria**

1. Every acceptance criterion in `PRODUCT_SPEC.md` §7 is demonstrated on the reference environment,
   except the explicitly deferred M3 items (search, stats, shuffle, organise).
2. The 30-day dogfood in `PRODUCT_SPEC.md` §10.1 is completed and its numbers are recorded in the
   release notes, including the failures. *Completed and reported satisfactory by the owner on
   2026-12-10; the numbers live in the owner's log and are not restated here.*
3. `docker compose up` on a clean VPS to first play is under 5 minutes median, measured three
   times by someone following only `DEPLOYMENT.md` §2. The software half is measured (2026-12-07:
   12.79 s median from `up -d` to the first 206, three runs, local images —
   [`../ops/DEPLOYMENT.md`](../ops/DEPLOYMENT.md) §12.2); the clean-VPS, registry-pull and
   client-side halves are still unmeasured. *Method behind the 12.79 s: the scripted
   `docker compose up -d` sequence in §12.2 (three `down -v` runs to the first 206) — there
   is no one-line command for this number.*
4. The desktop client resumes an interrupted 500 MB upload after a process kill: the queue file
   keeps the acknowledged chunks, so a reopen continues from the last one instead of resending the
   file (AC-09). *Met at engine level: `apps/desktop/src/main/upload-engine.test.ts` covers the
   acknowledged-chunk round trip across a restart, the stop that clears the queue, and the rows
   that already imported. The 500 MB run on the reference host is not a separate measurement, and
   the physical-device half of this criterion was removed with the Android client
   ([ADR-0023](../adr/0023-desktop-only-client.md)).*
5. `1.0.0` is tagged, installable from the release page, and CI proves an upgrade from the last
   `0.x` snapshot against a copy of the dogfood database. ***Met except the dogfood copy
   (A26, 2026-12-12):** `bash scripts/upgrade-smoke.sh --image 0.1.0 0.1.1` ran locally green —
   the v0.1.0 image boots, three fixtures and a playlist are imported, the stack upgrades in
   place to the next image with ids unchanged, migrations 5 → 11 stable across an api restart,
   and a `Range` request answers 206 ([DEPLOYMENT §12.3](../ops/DEPLOYMENT.md)); the nightly
   `upgrade-smoke` job in `e2e-nightly.yml` runs the same command across the latest two tags
   from the workflow's own checkout. The remaining halves are owner-only: the upgrade against a
   copy of the dogfood database (needs the owner's copy) and O3, a real installed upgrade
   rolled back and played from. The tag itself is the owner's release decision (O10).*
6. The playlist flow from AC-26/AC-27 is demonstrated on the desktop client against the production
   image: create, add 10 tracks, reorder, define rules, restart the stack, order and membership
   unchanged.

**Owner record (2026-12-10).** The 30-day dogfood in criterion 2 finished and the owner judged it
satisfactory; its numbers are not recorded in this repository, so criterion 2 is answered by the
owner's statement and nothing here quotes a figure. macOS and Windows code signing are deferred on
the same date for the same reason (no certificate), so no release artefact is signed or notarised
([`PRODUCT_SPEC.md`](PRODUCT_SPEC.md) §6.1). The physical-device half of criterion 4 is gone with
the Android client ([ADR-0023](../adr/0023-desktop-only-client.md)).

**Not in M2:** auto-update, search, stats, organise, transcoding, sharing, web UI.

### M3 — Library UX

**Deliverables**

- `GET /search` with `tsvector` + `unaccent` + `pg_trgm`, ranked, cursor-paginated, typo-tolerant.
  Ranked and typo-tolerant, with one cursor per group; measured 2026-12-10 at p95 63.7 ms over
  229 requests at 20k tracks against the 200 ms exit criterion (met, §Exit criteria 1 and
  [`../qa/LOAD_TEST.md`](../qa/LOAD_TEST.md) §7.5; the earlier run5 measurement was 990.9 ms).
- Stats: per-track, per-album, per-artist, year-in-review style aggregate; `playCount` and
  `lastPlayedAt` derived from `play_events`. The year-in-review aggregate now has a consumer
  in the desktop Stats page, which renders its totals, its monthly rows (months with plays,
  titled by month name) and its top tracks, behind `stats.detail` and `features.statsDetail`.
- Playback and upload polish: shuffle/repeat modes, parallel chunk tuning, per-file retry, and a
  bandwidth cap. Shipped: shuffle/repeat and per-file retry (2 files in flight, 3 attempts per
  network step per file, `UploadEngineOptions` in `apps/desktop/src/main/upload-engine.ts`,
  `MAX_ATTEMPTS = 3`); the server decides the 8 MiB chunk at session creation, so no client tuning
  exists to do.
  **Deferred by the owner (2026-12-10): the bandwidth cap.** It needs a specified setting — a
  rate, whether it is per client or per server, and what happens to a file already in flight —
  before there is anything to implement; a hard-coded client throttle would be an unmeasurable
  number. Recorded in `PRODUCT_SPEC.md` §6.1.
- Organise library: dry-run diff, collision policy, apply as an explicit action. Implemented in
  v1: `GET /library/organise/plan`, `POST /library/organise/apply` and the `library.organise`
  worker job. The planner and the apply are tested on a reduced fixture (`TESTING.md` §2).
  **Measured 2026-12-10** on 20 000 real files: plan 341 ms for 20 000 moves with 0 collisions and
  0 blocked, apply 42.8 s (2.1 ms/track), and browse/stream p95 247 / 254 ms while it ran —
  [`../qa/TESTING.md`](../qa/TESTING.md) §6.1 for the method and the caveats.
- Multi-device resume (`GET /server/playback`): the desktop player offers another install's
  position as a one-shot toast and reports `positionMs` with every listen (2026-12-10). Writes stay
  online-only: with the Android client removed there is no offline playlist queue
  ([ADR-0023](../adr/0023-desktop-only-client.md)).
- Owner-requested post-1.0 slices shipped 2026-12-14: **MusicBrainz metadata enrichment**
  ([ADR-0024](../adr/0024-metadata-enrichment.md), enabled by default 2026-12-22 per
  [ADR-0026](../adr/0026-enrichment-default-on.md), automatic background backfill per
  [ADR-0027](../adr/0027-automatic-enrichment.md), artist biographies/photos per
  [ADR-0028](../adr/0028-artist-metadata-and-photos.md), Deezer/Wikipedia fallback per
  [ADR-0029](../adr/0029-fallback-enrichment-providers.md)) — `ENABLE_ENRICHMENT` is on by default
  with `ENRICHMENT_CONTACT` falling back to the project URL (an explicit contact is validated and
  non-placeholder; `ENABLE_ENRICHMENT=false` disables), the worker backfills artists, albums and
  tracks into `metadata_enrichments` through the low-priority `enrichment.fetch` queue with
  30-day `not_found` / 15-minute `unavailable` attempt windows and the three POST routes remain as
  manual refresh, capability `enrichment.musicbrainz` (both the capability and
  `features.externalEnrichment` gate the desktop Metadata section), artist enrichment adds a
  Wikipedia biography, aliases, genres, members, safe links and a cached Wikimedia photo served by
  `GET /artists/{artistId}/image`, the fallback to Deezer facts/photos/covers/popularity and
  Wikipedia/Wikidata biographies when MusicBrainz has no match or is unavailable with strict
  normalised-name matching and per-data provenance, `GET /albums/{albumId}/cover` for cached
  external covers, no lookup runs in the import transaction and no Cover Art Archive image is
  downloaded; and **upload integrity validation with silent FLAC repair**
  ([ADR-0025](../adr/0025-import-integrity-repair.md)) — every assembled upload is decode-validated
  before indexing, a repairable FLAC is losslessly repaired and re-indexed with its new digest,
  and unrecoverable or non-FLAC corrupt files fail as `file_damaged` (shown as `Damaged`).

**Exit criteria**

1. Search returns the expected track in the top 3 for 50 hand-written queries over the 2k fixture,
   p95 < 200 ms, and browse p95 stays under 250 ms while 200 files are importing. *Correctness:
   met on the 60-track suite, and a 2026-12-10 load run added top-3 over the 20k fixture for five
   benchmark queries — 0 misses. Latency: **met.** Measured 2026-12-10 (run7, after the per-branch
   candidate caps of LOAD_TEST §7.5) at p95 63.7 ms over 229 requests at 1.9 rps — worst query kind
   (artist) 68.6 ms, 0 empty results, 0 top-3 misses, 0 errors, 0 × 429 — against the 200 ms target
   on the capped stack; the earlier run5 measurement was p95 990.9 ms over 139 requests with
   Postgres at 102 % of its 1 CPU cap, and §7.5 keeps that cause and the fix. The "while 200 files are
   importing" half is **met on the load fixture**: measured 2026-12-10 at browse p95 23.5 ms over
   798 browse requests at 250 ms pace while 200 files imported in 199.7 s (60.1/min), 0 errors,
   0 × 429, no browse-visible head-of-line blocking (run6), and re-measured on the combined run7 at
   p95 25.0 ms over 801 browse requests while 200 files imported in 200.3 s (59.9/min) —
   [`../qa/LOAD_TEST.md`](../qa/LOAD_TEST.md) §7.7, including its caveats (small fixture files,
   paced enqueues, and phases run sequentially — the 250 ms number was taken without the browse
   burst running, its single browse client alone at 250 ms pace, not concurrent with the 8 rps
   burst).* Commands: `pnpm exec tsx scripts/load-test.ts --run --browse-under-import`
  (search 63.7 ms, run7) and `pnpm exec tsx scripts/load-test.ts --run --browse-under-import-only`
  (browse 23.5 ms run6; 25.0 ms in the combined run7).
2. Stats screens match a hand-written SQL ground truth for 10 tracks, including a track played
   twice in one session. *Evidence: `apps/api/test/integration/stats-resume.test.ts`
   («per-track stats match the hand-written SQL ground truth»), re-run green 2026-12-11.
   Command: `npx vitest run apps/api/test/integration/stats-resume.test.ts`.*
3. Organise library on the 2k fixture produces a dry-run diff, then applies with zero name
   collisions on a case-insensitive volume, while browsing and playing stay responsive (no
   head-of-line blocking between worker and API). *Measured 2026-12-10 on 20 000 real files:
  20 000 moves planned in 341 ms, 0 collisions, 0 blocked, applied in 42.8 s; browse p95 247 ms and
  64 KB Range p95 254 ms during the apply ([`../qa/TESTING.md`](../qa/TESTING.md) §6.1;
   commands `pnpm seed:real`, then `pnpm bench:organise`). Met on
   throughput and responsiveness; **the case-insensitive volume is not proven here** — the host's
  ext4 is case-sensitive, so that half rests on `packages/fs/src/organise.test.ts`.*

**Not in M3:** audio analysis, transcoding, recommendations, cloud metadata enrichment as a default
or automatic at import. MusicBrainz enrichment shipped on 2026-12-14 as an owner-requested
post-1.0, opt-in slice ([ADR-0024](../adr/0024-metadata-enrichment.md)); upload integrity
validation and silent FLAC repair shipped the same day
([ADR-0025](../adr/0025-import-integrity-repair.md)).

### M4 — Analysis and recommendations

**Deliverables**

- `track_features` populated by `essentia.js` in the worker (BPM, key, energy, valence, loudness,
  danceability) plus a 512-dim embedding for similarity, low-priority backfill queue, progress
  visible in `/server/stats`; budget 1–3 s per track single-threaded ([ADR-0012](../adr/0012-recommendations-approach.md)).
  **Measured 2026-12-10: 10–12 s per 180 s track on an uncapped host and 28.9 s through the
  pipeline under the 1 CPU cap** — 2.1 tracks/min, not 20–60. The 1–3 s budget is not what
  `essentia.js` costs at 44.1 kHz on a whole file ([`../qa/TESTING.md`](../qa/TESTING.md) §6.1).
  *Amended 2026-12-10 ([ADR-0012](../adr/0012-recommendations-approach.md)): the budget above is
  replaced by the measured cost qualified per window at the unchanged 44.1 kHz decode
  (whole-decode 10.28 s/track host / 24.99 s/track capped steady-state on a 180 s fixture;
  **the 1–3 s/track budget was never met for whole-file analysis and is superseded, not
  claimed met**), and analysis now summarises the loudest window
  (`ANALYSIS_WINDOW_SECONDS`, default 20 — the longest window measured above exit criterion
  1's 13.19 tracks/min under the cap: 16.26 tracks/min capped bench, 16.27 tracks/min through
  the capped pipeline; window 30 measured 12.00 and window 60 6.56 tracks/min capped). The
  22 050 Hz candidate was rejected (probe BPM 74.9 vs 112.0 at 44.1 kHz). Feature quality at the
  20 s default was then measured on a stated sample (2026-12-11, TESTING §6.1): 12 real MP3s
  (11 music + 1 ambient control), median |ΔBPM| window-20 vs whole-file 0.2 on the music
  tracks, 8/11 within 1.0 BPM, largest music disagreement 2.8 BPM (ambient control 16.4 BPM);
  commands `pnpm bench:analysis --source <mp3> --count 1 --window 20` and `--window 300` per
  track. Library-wide quality equivalence is not claimed.*
- Transcode cache: `derived/transcode/{sha256}/{profile}.{ext}` for ALAC, APE, WMA, DSD; API serves
  or redirects; cache eviction by least-recently-used with a size cap. This milestone introduces
  the `media.derivative` queue and its consumer together — M1 ships neither.
- Recommendation surfaces: "Start radio" from a track/artist/album, "Forgotten favourites",
  "Discovery" mix. Every row carries a `reason` (`similar_to`, `because_you_play`, `rediscover`)
  and the UI states it; content features first, behavioural signals second, no collaborative
  filtering with one user ([ADR-0012](../adr/0012-recommendations-approach.md)). Served by the API
  and shipped in the desktop client: the *For you* chip and the `/for-you` route list Forgotten
  favourites and Discovery, and radio is seeded from a track, an album or an artist in the desktop
  client — the track panel, the album page and the artist page all offer `Play radio` — behind the
  `recommendations` capability; every row shows its reason as a badge. The ranking uses stored
  metadata and play history, and since 2026-12-10 track-seeded radio also reads `track_features`: `similar_to`
  orders by cosine similarity over the stored embedding (same analysis window only), falling
  back to metadata similarity when the seed track has no comparable `done` row (ADR-0012 signal
  1; album/artist seeds keep the metadata ordering).

**Exit criteria**

1. Audio features exist for ≥ 95% of a 2k library within 24 h of a backfill run on the reference
   host, and the job resumes after a restart without recomputing finished tracks. *Resume: met
   (`features.analyze` skips a `done` row before decoding; the sweep re-enqueues only what is
   unfinished). Coverage in 24 h: **not met.** Measured 2026-12-10 at **2.1 tracks/min** through
   the pipeline under the 1 CPU cap (28.9 s per 180 s track, worker saturated): ≈2 900 tracks in
   24 h = **14.5 %** of the 20 000-track stress figure that measurement ran on, against 95 % →
   roughly 161 h for a library that size; the criterion itself is stated at the 2 000-track
   reference library of [PRODUCT_SPEC §10.1](PRODUCT_SPEC.md)
   ([`../qa/TESTING.md`](../qa/TESTING.md) §6.1). *Window amendment and capped re-run
   2026-12-10: loudest-window analysis (default 20 s) measured at **16.27 tracks/min through
   the capped pipeline** over 40 real 180 s files (143.8 s first→last `analyzed_at`, 40/40
   `done`), ≈23 400 tracks in 24 h against the ≈1 900 a 95 % pass of the 2 000-track reference
   library needs (19 000 at the 20 000-track stress figure) — coverage in 24 h is **met at
   fixture scale** (one generated sine fixture; the full 2 000-track capped sweep, ≈2 h,
   was not run — registered **open (A2)** in [PRODUCT_SPEC §6.1](PRODUCT_SPEC.md) with the
   missing artefact named, one completed capped sweep record (≈2 h wall-clock at
   16.27 tracks/min: `pnpm seed:real` at `SEED_COUNT=2000` under the `deploy/loadtest`
   overlay, sweep triggered by a worker restart; TESTING §6.1). Quality check widened
   2026-12-11 from three tracks to a stated sample of 12 real MP3s: on the 11 music
   tracks median |ΔBPM| window-20 vs whole-file is 0.2, 8/11 within 1.0 BPM, largest
   disagreement 2.8 BPM, plus one ambient control at 16.4 BPM — a stated-sample result,
   not library-wide quality equivalence, and content-dependent cost on music is measured
   on that sample (host-uncapped) rather than at the 2 000-track scale under the cap; TESTING §6.1,
   §12.1).* Commands:
   `pnpm bench:analysis --window <N> --count 6` for the per-window rates; the
   capped-pipeline sweep is the TESTING §6.1 method (`pnpm seed:real` +
   `deploy/loadtest` overlay, sweep triggered by a worker restart).
2. A "Start radio" request returns 20 items, each with a `reason`, excludes the seed track, and
   the endpoint p95 < 300 ms. *Measured 2026-12-10: p95 37.8 ms over 100 requests at 4 rps, 20
   items on 100/100, a `reason` on every row, the seed track absent, 0 errors, 0 × `429`
   ([`../qa/LOAD_TEST.md`](../qa/LOAD_TEST.md) §4.5). Met. Command:
   `pnpm bench:load --run`, recommend phase.*
3. An ALAC file that was rejected at import in M1 now plays after the transcode job completes, and
   the second play is served from cache without invoking ffmpeg (assert on worker log).
   *Evidence: `apps/api/test/integration/transcode.test.ts` — first play spawns ffmpeg
   exactly once (`ffmpegRuns()` 1), second play leaves the count unchanged; re-run green
   2026-12-11. Command: `npx vitest run apps/api/test/integration/transcode.test.ts`.*
4. Recommendations are evaluated offline against held-out play history: at least 30% of the top 20
   for a given week were actually played in the following week, recorded honestly even if it fails.
   *Measured 2026-12-10 (`pnpm bench:recommendations`,
   [`TESTING.md` §6.2](../qa/TESTING.md)): **70.0 % completed-only (14/20; any-play also 14/20) at
   week 8 — met at fixture scale on synthetic history** against the 30 % target, on a 240-track
   seeded catalogue with 56 training days and one held-out week (687 training plays / 171 distinct
   tracks; held-out 90 plays / 57 distinct, 51 completed-only; 21.3 % completed / 23.8 % any-play
   random baseline; completed-only 45.0-65.0 % across five seeds). The top 20 is the shipped
   recency-weighted `because_you_play` ranking (`mostPlayedTrackIds`), called directly with the
   boundary as `asOf`, and the exact 14/20 plus the 30 % floor are asserted on the frozen seed.
   This is not precision on real listening: no real `play_events` history exists on the measuring
   host, so the same split against real history remains the recorded follow-up in TESTING §11.1;
   the criterion is met on the synthetic fixture, and that wording is the same in both documents.*

**Not in M4:** collaborative filtering across users (impossible with one user), a hosted
recommendation service, any model that cannot run on a Pi 5 within a nightly budget.
**Owner-requested post-M4 slice shipped 2026-12-31: Soulseek acquisition (opt-in).**
[ADR-0031](../adr/0031-soulseek-acquisition.md) adds server-side search and downloads through an
operator-run slskd companion (`SOULSEEK_ENABLED=false` by default, bundled `soulseek` compose
profile or external, no shares, no published ports): async search polling with normalised
results, a durable `soulseek_downloads` queue with progress/cancel/retry, validation through the
existing import pipeline and a non-blocking suspected-lossy confirmation before indexing. The
desktop Adds a capability-gated Downloads page (`soulseek` + `features.soulseek`). Tests cover the
flow against an injected fake companion; live-network verification is the owner-only row in
PRODUCT_SPEC §6.1 / TESTING §11.1.

**Owner-requested post-M4 slice shipped 2026-12-31: song lyrics (ADR-0032).** `ENABLE_LYRICS`
(default `true`, independent of `ENABLE_ENRICHMENT`) advertises the `lyrics` capability and
`features.lyrics`; `GET /tracks/{trackId}/lyrics` is a cache read over `track_lyrics` whose miss
enqueues one deduplicated `lyrics.fetch` job and answers 404 `details.reason: lyrics_pending`,
and `POST /tracks/{trackId}/lyrics/refresh` is the manual refresh (10/min per account). The
provider chain is LRCLIB primary (synced LRC + plain, strict name + ±2 s duration match) with
lyrics.ovh fallback (plain); both hosts are in the exact outbound allow-list behind the guarded
1 req/s client, and failed lookups use 30-day `not_found` / 15-minute `unavailable` attempt
windows. The desktop Now Playing overlay gains a full synced lyric view (active line highlighted
and auto-centred, transport pinned) and a one-line live subtitle. No library-wide backfill.


## 3. Why this order

**M0 before M1.** The expensive mistakes in this project are in the contract and the data model,
not in the handlers. Freezing `tracks.sha256`, `album_artist` and the upload/import split on paper
costs a week; discovering them after the client exists costs a month and a migration. The
architecture's own rule applies: change the shape of the system, change `ARCHITECTURE.md` and add
an ADR in the same PR.

**M1 before M2.** *Don't build a client before the contract is frozen.* A client against a moving
endpoint set pays every API tweak twice, once in the server and once in the client, by one person.
M1 also proves the hard part — resumable upload, import idempotency, Range streaming — with `curl`
and tests, where failures are cheap to read.

**M2 before M3.** *Don't optimise before measuring.* M3 is full of things that feel urgent
(search, stats, organise) and are guesses until the owner has used the client for a month. The
30-day dogfood at M2 exit produces the data that ranks M3 work: which browse screen is actually
slow, how often uploads fail, whether the library is even big enough to need search.

**M3 before M4.** *Don't build recommendations before the library can be filled.* Recommendations
need (a) enough tracks to rank, (b) play events to learn from, and (c) audio features for tracks
with no history. M2 provides (a) and starts collecting (b); M3 makes (b) legible through stats;
M4 provides (c). Doing M4 earlier produces a recommender over 200 tracks and a demo that cannot
be distinguished from random.

**M4 last, and optional.** It is the second differentiator and the least load-bearing: a working
upload + play loop is a product; recommendations are what make it worth keeping after year one.
`1.0.0` ships without them on purpose.

## 4. Vertical-slice principle

Every milestone ends with a demonstrable path through the whole system, exercised by a human:

| Milestone | The demo, in one sentence |
| --- | --- |
| M0 | Open the mockup, read the contract, deploy nothing. |
| M1 | `curl` an upload, watch the job finish, stream the track with `Range` through Caddy. |
| M2 | Install the desktop app on a laptop, upload from it, play from it, build a playlist. |
| M3 | Search for a track, read its play stats, apply a dry-run organise plan. |
| M4 | Reject an ALAC file in M1 terms, play it after M4, get 20 explained recommendations. |

Corollaries, enforced at review:

- No milestone may consist only of schema, only of UI, or only of infrastructure.
- A feature that cannot be demonstrated on the reference environment is not done, even if its unit
  tests pass; anything that only works on the developer's machine counts as broken.

## 5. Release and versioning plan

| Version | When | What it means |
| --- | --- | --- |
| `0.x.y` | M1, internal M2 snapshots | No compatibility promise. Tags exist so dogfood builds are identifiable; breaking changes are expected and unannounced. `0.x` is not for anyone but the owner. |
| `1.0.0` | M2 exit | First usable release: auth, upload, browse, play on the desktop client. `1.0.0` is a promise that `1.x` will not break the client or the database without a migration path. |
| `1.1.x` | M3 exit, patches until M4 | Additive: search, stats, organise library. Same `/api/v1`; new capability keys. |
| `2.0.0` | M4 exit, **only if** the API breaks | Audio features and transcode change payload shapes additively; breaking `/api/v1` is not planned. If it happens, the deprecation and overlap policy in [`../api/API.md`](../api/API.md) governs it, and the desktop client must ship support for v1 and v2 during the overlap. |

Rules that hold at every release:

- **The API version is in the URL** (`/api/v1`) and the server advertises `capabilities` in
  `/server/info`. Clients feature-gate on capabilities, never on version strings, so a newer server
  with an older client stays usable ([`../ARCHITECTURE.md`](../ARCHITECTURE.md) §11).
- **Additive within a major.** New fields and endpoints are fine; removing or renaming one is not.
  The full versioning policy — including the deprecation window, which this document does not
  redefine — is in [`../api/API.md`](../api/API.md).
- **Migrations are forward-only and shipped with the release.** A tag must be upgradeable from the
  previous tag with `docker compose pull && docker compose up -d`, and the upgrade is tested in CI
  against a database restored from the previous release.
- **Generated clients are a release gate.** A contract change that leaves a stale generated TS or
  generated file fails CI; the client is never hand-edited back into agreement.
- **Every release note lists what broke**, including dogfood failures from §10.1 of the spec. A
  release note that only lists features is incomplete.

## 6. Definition of done for the MVP

A human with the repo, a clean VPS (4 vCPU / 8 GB, Docker installed, a domain pointing at it) and
27 minutes. Each step has a time box; if a box is exceeded, the MVP is not done, regardless of
test results.

| # | Step | Time box | Pass condition |
| --- | --- | --- | --- |
| 1 | `git clone`, `cp .env.example .env`, set `POSTGRES_PASSWORD`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | 2 min | File saved; no other edits |
| 2 | `docker compose -f deploy/docker-compose.yml --profile tls up -d`, watch logs | 4 min | `GET https://<domain>/api/v1/health/ready` returns ok within 3 min of pull completing |
| 3 | Install the desktop client, enter the URL, log in | 3 min | Library screen renders (empty state), no console errors |
| 4 | Upload one 40 MB FLAC, then a folder of 10 MP3s; kill the app at ~50% of the FLAC, reopen | 8 min | FLAC resumes and finishes; all 11 tracks appear; per-file states were visible throughout |
| 5 | Play a track, seek to the middle, queue the next album, skip forward and back | 3 min | Audio within 500 ms; seek within 400 ms; queue order is disc/track |
| 6 | Upload a `.wma`, then re-upload an existing MP3 under a new name | 1 min | `unsupported_codec` with a readable message; `alreadyExists` with a link to the existing track |
| 7 | Edit a track's title, restart the stack (`down && up`) | 3 min | Edit persisted; the file on disk was not renamed |
| 8 | `pg_dump` + `tar` the library, restore into a fresh stack, then drop the DB and rescan | 3 min | Track count matches after restore and after rescan; library plays; no manual SQL |

Total: 27 minutes. A failure at any step blocks the tag; there is no "known issue" exemption for
steps 2, 4, 5 or 8.

## 7. Timeline

```text
wk   0       8       16      24      32      40      48      56
     |-------|-------|-------|-------|-------|-------|-------|----
M0   ##
M1     ############
M2                 ##############  → 1.0.0
M3                                     #########  → 1.1.0
M4                                              ##############  → 2.0.0
```

Drawn from the calendar column in §2 at 25 h/week with the 30% buffer; one character is one week.
`2.0.0` sits at week 56 and only happens if `/api/v1` breaks. The five-week gap after `1.0.0` is
deliberate: it is the window where the owner uses the product without a milestone, and the only
honest source of M3 priorities.

## 8. Schedule risks

| Risk | Early warning | Response |
| --- | --- | --- |
| Upload pipeline overruns (chunking, resume, flaky links) | M1 exit criteria 3–6 slip by more than a week | Cut folder upload to "sequential files" for M2; keep resume. Correctness first, concurrency later. |
| The client drifts from the contract | A generated type or a route is hand-edited back into agreement | Stop and regenerate; the generated types and the token artefact are the only sanctioned path. |
| M2 dogfood fails the "would I stop using Spotify" gate | Owner still reaches for a streaming service in week 3 | Do not start M3. Interview the behaviour: is it upload, browse or playback that loses? Fix that, re-run a 2-week dogfood. |
| Burnout | Two consecutive weeks with no merged milestone work | Ship a smaller M2 slice (browse and play before upload polish), or park M3/M4 indefinitely. `1.0.0` without stats is still the product's reason to exist. |

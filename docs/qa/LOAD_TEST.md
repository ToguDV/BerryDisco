# Reference-host load test

> Status: **Measured** (2026-12-07, re-run 2026-12-10; browse-under-import phase measured
> 2026-12-10) · Records runs of `scripts/load-test.ts`
> against a capped stack, not a promise about production. Re-run it; do not cite it as a trend.

Scope: three devices of one account, ten minutes, against `api`, `worker` and `postgres` each
capped at **1 CPU / 1 GB**. It answers [ROADMAP](../product/ROADMAP.md) M1 exit criterion 8
(browse p95 < 150 ms at 2k tracks), M3 exit criterion 1 (`GET /search` p95 < 200 ms) and M4 exit
criterion 2 (radio p95 < 300 ms), plus the M2 compose-to-first-play criterion, and it reports where
the stack bends first. **Search met its target on the re-run at p95 63.7 ms** (run7; §4.5 and §7.5).
The acceptance target was lowered from 20 000 to 2 000 tracks on 2026-12-12, because the owner's library is smaller than the stress figure. The runs recorded below were taken at 20 000 and are kept as a stress case: read them as a lower bound, not as the target scenario. The scripts default to `LOADTEST_INFLATE_TO=2000` and `SEED_COUNT=2000` from that date.

The second half of M3 exit criterion 1 (browse p95 < 250 ms while 200 files are importing) is measured
by the opt-in browse-under-import phase: **met on this fixture at p95 23.5 ms (run6) and 25.0 ms (run7)** — §7.7.

Neighbours: [PRODUCT_SPEC](../product/PRODUCT_SPEC.md) §10.1 owns the target definitions,
[API](../api/API.md) §11 owns the rate limits, [ARCHITECTURE](../ARCHITECTURE.md) §10 owns the
cross-cutting numbers, [TESTING](TESTING.md) §11.1 owns what this host cannot verify.

## 1. Verdicts, in one table

| Documented target | Source | Measured under the caps | Verdict |
| --- | --- | --- | --- |
| Library browse p95 < 150 ms @ 2k tracks | M1 exit 8, PRODUCT_SPEC §10.1 | **p95 27.9 ms** on `GET /tracks` (worst of the browse set), 60 s at 8 rps after a 10 s warmup (2026-12-07); **29.6 ms** on the re-run (2026-12-10) | **Met** — but see §7.1: the 50 rps the spec names cannot be issued |
| Stream start TTFB p95 < 300 ms on LAN | M1 exit 4, PRODUCT_SPEC §10.1 | **p95 3.2 ms** TTFB over 150 Range requests, loopback (2026-12-07); **5.2 ms** on the re-run | **Met on loopback only**; no LAN hop was involved, so this is a floor |
| `GET /search` p95 < 200 ms @ 2k tracks | M3 exit 1 | **p95 63.7 ms** over 229 requests, 120 s at 1.9 rps — the contract's 120/min ceiling — worst query kind (artist) 68.6 ms, 0 empty results, 0 top-3 misses (2026-12-10, run7; §7.5 keeps the earlier 990.9 ms run5 measurement and its cause) | **Met** |
| Browse p95 < 250 ms while 200 files are importing | M3 exit 1 (second half) | **p95 23.5 ms** over 798 browse requests at 250 ms pace; 200/200 files imported in 199.7 s (60.1/min), 0 errors, 0 × 429 (2026-12-10, run6); **p95 25.0 ms** over 801 browse requests, 200/200 imported in 200.3 s (59.9/min) on the combined run7 (2026-12-10) | **Met on this fixture** — the imported files are the small committed fixtures (§7.7), and enqueues are paced so the shared read window cannot refuse browse reads |
| Radio p95 < 300 ms, 20 items each with a `reason`, seed excluded | M4 exit 2 | **p95 37.8 ms** over 100 requests at 4 rps; 100/100 returned 20 items, 100/100 labelled every row, 0 seed hits, 0 errors, 0 × `429` (2026-12-10) | **Met** |
| `docker compose up` → first play < 5 min | M2 exit 3 | **12 s** from `up -d` to `GET /health` 200 with volumes empty and the image pulled; the first streamed byte arrived 15 ms after the load run began (its login and its 3.8 MB upload+import happened during seeding, before the run) | **Not the documented procedure** (a person following only DEPLOYMENT.md §2, three attempts, median, first frame in the desktop client). The stack starts far inside 5 minutes; that is all this shows |
| Import throughput > 40 tracks/min (Pi 5) | PRODUCT_SPEC §10.1 | 7/7 uploads settled during the load, **median 2 032 ms per file** end to end (≈29.5 files/min, serial from one device), 20 files in ≈40 s during seeding (2026-12-10) | **Not comparable**: this host is not a Pi 5 and ran the two containers with `WORKER_CONCURRENCY=2` |
| Upload success rate > 99 % | PRODUCT_SPEC §10.1 | 20/20 during seeding, 7/7 during the load, 0 failed | Met, on clean small fixtures, n = 27 |

No documented target was missed on run7. Nothing below restates a target to make it fit — the run5
search number stands in §4.5 and §7.5 as the measurement that prompted the fix, and §7.5 records
the re-run that closes it.

The browse, TTFB and compose numbers are `run4` (2026-12-07); the search and radio numbers are
`run5` (2026-12-10), the first run that had those two phases. The browse-under-import numbers in
§7.7 are `run6` (2026-12-10), the first run of the opt-in `--browse-under-import-only` phase: a
5-file smoke run of the same phase preceded it on the same stack
(`LOADTEST_BUI_FILES=5 pnpm bench:load --run --browse-under-import-only`, every other knob at its
default), which is why run6's catalogue held 20 205 tracks at the end (20 000 seeded + 5 smoke +
200 measured). Run7 (2026-12-10) is the combined `--run --browse-under-import` re-run against the
search fix: 20 000 seeded tracks, 20 207 at the end, with the search numbers in §4.5/§7.5 and the
browse-under-import numbers in §7.7. Three earlier runs are described in
§9 because they are how two harness bugs were found, not because their numbers mean anything.

## 2. What was measured, exactly

The generator (`scripts/load-test.ts`, `--run`) starts three clients of the **single** account —
all three are desktop clients, the only client there is — and
lets each one behave like a device, all concurrently for 600 s:

| Device | Behaviour | Cadence |
| --- | --- | --- |
| A "desktop" | Continuous playback of one imported 4-minute, 128 kbps CBR track over `GET /tracks/{id}/stream`, `Range` requests of 4 s of audio (64 000 bytes), plus an album page (`GET /albums/{id}` and `GET /tracks?albumId=`) | a Range request every ~4 s paced at the file's bitrate, a fresh `Range` seek into a random offset every 30 s, album page every 60 s |
| B "laptop" | Browse loops: `GET /tracks` (cursor pagination, `sort=title` and `sort=-addedAt`), `GET /albums`, `GET /albums/{id}`, `GET /artists`, `GET /tracks?artistId=`, `GET /genres`, `GET /auth/me`; playlist pull and reorder; one real `POST /auth/refresh` at the midpoint | one request per 250 ms ± 60 ms, playlist pull every 60 s, `PATCH /playlists/{id}/items` every 180 s |
| C "laptop 2" | Upload of a real fixture through `POST /uploads` → chunk `PUT` → `complete` → `import.upload`, batched play telemetry, playlist create/add/reorder/rename | an upload every 90 s, 10 play events every 30 s, playlist work every 5 min |

Every request records status, rate-limit headers and wall time per **endpoint and phase**, so a
`429` from the deliberate probe cannot leak into a browse p95. Percentiles are nearest-rank over
the recorded durations; `p95` is the value at `floor(0.95 × n)`.

The phases run back to back in execution order; five run by default and the fifth is opt-in:

1. **devices** — 600 s, the three clients above. This is the "normal-but-slightly-aggressive
   household" load.
2. **burst** — the documented browse measurement, at the highest rate the contract permits: 8 rps
   for 70 s, the first 10 s discarded (PRODUCT_SPEC §10.1 asks for a 60 s window after warmup).
3. **search** — `GET /search` for 120 s at 1.9 rps, the contract's 120/min bucket (API.md §11)
   padded just under so the limiter's fixed window cannot answer `429` and flatter the p95. Five
   fixed queries rotate, one per result shape: an exact title, an artist, an album, a misspelt
   title and two words in lower case. Each has an expected row, and a response without it in the
   first three of its group counts as a top-3 miss. M3 exit criterion 1.
4. **recommend** — 100 `GET /recommendations/radio` requests at 4 rps, alternating real track and
   album seeds with `limit=20`. Every response is checked for the criterion's three properties
   beside latency: twenty items, a `reason` on every row, and the seed track absent. M4 exit
   criterion 2.
5. **browse-under-import** (opt-in only: `--browse-under-import`, or
   `LOADTEST_BROWSE_UNDER_IMPORT=1`; `--browse-under-import-only` runs it alone) — 200 real files
   (default `LOADTEST_BUI_FILES`) queued through `POST /uploads` → chunk `PUT` → `complete` with
   no per-file polling by the uploader, while a browse client issues one browse read every
   250 ms (`LOADTEST_BROWSE_PACE_MS`). Enqueues are paced (`LOADTEST_BUI_ENQUEUE_PER_SECOND`,
   default 2/s) and the pending count is capped (`LOADTEST_BUI_QUEUE_TARGET`, default 8) so the
   combined rate — 4 browse reads/s plus 2 files/s × the two windowed upload calls — stays
   inside the 600/min `auth-read` window and a `429` cannot contaminate the p95. The import
   window runs from the first enqueue to the last terminal import observed through the batch
   poll (`GET /imports?ids=`). Browse samples are counted only when issued inside that window
   — at or after the first enqueue and at or before the last terminal import; samples issued
   outside it are excluded from the probe. M3 exit criterion 1, second half — §7.7. Its `headOfLine`
   evidence in the JSON report is window-scoped: the sampler's sample counts are snapshotted at
   the phase boundary and the `window*` maxima cover only samples taken inside the window, so a
   combined `--run --browse-under-import` run does not attribute the devices/search/radio phases
   to the import window.
6. **probe** — 15 rps for 75 s, which is *over* the documented limit on purpose, to find the wall
   instead of assuming where it is. It runs last — after browse-under-import when that phase is
   enabled, matching `scripts/load-test.ts` — because it deliberately spends the shared
   `auth-read` window.

While the phases run, a sampler records `docker stats` (`--no-stream`, ~10 s apart), `pg_stat_activity`
and the pg-boss/`import_jobs` depths; after the probe, `docker inspect` for `RestartCount` and
`OOMKilled`.

## 3. The environment and the exact limits

| Item | Value |
| --- | --- |
| Project | `berrydisco-load` (`docker compose -p berrydisco-load`), torn down with `down -v` |
| Compose files | `deploy/docker-compose.yml` + `deploy/loadtest/docker-compose.load.yml` (unmodified base) |
| Image | `berrydisco:0.1.0`, the production image, `node dist/server.js` and `node dist/worker.js` |
| Postgres | `postgres:16.9-alpine`, the shipped flags (`shared_buffers=256MB`, `max_connections=50`, `work_mem=8MB`) |
| Limits | `api`, `worker` **and** `postgres` each `cpus: "1.0"`, `mem_limit: 1g` (1 073 741 824 B) |
| Host ports | `127.0.0.1:18181` → api 8080, `127.0.0.1:18182` → postgres 5432 |
| `.env` | throwaway, generated for the run (`openssl rand -base64 48` for `JWT_SECRET`, random `POSTGRES_PASSWORD` and `ADMIN_PASSWORD`), gitignored, deleted with the stack |
| Worker | `WORKER_CONCURRENCY=2` (the `.env.example` default), `DATABASE_POOL_MAX=10` |
| Data | named volume `loaddata` for `/data`; `pgdata` for Postgres. Both removed by `down -v` |
| Host | 12 vCPU, 15 GB RAM, local SSD, Docker 29.9.1, Node 24.14.0 running the generator |
| Catalogue | **20 000 tracks** at the start of the run, 20 007 at the end (the 7 uploads the run itself imported) |

The host is *not* the reference VPS in PRODUCT_SPEC §10.1 (4 vCPU / 8 GB) and not a Pi 5. The
container caps are the point: they are what a small VPS or a NAS gives one application, and they
are enforced by cgroups regardless of what the host has.

## 4. The numbers

### 4.1 Three devices, 600 s (phase 1)

| Endpoint | n | p50 ms | p95 ms | p99 ms | max ms | errors | 429 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /tracks` | 292 | 9.2 | 12.6 | 14.1 | 14.7 | 0 | 0 |
| `GET /tracks?sort=addedAt` | 292 | 21.6 | 27.0 | 30.3 | 32.7 | 0 | 0 |
| `GET /tracks?albumId=` | 302 | 9.4 | 11.4 | 12.9 | 17.9 | 0 | 0 |
| `GET /tracks?artistId=` | 291 | 4.6 | 6.5 | 9.6 | 12.8 | 0 | 0 |
| `GET /albums` | 292 | 7.2 | 15.7 | 23.4 | 51.8 | 0 | 0 |
| `GET /albums/{id}` | 302 | 1.8 | 2.6 | 3.3 | 4.3 | 0 | 0 |
| `GET /artists` | 291 | 6.7 | 10.1 | 12.3 | 13.0 | 0 | 0 |
| `GET /genres` | 291 | 2.0 | 2.9 | 3.9 | 4.6 | 0 | 0 |
| `GET /auth/me` | 291 | 1.6 | 2.3 | 2.8 | 3.2 | 0 | 0 |
| `GET /playlists` | 10 | 3.1 | 7.8 | 7.8 | 7.8 | 0 | 0 |
| `GET /playlists/{id}/items` | 10 | 5.6 | 7.4 | 7.4 | 7.4 | 0 | 0 |
| `PATCH /playlists/{id}/items` | 4 | 10.4 | 11.7 | 11.7 | 11.7 | 0 | 0 |
| `POST /auth/refresh` | 1 | 8.4 | 8.4 | 8.4 | 8.4 | 0 | 0 |
| `POST /playback/events` (10 events each) | 19 | 17.4 | 23.9 | 23.9 | 23.9 | 0 | 0 |
| `POST /uploads` | 7 | 7.4 | 10.9 | 10.9 | 10.9 | 0 | 0 |
| `PUT /uploads/{id}/chunks/{index}` | 7 | 3.9 | 6.7 | 6.7 | 6.7 | 0 | 0 |
| `POST /uploads/{id}/complete` | 7 | 10.6 | 14.4 | 14.4 | 14.4 | 0 | 0 |
| `GET /imports/{id}` | 24 | 1.6 | 2.4 | 2.8 | 2.8 | 0 | 0 |
| `GET /tracks/{id}/stream` | 150 | 2.2 | 3.4 | 8.4 | 18.0 | 0 | 0 |

Error rate over the whole phase: **0 %** (2 886 requests, 0 non-2xx, 0 network failures, 0 × 429).

Stream detail (device A): 9 600 000 bytes over 150 Range requests, 18 seeks, TTFB p50 2.0 / p95 3.2
/ p99 7.9 ms, delivery of one 4-second Range p50 3 ms / p95 4 ms / p99 9 ms against a 4 000 ms
pacing budget — **1 333× faster than realtime**, which is the margin that has to stay above 1× for
playback not to stall. **Underruns: 0, stall time: 0 ms.**

Play telemetry: 190 events in 19 batches, all `202`. Playlist: 3 reorders accepted, 0 rejected.
Auth: one real `POST /auth/refresh` (8.4 ms) at the midpoint. The shipped access-token TTL is
900 s, which outlives a 600 s run, so the 401 → refresh → retry path was not triggered by expiry;
device B rotates the family explicitly instead. `apps/api/test` covers the expiry path (AC-05).

### 4.2 The documented browse measurement (phase 2)

8 rps for 70 s, warmup 10 s discarded, 480 requests measured, three clients round-robin:

| Endpoint | n | p50 ms | p95 ms | p99 ms | max ms | errors | 429 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /tracks` (all four query shapes) | 280 | 7.0 | **27.9** | 30.9 | 33.8 | 0 | 0 |
| `GET /albums` | 80 | 7.1 | 8.9 | 17.4 | 17.4 | 0 | 0 |
| `GET /artists` | 60 | 6.7 | 9.3 | 11.4 | 11.4 | 0 | 0 |
| `GET /albums/{id}` | 60 | 1.7 | 2.6 | 2.9 | 2.9 | 0 | 0 |

`GET /tracks` is the aggregate of `limit=50` sorted by title, by `-addedAt`, by `album`, and
filtered by the artist that holds 19 980 of the 20 000 rows. The worst p95 of the browse set is
**27.9 ms**, 5.4× inside the 150 ms target, with zero errors and zero rate limiting.

### 4.3 The rate-limit wall (phase 3, deliberately over budget)

15 rps for 75 s = 1 126 requests, one client: 772 answered `200`, **354 answered `429` (31 %)**,
`Retry-After` observed from `1` to `20` seconds and counting down within the window. p95 of the
mixed key was 7.7 ms — a refused request is cheap, so the wall shows up as refusals, not as latency.

### 4.4 The server under that load

74 samples per container over 891 s (the five phases of the 2026-12-10 run). The 2026-12-07
figures are in the table's `run4` column because the re-run added two phases and moved the window;
what matters is the same in both: outside the search phase nothing approached a cap.

| Container | CPU p50 | CPU p95 | CPU max | RSS max | RSS max as share of the 1 GB cap |
| --- | --- | --- | --- | --- | --- |
| `berrydisco-load-api-1` | 1.4 % | 13.9 % | 17.4 % | **87.1 MiB** | **8.1 %** |
| `berrydisco-load-worker-1` | 0.3 % | 0.7 % | 2.5 % | **59.7 MiB** | **5.6 %** |
| `berrydisco-load-postgres-1` | 6.0 % | **102 %** | **103.5 %** | **150.9 MiB** | **14.5 %** |

CPU percentages are `docker stats` values, i.e. relative to **one** core, which is also the cap.
Postgres is the one container that hits its ceiling, and it does so during the search phase only:
the p50 over the whole run is 6 %, so the 102 % p95 is the search window, not the device mix.

| Postgres | Peak |
| --- | --- |
| Connections (`pg_stat_activity`, db-scoped) | 12 of the 50 `max_connections` allows |
| Active queries | 2 |
| Lock waits | 0 |
| Idle in transaction | 0 |

| Queue | Peak |
| --- | --- |
| `pgboss.job` in `created` | 1 |
| `pgboss.job` in `active` | 0 |
| `pgboss.job` in `retry` / `failed` | 0 / 0 |
| `import_jobs` queued / running | 1 / 0 |

| Restart evidence | Value |
| --- | --- |
| `RestartCount` (api, worker, postgres) | 0, 0, 0 |
| `OOMKilled` | false, false, false |
| Running at the end of the run | yes, yes, yes |

### 4.5 Search and radio (2026-12-10)

The two phases added for M3 exit criterion 1 and M4 exit criterion 2, each run alone after the
burst so the shared `auth-read` window could not skew them.

| Phase | Endpoint | n | p50 ms | p95 ms | p99 ms | max ms | errors | 429 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| search | `GET /search` | 139 | 847.9 | **990.9** | 1 012.5 | 1 032.0 | 0 | 0 |
| recommend | `GET /recommendations/radio` | 100 | 33.8 | **37.8** | 39.6 | 39.6 | 0 | 0 |

Search, by query kind (28 requests each except the last, 27):

| Kind | Query | p95 ms | Empty | Top-3 misses |
| --- | --- | --- | --- | --- |
| title | `Bench Track 12345` | 951.7 | 0 | 0 |
| artist | `Bench Artist` | 1 012.5 | 0 | 0 |
| album | `Bench Album 42` | 948.9 | 0 | 0 |
| misspelling | `Bench Trak 12345` | 977.6 | 0 | 0 |
| two words | `bench track 999` | 980.5 | 0 | 0 |

Every query returned the expected row in the first three of its group, including the misspelling:
what fails is latency, not relevance. Radio returned **20 items on 100 of 100 requests**, labelled
every row on 100 of 100, never included the seed track, and stayed at 37.8 ms p95 — 7.9× inside the
300 ms target.

Run7 (2026-12-10, combined `--run --browse-under-import`, §8 steps 1–6) after the §7.5 fix:

| Phase | Endpoint | n | p50 ms | p95 ms | p99 ms | max ms | errors | 429 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| search | `GET /search` | 229 | 49.2 | **63.7** | 74.8 | 98.7 | 0 | 0 |
| recommend | `GET /recommendations/radio` | 100 | 30.3 | **39.0** | 45.8 | 45.8 | 0 | 0 |

Search on run7, by query kind (46 requests each except the last, 45):

| Kind | Query | p95 ms | Empty | Top-3 misses |
| --- | --- | --- | --- | --- |
| title | `Bench Track 12345` | 63.2 | 0 | 0 |
| artist | `Bench Artist` | 68.6 | 0 | 0 |
| album | `Bench Album 42` | 52.4 | 0 | 0 |
| misspelling | `Bench Trak 12345` | 55.3 | 0 | 0 |
| two words | `bench track 999` | 52.5 | 0 | 0 |

Radio on run7 returned 20 items on 100 of 100 requests, labelled every row, with 0 seed hits.

## 5. Where it bends first

**The account-wide read window, not CPU and not memory.** `apps/api/src/app.ts` spends
`auth-read:<userId>` at 600 requests per 60 s on every authenticated request except chunk `PUT`s
and import polls ([API](../api/API.md) §11). The bucket is **per account**, so the account's
three desktop clients share one window, and it is a fixed 60 s window: once the 600th read is
spent, every further read is refused until the window rolls, with `Retry-After` up to ~20 s.

Measured consequences:

- At 15 rps a single client spends the window in ~40 s and then sees 31 % refusals (§4.3). A
  household that browses faster than 10 reads/s in aggregate is refused, and the client is
  expected to honour `Retry-After` and wait — the interface, not the server, pays for it.
- The measured device mix (§4.1) is 4.81 reads/s = 288 reads/min including the uploads, i.e. 48 % of the
  window. Doubling it (a second laptop browsing like the first) would sit exactly on the limit;
  tripling it would be refused.
- Outside the search phase the caps that this test was built to probe were never reached: 17.4 %
  CPU and 8.1 % RSS for the API, 2.5 % / 5.6 % for the worker, queue depth 1. Under a 1 CPU / 1 GB
  ceiling, the fixed rate window binds an order of magnitude before the hardware does. Search was
  the exception in run5 and is the reason §7.5 exists: one query class sent Postgres to 102 % of its
  core (§4.4), so for `GET /search` the hardware bound first, at a rate the limiter allows. After
  the §7.5 fix, run7's Postgres CPU p95 over the whole run was 12.6 % of its one core.

Second, and softer: **browse latency on a filtered track list depends on plan choice.** In `run4`
the artist-filtered page costs p95 6.5 ms, with Postgres choosing a nested loop over
`tracks_title_idx` and stopping after 50 matches (`EXPLAIN ANALYZE`: 50 rows in 0.26 ms, 107 shared
buffer hits). In `run3` — identical everything except that the seed did not `ANALYZE` — the same
request measured p50 16.1 ms / p95 42.1 ms. The pool uses `postgres.js` with its default
`prepare: true`, so a plan built from pre-inflation statistics can be reused for the life of a
connection. The seed now runs `ANALYZE tracks, albums, artists, track_artists` and `run4` is the
reported run. Not proven: which plan `run3` used; the plan cache was not captured.

## 6. How the 20k library was built (and what is not real)

`--seed` does two separate things, and the report always says which one a number came from:

1. **20 real imports.** One 4-minute 128 kbps CBR MP3 generated by ffmpeg at seed time
   (`/tmp/berrydisco-load/long-128kbps-240s.mp3`, 3 840 787 bytes, 240 013 ms), plus 19 copies of
   the committed fixtures with a short trailer (MP3 and FLAC ignore trailing bytes; the trailer
   makes `sha256` unique). All 20 go through `POST /uploads` → chunk `PUT` → `complete` →
   `import.upload` → the worker. Their `file_path`, `sha256`, `duration_ms` and tags are genuine,
   and the stream device plays the real 3.8 MB file.
2. **19 980 SQL-inflated rows.** One `INSERT … SELECT … generate_series` adds a `Bench Artist`,
   400 `Bench Album`s and the rows needed to reach 20 000 tracks, with placeholder durations
   (180–300 s), `sha256` values from `md5()`, and `file_path`s that start with `Bench Artist/` and
   **do not exist on disk**. They are browse-only: streaming one answers `404`
   `details.reason: file_missing`. Every browse number in this document is measured against that
   mix — a real index of 20 000 rows with 20 real files — not against 20 000 real files.

The AAC/MP4 fixture is imported byte-identical exactly once: appending a trailer to an MP4 makes
the atom walk fail (`Atom size exceeds remaining bytes`), the worker retries three times with the
documented backoff and marks the job `failed`. That is correct behaviour on a corrupt file, and it
is why the seed does not repeat it.

## 7. Contradictions and follow-ups this run found

### 7.1 The 50 rps measurement cannot be executed

[PRODUCT_SPEC](../product/PRODUCT_SPEC.md) §10.1 defines the browse target as "50 rps for 60 s,
10 s warmup discarded". [API](../api/API.md) §11 allows 600 authenticated JSON reads per minute
per account, and `apps/api/src/app.ts` enforces it with a fixed window. **10 rps is therefore the
ceiling for the whole account**; 50 rps is 3 000 requests in the window the API refuses at 600.
The target can only be measured at ≤ 10 rps through the HTTP surface (this run used 8 rps for
headroom), or against the repository layer in-process, which `scripts/bench-browse.ts` does and
which is not the contract a client sees.

Either the target's definition or the limit has to move. Options, for the owner to decide:

- restate the measurement in PRODUCT_SPEC §10.1 as "browse p95 at the documented 600 reads/min
  per account, sampled over 60 s", which is what any real client can produce; or
- make the read window a configuration value and state the reference-host run's value, so the
  target can be measured at 50 rps without touching the shipped default.

### 7.2 A bulk import leaves statistics stale (closed)

`import.upload` inserts one row at a time, so autovacuum/autoanalyze catches up on its own
schedule. A path that inserts thousands of rows in one transaction (`import.scan` of an existing
folder, a future "organise library", the seeding above) leaves the planner on pre-import
statistics, and §5 shows what that costs (42 ms vs 6.5 ms on the filtered track list). Closed:
the worker `ANALYZE`s the bulk-touched tables once at the end of a bulk import (`import.scan`
when it imported or removed a row; `library.organise` when `moved > 0`; rule in ARCHITECTURE
§6). Evidence: the unit statement-spy in `apps/worker/src/import-analyze.test.ts` and, since
2026-12-12, the integration case in `apps/worker/test/integration/import-analyze.test.ts` running
a real `import.scan` through a recording client against Postgres — exactly one `ANALYZE` per
bulk table on import, none on a no-op rescan. A capped-stack `pnpm bench:load` browse-p95
re-run was not re-taken in that pass and is recorded blocked in TESTING §11.1 (A16), not claimed.

### 7.3 The overlay needs Postgres on a non-internal network

`deploy/docker-compose.yml` puts Postgres on `dbnet` (`internal: true`). A published port on a
container attached only to an internal network is never programmed — Docker kept the binding in
`HostConfig` but `docker port` printed nothing and `127.0.0.1:18182` refused connections. The
overlay attaches Postgres to `app` as well for the run. This is a property of the shipped compose
file that anyone trying to expose Postgres for a load test or a `psql` session will hit; the
production file is deliberately left alone. The operator trap row for this symptom is
[DEPLOYMENT §11](../ops/DEPLOYMENT.md) (closed 2026-12-12, A28: that row now names
`deploy/loadtest/docker-compose.load.yml` as the override to copy).

### 7.4 A command for the root `package.json` (closed)

`"bench:load": "tsx scripts/load-test.ts"` is in `package.json` since 2026-12-07. The earlier note
here asked for it; it is recorded as closed rather than removed, because §8 still spells out the
environment the command needs.

### 7.5 Search misses its target at 20k tracks

**Measured 2026-12-10 (run5): p95 990.9 ms against the 200 ms in M3 exit criterion 1.** Nothing in this
document has been reworded to make that fit; the number is a finding, not a harness defect.

**Closed 2026-12-10 (run7): p95 63.7 ms over 229 `GET /search` requests at 1.9 rps for 120 s — worst
query kind (artist) 68.6 ms, p50 49.2 ms, max 98.7 ms, 0 empty results, 0 top-3 misses, 0 errors,
0 × 429 — against the 200 ms target, on the capped stack (api, worker and postgres each at
1 CPU / 1 GB) with the 20 000-track catalogue.** Command, after §8 steps 1–3 (build, throwaway
`.env`, capped stack up): §8 step 4 seed, then
`pnpm exec tsx scripts/load-test.ts --run --browse-under-import` (§8 step 5 with the opt-in phase
of §7.7), then §8 step 6 teardown. The ranking assertions in `apps/api/test/integration/search.test.ts`
hold (including the deterministic-retention cases: exact branch ranked by `ts_rank` inside a
lowest-id margin, trigram margins tie-completed by id, ties broken on id per API.md §6).

Where it goes, from `EXPLAIN (ANALYZE, BUFFERS)` of the tracks group for `Bench Track 12345` on
the seeded catalogue (963.6 ms total):

| Part of the plan | Time | Rows |
| --- | --- | --- |
| `search_doc @@ tsq` (GIN) | 0.5 ms | 1 |
| `title_key % term` (trigram GIN) | 71 ms | **19 980** |
| `al.title_key % term` + its tracks | 2 ms | 19 980 (all from one album prefix) |
| Union and hash aggregate | 8 ms | 20 631 → 19 980 |
| Per-candidate `LATERAL max(similarity(artist))` | **770 ms** | 19 980 |
| Final score, sort, limit | 7 ms | 11 |

The cause is the fixture's own shape: every inflated title starts with `Bench Track`, so
`pg_trgm` at its default 0.3 threshold considers all 19 980 of them similar to the query. Candidate
generation is index-driven and cheap; the cost is the scoring pass, which runs `similarity()` per
candidate and, worse, a correlated `LATERAL` over `track_artists` for each one. A real library
reaches the same wall whenever a query matches a large share of it — an artist name that owns
thousands of tracks is the honest example, and this catalogue is one artist with 20 000 tracks.

Three ways out, none of them a document edit, and each with a different cost:

1. **Two-stage candidate generation.** Score the exact `tsquery` branch first; widen to trigrams
   only when the first branch cannot fill a page. Preserves today's ranking for exact matches,
   changes it for misspellings that also full-text match.
2. **Cap the trigram branch** (`ORDER BY similarity(...) DESC LIMIT n` before the `UNION`).
   Bounded cost, but a row outside the top n can no longer appear: a recall decision.
3. **Score artists once.** Join artists through the trigram index into a small CTE, aggregate per
   track from that set, instead of a correlated `LATERAL` per candidate. Removes the 770 ms but
   changes the score of artists whose similarity is below the 0.3 threshold (at most 0.15 of the
   score, which can still reorder ties).

**Chosen on `feat/search-latency` (implemented and re-measured on the capped stack in run7 above): options 2
and 3 together, in the stronger form the plans allowed.** Each tracks-group branch is capped —
exact by `ts_rank` (with an `id` tiebreak), the trigram branches by `<->` distance through new
GiST indexes (migration `0008_search_gist_indexes.sql`) — at 500 rows per branch (100 albums,
20 artists; the artist branch then keeps the 500 lowest track ids of each matched artist and
the 1 000 lowest track ids across them, so tracks beyond those ids can never appear for that
artist however relevant they are), and album/artist similarity is computed only for candidate
rows, so scores for retained rows are exactly the old scores. The trigram branches fetch four
times the cap through the GiST KNN scan and re-sort by `(distance, id)`: ordering the GiST
scan by `(distance, id)` directly loses the ordered scan (measured locally as a sequential
scan plus top-N sort of every `%` match, ~120 ms on the 20k catalogue). Retention is
deterministic in every branch, margin included:

- Trigram branches complete the boundary tie. The GiST scan returns equal-distance rows in
  index order, so a flat margin cut keeps a plan-dependent set whenever a distance tie
  straddles it (measured locally with 3 000 identical `title_key`s: the retained 500 had
  md5 `faf1034481ebe650c47c3c268088dc94` under the GiST plan and
  `362b483067e1828d97249d0e68692182` under a sequential-scan plan). Each branch now reads
  the boundary distance — the cap-th row of the margin in `(distance, id)` order — and,
  only when the margin's last distance equals it, fetches the cap lowest-id rows at
  exactly that distance through a primary-key-ordered scan before keeping its cap best by
  `(distance, id)`. After the fix both plans above return
  `362b483067e1828d97249d0e68692182`, the md5 of the 500 lowest ids. When no tie straddles
  the cut the tie fetch is limited to zero rows.
- The exact branch ranks a bounded margin, not its whole match set. It first takes the
  2 000 lowest-id matches, then keeps the best 500 of those by `ts_rank` with an `id`
  tiebreak, so `ts_rank` is computed at most 2 000 times per search. For `Bench Artist`
  (20 000 matches, every `ts_rank` tied) the old form was a parallel sequential scan plus
  a top-N heapsort over all matches (**72.162 ms**, `EXPLAIN (ANALYZE, BUFFERS)` on a
  synthetic 23 000-row catalogue: the 20 000-row bench shape plus 3 000 identical-title
  rows); the margin form is a primary-key index scan that stops after 2 000 matches
  (**12.689 ms**, same catalogue and query). A match set of at most 2 000 rows keeps
  exactly the old retention; beyond the margin, a high-`ts_rank` row with a high id can
  now be cut before scoring, extending the disclosed tie case above. The planner picks
  the margin fetch per query (primary-key scan when matches are dense, GIN bitmap scan
  plus a top-N sort by id when they are sparse), and through `searchLibrary` on the same
  23 000-row catalogue (medians of five calls, before → after): `Bench Track 12345`
  47 → 60 ms, `Bench Artist` 105 → 62 ms, `Bench Album 42` 47 → 48 ms, `Bench Trak 12345`
  49 → 52 ms. The identical-title misspelling above costs 26 → 91 ms locally: its tie
  fetch scans in id order and this fixture's tied ids cluster after all 20 000 bench ids,
  the worst case for that fetch; a normal query pays no tie fetch at all. Local measurement (not the capped stack): on an uncapped local
Postgres with a synthetic 20 000-row catalogue inflated the way §6 describes, `EXPLAIN (ANALYZE,
BUFFERS)` of the tracks-group query through its `page` CTE (the final `SELECT_TRACK`
projection omitted, the same truncation before and after) for `Bench Track 12345`, three runs
each: before (main) **total cost 6697.70, execution 316.0 / 319.2 / 324.4 ms**; after (this
branch) **total cost 4541.47, execution 39.6 / 40.7 / 40.5 ms**, with the title branch moving
from a GIN bitmap scan returning 19 980 rows to an ordered GiST scan stopping at its 2 000-row
margin. These are local plan costs and execution times on a synthetic catalogue, **not** a
capped-stack p95; the capped-stack closure is run7 above. The ranking change, stated plainly:
rows outside every branch cap cannot appear, so for misspellings a row whose final score
would have won through its album/artist components can now be cut before scoring (the closest
title neighbours are kept, and the fixture's `Bench Trak 12345` still returns
`Bench Track 12345` first locally); deep cursor paging ends when the capped candidate set is
exhausted.

Review fix (F1) on the same branch: an earlier version of this paragraph claimed the work
"scales with the candidate set only" and was "bounded work". Its own plan contradicted that:
`scored` was a hash join whose build side was a sequential scan of all 20 000 `tracks`
rows (Hash 3595 kB), and `track_artist_sim` hashed a sequential scan of all 20 000
`track_artists` rows, so per-search cost grew with the catalogue (medians through
`searchLibrary`: `Bench Track 12345` 63.7 ms at 20k rows, 89.0 ms at 60k; `Bench Artist`
59.6 ms, 114.0 ms). The scoring joins are now candidate-driven: `scored` restricts
`tracks` with `t.id IN (SELECT id FROM candidate)` (Index Scan on `tracks_pkey`,
loops = 975, the candidate count) and looks its album up by primary key through a
`LATERAL`; `track_artist_sim` restricts `track_artists.track_id IN (SELECT id FROM
candidate)` (Index Only Scan on `track_artists_pkey`, loops = 975); and the exact branch
takes its `tsquery` as a direct parameter, keeping its GIN bitmap scan (0.4 ms for the
selective query above, where the through-CTE form seq-scanned `tracks` in the full
statement). Similarity is still computed only for candidate rows. What does **not** follow
is that per-search work is now independent of catalogue size. Measured with the real
`searchLibrary` (bind parameters, full query, medians of five calls, same synthetic
catalogue inflated to 60 000 tracks): `Bench Track 12345` 43.4 ms at 20k, 66.7 ms at 60k;
`Bench Artist` 99.6 ms, 259.5 ms; `Bench Album 42` 44.3 ms, 99.9 ms. The remaining growth
is in candidate generation, not scoring: the GiST margin traversal deepens with the
index, the album branch scans the tracks of its matched albums, and a dense exact match
set is fetched up to its 2 000-row margin (then ranked only inside it, per the exact-margin
fix above). "Bounded" in this section therefore means: scoring work scales
with the capped candidate set (at most 500 rows per exact/title/album branch, 1 000 for
the artist branch); it does not mean a query over a larger catalogue costs the same.
Local synthetic-catalogue numbers only, **not** the capped-stack p95; the capped-stack
closure is run7 above.

The ranking assertions in `apps/api/test/integration/search.test.ts` hold, and the run7 re-run
above proves the number on the capped stack. The criterion is **met** on this fixture; the
paragraphs above keep the run5 cause and the local (uncapped) plan measurements that motivated
the fix, including the disclosed recall decision: rows outside every branch cap cannot appear.

### 7.6 The image's worker could not start (fixed 2026-12-10)

The first seed attempt against a freshly built image hung for 15 minutes and the worker's log was
a loop of `ERR_MODULE_NOT_FOUND: Cannot find package 'essentia.js'`. The bundle keeps the package
external (its WASM locates a file next to itself), but the runtime image links a workspace
dependency under `apps/worker/node_modules`, which Node does not search when it resolves a bare
specifier from `/app/dist/worker.js`. Two changes fixed it: `publicHoistPattern: [essentia.js]` in
`pnpm-workspace.yaml`, so the package is linked at the root the bundle resolves from, and a dynamic
`import()` in `apps/worker/src/features/essentia.ts`, so a missing install fails one analysis into
the documented `signal-fallback` row instead of killing the process at link time. `apps/worker/src/
features/essentia-load.test.ts` pins the second half. A deployment that pulled `0.1.1` before this
commit runs an image whose worker cannot start.

### 7.7 Browse while 200 files are importing (measured 2026-12-10)

**Measured 2026-12-10 (`run6`): browse p95 23.5 ms against the 250 ms in M3 exit criterion 1's second
half — met on this fixture. Run7 (2026-12-10, the combined `--run --browse-under-import` re-run of
§7.5) re-measured it in the same run as search: browse p95 25.0 ms (p50 6.6 ms, p99 27.7 ms, max
30.6 ms) over 801 browse requests, all ok, 0 errors, 0 × 429, while 200/200 files imported in a
200 342 ms window (59.9/min, median settle 7 146 ms, peak pending 8) — also met.** Neither run
overlapped the browse burst: the phases run sequentially, so in run7 browse-under-import ran
after the devices/burst/search/radio phases with its single browse client at 250 ms pace
(~4 reads/s) and no other household clients active — the 250 ms number was taken without the
browse burst running, and browse-under-import concurrent with the 8 rps burst is not measured
by run6 or run7. The phase ran alone (`--run --browse-under-import-only`) against
the §8 capped stack (api, worker and postgres each verified at `NanoCpus=1000000000`,
`Memory=1073741824` by `docker inspect`), `WORKER_CONCURRENCY=2`, seeded to 20 000 tracks by the
usual `--seed` (20 real imports + SQL inflation). A 5-file smoke run of the same phase preceded
it on the same stack, which is why the catalogue held 20 205 tracks at the end; the measured
window itself imported 200 files.

| Measurement | Result |
| --- | --- |
| Files attempted / enqueued / imported | **200 / 200 / 200** (133 `succeeded`, 67 `partial` — the untagged fixture, every third file) |
| Import window (first enqueue → last terminal import) | **199 651 ms**; enqueue window 192 626 ms |
| Import throughput | **60.1 files/min** over the window |
| Per-file settle (enqueue → terminal observed), median | **7 136 ms** (includes queue wait at the pending cap of 8; min 2 079 ms, max 7 691 ms) |
| Browse requests in the window | **798**, all `200`; 0 errors, **0 × 429** |
| Browse latency (ok responses) | p50 **6.3 ms**, **p95 23.5 ms**, p99 25.1 ms, max 26.5 ms |
| Worst browse endpoint | `GET /tracks` p95 **24.1 ms** over 467 requests |
| Peak pending (script tracker and `import_jobs`/`pgboss.job` sampler) | **8** — the `LOADTEST_BUI_QUEUE_TARGET` cap, reached and held |
| Container peaks over the window (17 samples) | api CPU max 4.0 %, RSS max 7.9 % of cap; worker CPU max 5.5 %, RSS max 7.6 %; postgres CPU max 10.5 %, RSS max 12.1 % |
| Postgres / restarts | peak 12 connections, 1 active (`pg_stat_activity`), 0 lock waits; `RestartCount` 0/0/0, `OOMKilled` false |
| Queue sampler peaks (17 samples, ~10 s apart) | `import_jobs` queued and pg-boss `created` peaked at 8; `running`/`active` peaked at 0 in run6 (see the sampling caveat below) |

**Head-of-line blocking: none visible to the browse client.** Browse stayed at p95 23.5 ms (10.6×
inside the target) with the import queue pinned at its cap of 8 the whole window, and neither
container approached its CPU cap — the worker peaked at 5.5 % of its one core. Two honest limits
on that sentence: the sampler (one `docker stats`/`pg_stat_activity` sample every 10 s) caught no
`import_jobs` row in `running` and no pg-boss job `active` in run6's 17 samples — its
`headOfLine` peaks for both were 0 (run6 ran the phase alone, so run-wide and window peaks
coincided; the fields are now window-scoped `windowPeakImportJobsRunning`/`windowPeakPgBossActive`,
§2) — because each small import settles in about 2 s against a 10 s cadence, so a 0 there is a
sampling artefact, not evidence the two worker slots were idle: the queue pinned at 8 and the
7 136 ms median settle (queue wait included) are the evidence they were not. The table's '1 active'
is a different counter, `pg_stat_activity`, which also never waited on a lock (0). And the
imported files are the committed fixtures (`02-mp3-track.mp3` 8 686 B, `04-untagged.mp3` 8 586 B, `05-second-track.flac` 24 853 B,
rotated with a trailer for a unique digest), so per-file worker cost here is far below a
full-length track's. What is not measured: a client that enqueues 200 files in an unpaced burst
spends 400 `auth-read` calls in seconds — the pacing above is what keeps this measurement inside
the documented window, and the burst case will meet `429`s instead.

Reproduce (stack and seed exactly as §8 steps 1–4):

```bash
export LOADTEST_OUT=/tmp/berrydisco-load/bui-run.json
pnpm exec tsx scripts/load-test.ts --run --browse-under-import-only
# then tear the stack down (§8 step 6). The JSON report carries the phase under
# `browseUnderImport` and its verdict under `verdicts`.
```

## 8. Reproducing it

```bash
# 1. Build the image once (CI does this; the overlay never builds).
docker build -f deploy/Dockerfile -t berrydisco:0.1.0 .

# 2. A throwaway environment: JWT_SECRET >= 32 bytes, POSTGRES_PASSWORD and ADMIN_PASSWORD random.
sed -e "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -base64 48)|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=')|" \
    -e "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=')|" \
    .env.example > deploy/loadtest/.env
# also set BERRYDISCO_IMAGE=berrydisco, BERRYDISCO_TAG=0.1.0, TRUST_PROXY=false and a localhost
# PUBLIC_BASE_URL in that file. `.env` is gitignored.

# 3. Start the capped stack (1 CPU / 1 GB per container).
docker compose -p berrydisco-load --project-directory deploy/loadtest \
  --env-file deploy/loadtest/.env \
  -f deploy/docker-compose.yml -f deploy/loadtest/docker-compose.load.yml up -d
curl -s http://127.0.0.1:18181/api/v1/health          # until it answers 200

# 4. Seed: 20 real imports, SQL inflation to 20k, a 20-item playlist for the reorder.
export LOADTEST_BASE_URL=http://127.0.0.1:18181/api/v1
export LOADTEST_EMAIL=$(grep ^ADMIN_EMAIL deploy/loadtest/.env | cut -d= -f2-)
export LOADTEST_PASSWORD=$(grep ^ADMIN_PASSWORD deploy/loadtest/.env | cut -d= -f2-)
export LOADTEST_DATABASE_URL="postgres://berrydisco:$(grep ^POSTGRES_PASSWORD deploy/loadtest/.env | cut -d= -f2-)@127.0.0.1:18182/berrydisco"
export LOADTEST_OUT=/tmp/berrydisco-load/seed.json
pnpm exec tsx scripts/load-test.ts --seed

# 5. Ten minutes of three devices, the burst and the probe; JSON on stdout and in LOADTEST_OUT.
export LOADTEST_OUT=/tmp/berrydisco-load/run.json
pnpm exec tsx scripts/load-test.ts --run

# 6. Tear it down, including both volumes.
docker compose -p berrydisco-load --project-directory deploy/loadtest \
  --env-file deploy/loadtest/.env \
  -f deploy/docker-compose.yml -f deploy/loadtest/docker-compose.load.yml down -v
```

Knobs that change what is measured (all optional, defaults in the script): `LOADTEST_DURATION_MS`,
`LOADTEST_BROWSE_PACE_MS`, `LOADTEST_BURST_RPS`/`_SECONDS`/`_WARMUP_SECONDS`,
`LOADTEST_SEARCH_RPS`/`_SECONDS`, `LOADTEST_RADIO_REQUESTS`/`_RPS`,
`LOADTEST_PROBE_RPS`/`_SECONDS`, `LOADTEST_SEED_IMPORTS`, `LOADTEST_INFLATE_TO`,
`LOADTEST_STREAM_SECONDS`/`_BITRATE_KBPS`/`_CHUNK_MS`, `LOADTEST_UPLOAD_EVERY_MS`,
`LOADTEST_SEEK_EVERY_MS`, `LOADTEST_PLAYLIST_EVERY_MS`, `LOADTEST_SAMPLE_EVERY_MS`,
`LOADTEST_MEM_LIMIT_BYTES`, `LOADTEST_DOCKER_PROJECT`, `LOADTEST_SEED` (PRNG seed for seeks and
permutations). The browse-under-import phase is off unless `--browse-under-import`,
`--browse-under-import-only` or `LOADTEST_BROWSE_UNDER_IMPORT=1` is given; its knobs are
`LOADTEST_BUI_FILES` (default 200), `LOADTEST_BUI_QUEUE_TARGET` (8),
`LOADTEST_BUI_ENQUEUE_PER_SECOND` (2), `LOADTEST_BUI_POLL_INTERVAL_MS` (500) and
`LOADTEST_BUI_TIMEOUT_MS` (900000). `LOADTEST_FAIL_ON_MISS=1` exits non-zero when a verdict with a `pass` value is
false, so the script can gate rather than only report.

## 9. What the earlier runs changed in the harness

Three runs preceded the reported one. Their numbers are not used anywhere above; they are listed
because each one exposed a defect in the harness, not in the server:

| Run | Result | What it exposed |
| --- | --- | --- |
| 1 | browse p95 26.6 ms | Device B reused one cursor for two sorts; every `sort=-addedAt` page was a `400` (100 % error on that key), so the "recently added" page was never measured. Fixed: one cursor per query fingerprint ([API](../api/API.md) §6) |
| 1 | — | Stream reported a `bytes received / bytes expected` ratio of 1 058× because "expected" was computed over the *request duration* rather than the pacing budget. Replaced by delivery p50/p95 against `LOADTEST_STREAM_CHUNK_MS` and a realtime speedup factor |
| 2 | — | Device C's first upload was refused `409 already_exists`: it re-uploaded a digest that run 1 had already imported. Fixed: the upload trailer carries a per-process nonce |
| 3 | artist-filtered p95 42.1 ms | The seed did not `ANALYZE`; see §5 and §7.2. Fixed in the seed, and `run3` is also why the burst includes the artist-filtered list rather than only the unfiltered ones |
| deliberate miss (2026-12-11) | browse p95 445.9 ms, search worst-kind p95 470.5 ms, exit 1 | The `LOADTEST_FAIL_ON_MISS=1` gate proven to bite: a 400 ms delay proxy in front of a local stack (seeded via `scripts/seed-fixtures.ts`) pushed every phase over its target; the run printed `MISS: Library browse p95 < 150 ms @ 20k tracks -> worst … p95 = 445.9 ms` and exited 1 (ALL phases otherwise completed). This is the evidence behind `.github/workflows/perf.yml` failing a hosted run on a missed target (TESTING §6) |

## 10. What this does not prove

- **No LAN, no TLS, no proxy.** Every request went over loopback TCP, so TTFB and browse numbers
  are floors. There is no Caddy profile in this run, no HSTS, no network latency, no packet loss.
- **Not the reference VPS or a Pi 5.** The container caps are enforced, but the host CPU is a
  desktop part and the disk is a local SSD.
- **Not a real client.** No Electron process was involved: uploads were issued by
  the script, not by the desktop upload engine, and no audio was decoded. What the client costs on
  the wire beyond these requests is unmeasured.
- **Not M2 criterion 3 as written.** Nobody followed `DEPLOYMENT.md` §2 by hand, there was one
  attempt rather than three, and "first play" was not observed in the desktop client.
- **Search is measured at 1.9 rps, not at a client's burst.** The endpoint's own bucket is 120/min
  (API.md §11); the phase paces just under it so a `429` cannot flatter the p95. A user who fires
  a request per keystroke would be refused long before 20 rps, so the 200 ms target is a statement
  about the query, not about a type-ahead. Radio was measured at 4 rps, which is inside the shared
  `auth-read` window, not at its ceiling.
- **The search numbers are one fixture, not a survey.** §7.5 attributes the run5 failure to a query
  that matches 19 980 of 20 000 rows; run7 met 200 ms on that same fixture. A library where no
  query matches more than a few hundred rows may behave differently, and that case was not
  measured. The 20k catalogue is the one the criterion names.
- **Not a durability test.** Ten minutes with 28 imports, a few hundred play events and 3 reorders
  says nothing about a month of use, about disk growth, about `library.gc`, or about what happens
  when Postgres restarts mid-import.
- **Not a cover-heavy load.** The library's covers are the two the fixtures carry; `/tracks/{id}/cover`
  was not exercised, so the `sharp` path and the derived cache were idle in this run (SEC-23
  itself is covered by `apps/api/test/security/cover-bomb.test.ts`).
- **Browse-under-import imports small files, paced.** §7.7's 200 files are 8–25 KB fixtures
  enqueued at 2/s with at most 8 pending, chosen to stay inside the `auth-read` window; neither
  a full-length-track import nor an unpaced 200-file burst is measured by that phase.
- **Not five devices.** Three clients, one account, one access token per login. Nothing here
  exercises two users, because the product has one.

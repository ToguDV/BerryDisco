# Architecture

> Status: **Accepted** (2026-12-05) · Scope: M0–M4 · Supersedes: none
>
> This document describes the system **as it is meant to be built**. Every non-obvious choice
> below links to an ADR that records the alternatives that were rejected. If you change the
> shape of the system, change this file and add an ADR in the same PR.

---

## 1. Context

BerryDisco is a **single-user, self-hosted music server**. A user runs one backend inside Docker
on a machine they control (NAS, VPS, Raspberry Pi 5), points the client at it, uploads audio, and
plays it back from the Electron desktop client.

The product exists because the closest prior art, Navidrome, is excellent at scanning an
existing library and poor at *acquiring* one: it has no client-side upload, no playback
analytics, and no recommendation surface. BerryDisco keeps the self-hosted promise and adds the
parts that make a library feel alive.

```mermaid
C4Context
  title BerryDisco — system context
  Person(owner, "Owner", "Single user. Runs the server, owns the files.")
  System(berry, "BerryDisco", "Docker-deployed music server: library, streaming, metadata, stats")
  System_Ext(discogs, "MusicBrainz / Deezer / Wikipedia / Wikimedia", "Automatic background metadata, cover and artist photo lookup with fallback, cached locally (ADR-0024/0026/0027/0028/0029)")
  System_Ext(lyrics, "LRCLIB / lyrics.ovh", "Public keyless lyrics lookup on demand, synced LRC with plain fallback, cached locally (ADR-0032)")
  System_Ext(slskd, "slskd companion (opt-in)", "Operator-run Soulseek client with a REST API, bundled profile or external (ADR-0031)")
  System_Ext(proxy, "Reverse proxy", "Caddy/Traefik — TLS termination")

  Rel(owner, proxy, "HTTPS")
  Rel(proxy, berry, "HTTP :8080", "loopback network")
  Rel(owner, berry, "Uses via the Electron desktop client")
  Rel(berry, discogs, "Looks up artists, albums and tracks; fetches artist summaries and thumbnails", "HTTPS, guarded, 1 req/s")
  Rel(berry, lyrics, "Fetches lyrics on demand for a track's title, artist and duration while ENABLE_LYRICS is on", "HTTPS, guarded, 1 req/s")
  Rel(berry, slskd, "Searches and requests downloads while SOULSEEK_ENABLED=true", "HTTP, internal network, API key")
```

Scope note: the client is *also* BerryDisco, but it is a stateless consumer of the HTTP
API below. Nothing about the library lives only on the desktop.

**Non-goals** (deliberate, see `docs/product/PRODUCT_SPEC.md` §4): multi-tenancy, sharing with
friends, social features, live radio streams, podcast/audiobook management, a web UI.

---

## 2. Architectural drivers

Ranked, because they explain almost every decision that follows.

| # | Driver | Consequence |
| --- | --- | --- |
| D1 | **Self-hosting must stay boring.** One `docker compose up`, no Redis/Kafka/S3, no cloud account. | Postgres is the only stateful service. Job queue lives in Postgres. Files live on a bind mount. ([ADR-0003](adr/0003-postgres-only-state.md)) |
| D2 | **Uploading from the client is the differentiator.** | Import is a first-class server pipeline with resumable uploads and per-file job state, not an admin-only folder scan. |
| D3 | **The client must not drift from the contract.** | Contract-first: one OpenAPI document generates the TypeScript types the client consumes and the route table `main` resolves every renderer request against; `api-paths.test.ts` resolves each hand-written renderer path literal against that table. One `tokens.json` generates the CSS the renderer imports. ([ADR-0014](adr/0014-contract-source.md), [ADR-0009](adr/0009-design-token-pipeline.md)) |
| D4 | **Playback must start fast over a home uplink.** | Direct playback from the original file with HTTP `Range`; transcoding is a cache, never a proxy-only path. ([ADR-0005](adr/0005-audio-storage-and-streaming.md)) |
| D5 | **The library is the user's data, not ours.** | Original files stay in their human-readable layout on disk; database is a rebuildable index. The library index tables can be reconstructed by rescanning `data/library`; user state and external caches such as `metadata_enrichments` (rebuilt by background backfill or explicit refresh) are not. |
| D6 | **Solo-maintainable.** | One TypeScript client. The server and the desktop app share one language, one contract generator and one token pipeline. ([ADR-0002](adr/0002-backend-runtime.md), [ADR-0023](adr/0023-desktop-only-client.md)) |

---

## 3. Container view

```mermaid
C4Container
  title BerryDisco — containers

  Person(owner, "Owner")

  Container_Boundary(server, "Server (docker compose)") {
    Container(api, "api", "Node 22 · Fastify 5", "HTTP: auth, library, upload, stream")
    Container(worker, "worker", "Node 22 · pg-boss", "Metadata parse, artwork, transcode, scans")
    ContainerDb(db, "postgres", "PostgreSQL 16", "Index, jobs, sessions, play events")
    ContainerDb(files, "data volume", "ext4/btrfs bind mount", "library/ originals, derived/ cache, inbox/ staging, soulseek/ companion staging")
    Container(slskd, "slskd (opt-in)", "Soulseek daemon", "Soulseek network search and downloads; no shares (ADR-0031)")
  }

  Container(desktop, "desktop", "Electron 3x · React 19", "Library browser, uploader, player")
  System_Ext(proxy, "Caddy", "TLS + reverse proxy")

  Rel(owner, desktop, "Uses")
  Rel(desktop, proxy, "HTTPS + Range")
  Rel(proxy, api, "http://api:8080")
  Rel(api, db, "SQL (postgres.js)")
  Rel(api, files, "read original · write inbox")
  Rel(worker, db, "SQL + pg-boss")
  Rel(worker, files, "move inbox→library · write derived · stage soulseek downloads")
  Rel(api, slskd, "search · enqueue download · cancel", "HTTP REST, opt-in")
  Rel(worker, slskd, "enqueue · poll transfers · cancel", "HTTP REST, opt-in")
```

Two Node processes from **one codebase** (`apps/api`, `apps/worker` sharing `packages/*`):

- **api** is latency-sensitive and must never block on ffmpeg or tag parsing. It accepts the
  upload, writes bytes to `inbox/`, enqueues a job, returns `202`.
- **worker** is throughput-oriented and idempotent. It parses tags, computes hashes, writes
  derivatives, moves files into `library/`, and writes `tracks` rows.

Both are the same Docker image with a different entrypoint (`node dist/server.js` vs
`node dist/worker.js`) — one build, one dependency tree, two deployments. ([ADR-0003](adr/0003-postgres-only-state.md))

---

## 4. Monorepo layout

```text
berrydisco/
├── apps/
│   ├── api/                 Fastify HTTP server            (pnpm workspace)
│   ├── worker/              pg-boss consumers              (pnpm workspace)
│   └── desktop/             Electron: main / preload / renderer
├── packages/
│   ├── contracts/           generated TS types + request Zod schemas; IPC contract
│   ├── design-tokens/       tokens.json → dist/tokens.css + dist/tokens.json
│   ├── db/                  hand-written migrations + snapshot, pg-boss queues, UUIDv7
│   ├── auth/                Argon2id hashing, password policy, single-user bootstrap
│   ├── fs/                  path policy, sanitisation, container detection, hashing
│   ├── config/              Zod-validated environment, shared presets
│   ├── enrichment/          guarded metadata clients, mappers, cache helpers (ADR-0024…0029)
│   ├── lyrics/              LRCLIB/lyrics.ovh provider chain, LRC parser, lyrics cache repository (ADR-0032)
│   ├── soulseek/            slskd REST client, search normalisation, download repository (ADR-0031)
│   ├── redact/              log redaction shared by the API serializers and the desktop drift guard
│   └── test-utils/          test database, fixtures, auth helpers
├── design/                  DESIGN.md, DESIGN_SYSTEM.md, tokens.json, mockup.html, redesign-v2.html
├── docs/                    architecture, ADRs, product, api, ops, qa
├── deploy/                  docker-compose.yml, Caddyfile, Dockerfile, backup scripts
└── scripts/                 dev bootstrap, contract generation, release helpers
```

Toolchain: **pnpm workspaces**, one install and one lockfile at the repository root for `apps/*`
and `packages/*`. There is no task runner ([ADR-0001](adr/0001-monorepo-and-toolchain.md) carries
the no-task-runner amendment). The client consumes the generated artefacts as committed files —
`apps/desktop/src/main/api-paths.g.ts` for the route table and `packages/contracts/src/generated/openapi.d.ts`
for the types — rather than regenerating them at build time ([ADR-0014](adr/0014-contract-source.md),
[ADR-0023](adr/0023-desktop-only-client.md)).

Dependency direction is a test, not a promise: [`packages/test-utils/src/layering.test.ts`](../packages/test-utils/src/layering.test.ts)
fails if a package reaches into an application or if one application reaches into another. There is
no `turbo` in this repository ([ADR-0001](adr/0001-monorepo-and-toolchain.md) carries the
no-task-runner amendment) and no eslint boundary rule, so before that test existed the rule was
stated here and enforced nowhere — `packages/test-utils` imported `apps/api/src/lib/auth.ts` for
four milestones.

```
apps/*  →  packages/auth, packages/contracts, packages/db, packages/fs, packages/config, packages/design-tokens, packages/redact, packages/enrichment, packages/lyrics, packages/soulseek
packages/auth → packages/db, packages/config   (password policy and the bootstrap row)
packages/db → packages/contracts      (shared enums, error codes)
packages/enrichment → packages/contracts, packages/db
packages/lyrics → packages/contracts, packages/db, packages/enrichment   (reuses the guarded outbound client and name matching)
packages/soulseek → packages/contracts, packages/db
packages/redact → (no workspace dependency: pure string helpers)
packages/*  →  packages/config, packages/test-utils
```

`apps/desktop` never imports from `apps/api`. Shared behaviour is expressed either in
`packages/contracts` (shapes), `packages/redact` (log scrubbing) or in the HTTP contract (behaviour).

---

## 5. Backend components

```text
apps/api/src
├── routes/          auth · server · tracks · albums · artists · genres · playlists
│                    collections · uploads · imports · stream · stats · search
│                    metrics · playback · recommendations · organise · soulseek
├── domain/          pure logic: metadata normalisation, classification rules, path policy
├── repositories/    SQL queries (postgres.js), one file per aggregate
└── lib/             config (zod-validated env), logging (pino), ranges, etags, auth, rate limit
```

Rules that keep this maintainable:

1. **Routes are thin.** Validate (Zod schemas from `@berrydisco/contracts` via `parseBody`/`parseQuery`/`parseAuthBody`) → call repository/domain
   → serialise. No SQL in routes, no HTTP types in domain.
2. **Domain is pure and unit-testable.** Metadata normalisation, genre mapping, smart-collection
   rule evaluation, path-safety all live here with no I/O.
3. **Every mutating endpoint is idempotent or explicitly non-idempotent.** Uploads use a
   client-supplied `Idempotency-Key`; imports key on `(sha256)`.
4. **Errors are a contract.** One envelope, stable `code` strings, no stack traces to clients
   (`docs/api/API.md` §3).

### 5.1 Upload → playable, end to end

```mermaid
sequenceDiagram
  autonumber
  participant C as Client (desktop)
  participant A as api
  participant F as data volume
  participant Q as pg-boss (postgres)
  participant W as worker

  C->>A: POST /api/v1/uploads {filename, size, sha256, albumHint?}
  A-->>C: 201 {uploadId, chunkSize, alreadyExists:false}
  loop resumable chunks
    C->>A: PUT /uploads/{id}/chunks/{index} (bytes)
    A->>F: append inbox/{uploadId}/{index}
  end
  C->>A: POST /uploads/{id}/complete
  A->>Q: enqueue import.upload(uploadId)
  A-->>C: 202 {importId}
  Q->>W: job
  W->>F: verify sha256
  W->>W: decode-validate upload and repair damaged FLAC (ADR-0025)
  W->>F: parse tags → extract cover
  W->>F: move inbox → library/{AlbumArtist}/{Album}/{NN} {Title}.ext
  W->>W: normalise metadata, resolve artist/album/genre, write derived cover
  W->>A: (row in tracks + albums + artists)
  C->>A: GET /api/v1/imports?ids= (poll 1s, then 5s, up to 100 jobs)
  A-->>C: status succeeded or partial, plus trackId
  C->>A: GET /api/v1/tracks/{id}/stream (Range: bytes=0-)
```

Why two-step chunked instead of a single multipart POST: a 700 MB FLAC upload over a home
uplink *will* be interrupted, and restarting it is the difference between a usable client and a
demo. Small files (< 1 chunk) short-circuit to a single `PUT`. The single-shot convenience
endpoint exists for scripts (`POST /imports`), documented as such.

Before indexing, the worker checks metadata limits (`preflightTrackLimits`, after `detectAudio`),
then validates the assembled upload's audio stream with the hardened `ffmpeg` spawn in
`apps/worker/src/audio-integrity.ts` (ADR-0025), with `MEDIA_THREADS`/`-t` caps before `-i`. An
over-limit duration, sample rate or channel count fails before ffmpeg as non-retryable
`import_failed` (`track_too_long` / `sample_rate_too_high` / `channels_unsupported`); unparseable
metadata continues to validation so corrupt inputs still classify as damage, and a metadata read
timeout stays retryable `parse_timeout`. A clean decode indexes as before; a damaged FLAC is
losslessly re-encoded into a temporary file beside the staged upload, re-validated, and indexed
with its new `sha256` and size; any other decoded-damaged or non-FLAC file fails with the
non-retryable `file_damaged`. Infrastructure failures (spawn error, timeout, external signal kill,
ENOSPC/EACCES/EROFS/EIO/ENOMEM/EMFILE stderr, or non-ENOENT stat/hash errors) retry as
`import_failed`, never `file_damaged`, and a validation timeout or signal kill never triggers a
repair pass. A library rescan never repairs existing files.

### 5.2 Streaming

`GET /tracks/{id}/stream` serves the **original file** with:

- `Accept-Ranges: bytes`, honoring `Range` (`206 Partial Content`) — required for seeking and
  for the renderer (Chromium) to start playback before the whole file arrives.
- `Content-Type` from the stored container (`audio/flac`, `audio/mpeg`, `audio/ogg`, …).
- `ETag: "<sha256-prefix>"` + `Cache-Control: private, max-age=0, must-revalidate` so clients can
  revalidate cheaply.
- `Content-Disposition: inline`; a separate `/download` endpoint sets `attachment`.

Codecs the client cannot decode natively (ALAC, APE, WMA, DSD) go through a **transcode cache**
(M4, [ADR-0021](adr/0021-transcode-cache.md)): the worker's `media.derivative` job produces
`derived/transcode/{sha256}/{profile}.{ext}` and `GET /tracks/{id}/stream` serves that file with the
same Range/ETag machinery when it exists. There is no live streaming transcode: a missing
derivative is answered with the original bytes, so the play never waits for an encoder, and the
request enqueues the job for the next play. The cache is opt-in (`TRANSCODE_ENABLED=false` by
default, which keeps AC-21's import rejection) and bounded by `TRANSCODE_CACHE_MAX_MB`, evicted
least-recently-used by mtime. `GET /tracks/{id}/download` always returns the original file.
([ADR-0005](adr/0005-audio-storage-and-streaming.md))

### 5.3 Classification

"Classify by categories" is implemented in three escalating tiers so the MVP ships without an
ML dependency:

1. **From tags** (MVP) — genre, year, BPM if present; normalised through a curated
   `genre_aliases` table (e.g. `Drum & Bass`, `DnB`, `drumandbass` → `drum-and-bass`).
2. **From rules** (MVP) — *smart collections* stored as JSON rules evaluated to a `tracks`
   query: `year < 1990`, `addedAt < now-30d`, `bitrateDepth = lossless`, `playCount = 0`.
   Deterministic, explainable, no job needed.
3. **From audio analysis** (M4) — BPM/key/energy/loudness via `essentia.js` in the worker,
   feeding mood categories and the recommendation model. The `track_features` table is
   written by the backfill (§6); its 512-dim embedding is a `double precision[]`, not
   pgvector — see the ADR-0012 implementation note. ([ADR-0006](adr/0006-metadata-and-classification.md))

### 5.4 Worker job execution

The worker is a second entrypoint on the same image (`node dist/worker.js`). One queue runs jobs
in parallel, the others deliberately do not:

| Queue | `batchSize` | Jobs in flight | Why |
| --- | --- | --- | --- |
| `import.upload` | `WORKER_CONCURRENCY` | up to `WORKER_CONCURRENCY`, max 4 | I/O plus ffmpeg: preflight metadata limits, SHA-256, full decode validation (and FLAC repair on damage, capped by `MEDIA_THREADS`/`-t`), tag parse, cover resize, one insert transaction per file |
| `import.scan` | 1 | 1 | walks one tree; two scans would race over the same paths |
| `tags.write` | 1 | 1 | rewrites one file per job; parallelism only adds write contention |
| `library.gc` | 1 | 1 | one sweep (including orphan `metadata_enrichments` and `metadata_enrichment_attempts` rows), plus re-enqueue of lost `tags.write` jobs and the feature/enrichment backfill sweeps |
| `media.derivative` | 1 | 1 | one derivative encode at a time beside up to four import validations/repairs; each ffmpeg process is capped by `MEDIA_THREADS`. Created and worked only when `TRANSCODE_ENABLED` is on |
| `features.analyze` | 1 | 1 | CPU-bound WASM/decode work: one track at a time whatever the import concurrency is; jobs travel below priority 0 (priority -1) |
| `enrichment.fetch` | 1 | 1 | background metadata lookup with MusicBrainz → Deezer/Wikipedia fallback (ADR-0027, ADR-0029): one entity at a time behind the guarded 1 req/s client; sent at priority -1; created and worked only while `ENABLE_ENRICHMENT` is on |
| `soulseek.download` | 1 | 1 | one download-record kick: enqueue at slskd, poll transfer state, validate the completed bytes and stage the synthetic import; the two-second worker sweep advances every active record and recovers lost kicks; created and worked only while `SOULSEEK_ENABLED` is on (ADR-0031) |
| `lyrics.fetch` | 1 | 1 | on-demand lyrics lookup for one track (LRCLIB → lyrics.ovh) behind the guarded 1 req/s client; enqueued once per track by the API on a cache miss (`singletonKey: lyrics:<trackId>`); created and worked only while `ENABLE_LYRICS` is on (ADR-0032) |

`import.upload` is registered with pg-boss `perJobResults: true`, so the handler resolves one
`JobResult` per job and each job's completion, retry and failure is settled on its own. A job that
throws is the only one retried, with the queue's backoff; a terminal failure (`unsupported_codec`,
`file_damaged`, `checksum_mismatch`, preflight `track_too_long` / `sample_rate_too_high` /
`channels_unsupported`, `library_path_collision`, or retries exhausted) is written into
`import_jobs` and the job is completed, because nothing is left to retry. Infrastructure failures
(`IntegrityUnavailableError`) stay retryable `import_failed` until the retry budget ends. The
batch loop keeps
at most `batchSize` handlers running and never rejects, so one unhandled rejection cannot retry the
batch or kill the process.

`WORKER_CONCURRENCY` therefore means **concurrent import handlers per worker process** (the pg-boss
batch size), not "rows the worker walks sequentially". It is clamped to `MAX_PARALLEL_IMPORTS = 4`
whatever the env value says: one in-flight import can hold a 16 MiB embedded cover decoded by sharp
(~60 MB as RGB) plus a few MB of parsed tags, so 4 × ~70 MB fits the 1 GB worker limit in
`deploy/docker-compose.yml` and 16 × 70 MB does not. Each in-flight import also runs ffmpeg decode
validation (and a repair encode for damaged FLAC) with decoder/encoder threads capped by
`MEDIA_THREADS` and `-t` capped by `maxTrackDurationSec` (ADR-0025). The worker's SQL pool is
`max(min(WORKER_CONCURRENCY, 4) + 2, 4)` connections: four for one import plus the GC sweep, one more
per extra in-flight index transaction.

Shutdown: `SIGTERM` stops fetching first (`offWork`), waits up to 8 s for the batch in flight, then
stops pg-boss and the pool. A job still active when the grace expires is failed by pg-boss and
retried on the next start. The "no orphan `tracks` row, no referenced-but-missing file" invariant
holds either way: the file move precedes the insert and the insert is a single transaction
([`ROADMAP.md`](product/ROADMAP.md) M1 exit criterion 6).

Throughput is measured, not assumed: `scripts/bench-import.ts` seeds upload sessions from
`test/fixtures`, enqueues N `import.upload` jobs and reports wall clock, jobs/s and per-job p95 at
a given concurrency (`docs/qa/TESTING.md` §3.6).

### 5.5 Automatic metadata enrichment

Metadata enrichment runs automatically in the background (ADR-0027) and is enabled by default
(`ENABLE_ENRICHMENT=true`) with no required configuration. MusicBrainz is primary; when it has no
match or is unavailable, Deezer supplies facts, artist photos, album covers and popularity and
Wikipedia/Wikidata (English, then Spanish) supplies a biography (ADR-0028, ADR-0029). With `ENABLE_ENRICHMENT=false` the
server omits the `enrichment.musicbrainz` capability, reports the required boolean
`features.externalEnrichment: false`, the three enrich routes answer 404 `not_found` with
`details.reason: enrichment_disabled` before spending the shared rate-limit bucket, and the
worker neither creates, sweeps nor works `enrichment.fetch`. `ENRICHMENT_CONTACT` is the contact
in the MusicBrainz User-Agent: empty or blank falls back to the project URL
(`DEFAULT_ENRICHMENT_CONTACT` in `packages/config`), and an explicit value must be
non-placeholder, single-line printable ASCII and ≤200 characters after trim.

The shared package `packages/enrichment` holds the guarded client
(`createSafeEnrichmentHttpClient`, SECURITY §6.6), MusicBrainz and Deezer mappers, the fallback
chain (`createFallbackEnricher`), Lucene escaping, serialized 1 req/s limiter
(`SerializedRateLimiter`), repository helpers and attempt policy used by both the API and the
worker. Only an entity's stored names leave the server: an artist's name; an album's title and
credited artist; a track's title and credited artist (album-artist fallback, no album title).
Deezer results are accepted only on an exact normalised name/title match and record their
provider (`source`, `deezerId`, `descriptionSource`, `popularity`, `image.source`, `cover.source`).
When MusicBrainz supplies a Wikipedia (`en`/`es`) link, or a Wikidata link resolved to an
English/Spanish article, the resolved article title and thumbnail URL are sent to
`en.wikipedia.org` / `es.wikipedia.org` / `upload.wikimedia.org` / `thumb.wikimedia.org` and the
entity id to `www.wikidata.org`; a Deezer fallback searches `en.wikipedia.org` then
`es.wikipedia.org` for the artist name and downloads its picture/cover from
`cdn-images.dzcdn.net`. Image bytes are accepted only as exact
`image/jpeg`/`image/png`/`image/webp` matching magic bytes (≤2 MiB) and stored under
`derived/enrichment/artist/<sha256>.<ext>` or `derived/enrichment/album/<sha256>.<ext>`. No audio,
path, library id or listening history is sent, `links` are stored but never fetched, and no Cover
Art Archive image is downloaded.

The worker sweep `enqueueMissingEnrichments()` pages artists, albums and tracks that have no
`metadata_enrichments` row and no fresh failed attempt, in deterministic type order and ascending
id order (500 per page, 10,000 per run), and sends `enrichment.fetch` jobs at priority -1 with an
hour-long `singletonKey` throttle per entity. It runs at worker boot, after every `import.upload`
and `import.scan` finishes, after `library.gc`, and on a 15-minute retry timer; existing libraries
backfill at boot/GC and newly imported files shortly after import. A job at `batchSize: 1` loads the stored names, runs
the lookup, and upserts one `metadata_enrichments` row keyed `(entity_type, entity_id)` inside a
short transaction locking the entity row `FOR KEY SHARE` so a concurrent delete writes no orphan
row; an existing cache row is skipped. `EnrichmentNotFoundError` records a `not_found` attempt in
`metadata_enrichment_attempts` (and `EnrichmentUnavailableError` an `unavailable` attempt that
throws so pg-boss retries with its backoff); attempt writes take the same entity-row
`FOR KEY SHARE` lock in a short transaction, so a concurrent delete leaves no orphan attempt. A success clears
the attempt; the sweep skips `not_found` for 30 days and `unavailable` for 15 minutes, while a cached
row skips forever. API track/album deletes, rescan removals and `library.gc` clear both cache and
attempt rows for deleted entities; `library.gc` also prunes unreferenced artist image and album
cover files (`orphanEnrichmentImages`).

`GET /artists/{artistId}/image` serves the cached artist photo from
`derived/enrichment/artist/` and `GET /albums/{albumId}/cover` serves the cached external album
cover from `derived/enrichment/album/`, each with its stored content type, a weak ETag from the
SHA-256, 304 on `If-None-Match` and 404 `no_image`/`no_cover` when absent; both share the
cover-art 600/min per-account bucket (ADR-0028, ADR-0029).

`POST /artists/{artistId}/enrich`, `POST /albums/{albumId}/enrich` and
`POST /tracks/{trackId}/enrich` remain as the manual refresh on this automatic system: they share
one 10-request / 60 s per-account bucket (429 `rate_limited` with positive `Retry-After`), answer
404 on no match and 503 on an upstream failure, update attempts and return the cached object. A
detail read (`GET /artists/{id}`, `/albums/{id}`, `/tracks/{id}`) carries an optional `enrichment`
object decoded and sanitised from the cache (unknown keys and wrong-typed fields dropped), `null`
when not cached yet or no usable fields remain; list responses omit it. Enrichment is
display-only and never modifies stored tags or audio files. The API and worker each serialize
their own outbound requests at 1 req/s; the limiter is per process, so a manual refresh can
overlap a worker lookup (≤2 req/s combined in the worst case). This is an accepted limitation
of the supported single-API/single-worker compose topology; a multi-process deployment needs a
coordinated limiter first (ADR-0027 revisit condition).

### 5.6 Soulseek acquisition (opt-in)

`SOULSEEK_ENABLED=true` plus `SOULSEEK_BASE_URL` and `SOULSEEK_API_KEY` turns on acquisition
through an operator-run slskd companion (ADR-0031), bundled as the `soulseek` compose profile or
external. `slskd` shares nothing, publishes no ports, and its config/transfer SQLite file under
`data/soulseek/slskd` is a disposable cache; all product state is `soulseek_downloads` in
Postgres. While the flag is off the capability is absent, every `/soulseek/*` route answers 404
`not_found` (`details.reason: soulseek_disabled`) before spending quota, and the queue/sweep is
not created.

The API proxies search to slskd asynchronously: `POST /soulseek/searches` starts a search with a
server-chosen UUID, `GET /soulseek/searches/{id}` polls it and normalises results (allow-listed
extensions, `MAX_UPLOAD_MB` cap, sanitised display names, deterministic id and order, 200-result
cap). `POST /soulseek/downloads` takes `(searchId, resultId)`, resolves the remote path again
from slskd's stored search, enforces the free-space and ten-active-download bounds, and writes a
durable record. The worker's `soulseek.download` handler and two-second sweep move it through
`queued → downloading → validating → [awaiting_confirmation] → importing → succeeded` (or
`failed`/`cancelled`). Completed bytes are moved out of slskd's downloads directory into
`data/soulseek/staged/<downloadId>`, checked for size, `detectAudio` magic/extension,
`preflightTrackLimits`, `ensureImportableAudio` (full decode and FLAC repair, ADR-0025), and an
advisory suspected-lossy spectral check for lossless containers. A suspected file is held in
`awaiting_confirmation` with a warning and confirmed (`importing`) or discarded by the owner; the
check never rejects on its own. A validated, non-flagged file becomes a synthetic `uploads` row
with one `0.part` chunk plus an `import.upload` job, so dedupe, indexing, cover extraction,
enrichment and analysis are the existing pipeline; an existing digest succeeds with
`alreadyInLibrary: true`. Validation failures leave no track and surface the stable code and
message on the download record; staged bytes and failed records are cleaned on failure, cancel
and the 48 h confirmation expiry. The desktop adds a capability-gated Downloads page
(`soulseek` + `features.soulseek`) for search, download, progress, confirmation, cancel and
retry.

### 5.7 Lyrics (on demand, ADR-0032)

`ENABLE_LYRICS=true` (the default, independent of `ENABLE_ENRICHMENT`) advertises the `lyrics`
capability and `features.lyrics` and turns on on-demand lyrics lookup from public keyless
providers: LRCLIB primary (`/api/get` exact lookup with a ±2 s duration tolerance, then a strict
normalised-name `/api/search` fallback; synced LRC + plain text) and lyrics.ovh fallback (plain
text). There is **no library-wide backfill sweep**: `GET /tracks/{trackId}/lyrics` reads the
`track_lyrics` row only and never performs an outbound request. A cache miss for a live track
enqueues one deduplicated `lyrics.fetch` job (`singletonKey: lyrics:<trackId>`) and answers 404
`not_found` with `details.reason: lyrics_pending`; a fresh `not_found` attempt (30 days) answers
`lyrics_not_found`, a fresh `unavailable` attempt (15 minutes) answers `lyrics_unavailable`,
neither enqueuing. `POST /tracks/{trackId}/lyrics/refresh` is the manual refresh: it looks up
synchronously, stores the row, clears or records the attempt and answers 200 / 404
`lyrics_not_found` / 503 `service_unavailable`, with its own 10/min per-account bucket. With
`ENABLE_LYRICS=false` the capability is absent, `features.lyrics` is false, both routes answer
404 `not_found` with `details.reason: lyrics_disabled` before spending quota, and the worker
neither creates nor works `lyrics.fetch`.

The shared package `packages/lyrics` holds the guarded provider chain (`createLyricsFetcher`,
SECURITY §6.6: the enrichment guard with `lrclib.net` and `api.lyrics.ovh` in the exact host
allow-list, a dedicated process-wide 1 req/s limiter, 5 s timeout, 10 MiB response cap, up to 4
attempts for transient 429/5xx with `Retry-After`, and the `BerryDisco/<version> (<contact>)`
User-Agent from `ENRICHMENT_CONTACT`), the LRC parser (`parseLrc`), text sanitisation/caps, the
`track_lyrics`/`track_lyrics_attempts` repository and `presentTrackLyrics`. Only the track's
stored title, credited artist (album-artist fallback) and duration leave the server; a record is
accepted only when its normalised title and artist equal the stored ones and its duration is
within ±2 s. The worker job at `batchSize: 1` skips a cached row, writes no orphan row when the
track disappears (row lock `FOR KEY SHARE`), records `not_found` without retrying, and records
`unavailable` then throws so pg-boss retries with its backoff. The API returns `TrackLyrics`
(`trackId`, `source`, `instrumental`, `synced`, `plain`, `lines`, `fetchedAt`), parsing the stored
LRC into `lines` on read. The desktop Now Playing overlay has a full lyric mode toggled from a
`Lyrics` control (active synced line highlighted and auto-centred, neighbours dimmed, transport
pinned), a one-line live subtitle under the track meta that opens it, and the
loading/no-lyrics/instrumental/error states; the surface is gated on `lyrics` +
`features.lyrics`.

---

## 6. Data model

PostgreSQL 16. UUIDv7 primary keys (sortable by creation). All timestamps `timestamptz` in UTC.
The DDL lives in `packages/db/migrations/*.sql` — hand-written SQL, the only schema source (there is
no schema DSL and no generator: the migrations carry extensions, functions, triggers and GIN/GiST
indexes) — and this is the shape. The committed structural snapshot
`packages/db/src/schema-snapshot.json` (tables, columns, types via `format_type` — precision included —
nullability, defaults, identity/generated attributes, collations, indexes
and primary-key/unique constraints, read from `information_schema`/`pg_catalog`, not `pg_dump`;
index/default text is deparsed, so stable per Postgres major) is regenerated with
`pnpm schema:snapshot` after every migration that changes a table, column, index or
primary-key/unique constraint, and compared
against the live migrated database by `packages/db/src/schema-snapshot.test.ts` in `pnpm test`.

Planner statistics after bulk writes: a bulk path that rewrites thousands of rows in one go
(`import.scan` of an existing folder, the organise move, the load seeding) leaves the planner
on pre-import statistics, and `postgres.js` prepared statements can reuse the stale plan for
the life of a connection — LOAD_TEST §5 measured the artist-filtered track list at p95
42.1 ms before `ANALYZE` against 6.5 ms after it (LOAD_TEST §7.2). The rule: such a path must
`ANALYZE` the touched tables once after the batch, not per row. The worker's import does this
when a scan or organise actually imported or removed rows (`analyzeImportedTables` over
`tracks, albums, artists, track_artists`, pinned by `apps/worker/src/import-analyze.test.ts`);
the single-file `import.upload` path inserts one row at a time and is exempt because
autovacuum/autoanalyze catches up with it. Threshold: any bulk run with at least one row
moved — the cost of one `ANALYZE` per touched table is trivial against the stale-plan risk,
and there is no measured smaller threshold worth encoding.

```mermaid
erDiagram
  users ||--o{ refresh_tokens : owns
  artists ||--o{ albums : "album artist"
  artists ||--o{ track_artists : performs
  albums ||--o{ tracks : contains
  genres ||--o{ tracks : classifies
  tracks ||--o{ track_artists : credits
  tracks ||--o{ track_content_hashes : supersedes
  tracks ||--o{ play_events : "played as"
  tracks ||--o{ playlist_items : listed_in
  playlists ||--o{ playlist_items : contains
  uploads ||--o| tracks : "produces"
  tracks ||--o{ soulseek_downloads : "indexed from"
  tracks ||--o| track_lyrics : "has cached lyrics"
  tracks ||--o| track_lyrics_attempts : "has a lyrics attempt"

  users { uuid id PK
          text email UK
          text password_hash
          timestamptz created_at }
  tracks { uuid id PK
           uuid album_id FK
           uuid genre_id FK
           text title
           int track_no
           int disc_no
           int duration_ms
           int year
           text codec
           text container
           int bitrate_kbps
           text bitrate_mode
           int sample_rate_hz
           int channels
           text metadata_confidence
           text file_path UK
           text sha256 UK
           bigint file_size
           text tag_write_status
           text tag_write_error
           int tag_write_revision
           text tag_write_sha256
           timestamptz tag_write_at
           timestamptz tag_write_claimed_at
           timestamptz added_at
           timestamptz updated_at
           tsvector search_doc }
  track_content_hashes { text sha256 PK
                         uuid track_id FK
                         timestamptz superseded_at }
  albums { uuid id PK
           uuid album_artist_id FK
           text title
           int year
           text cover_sha256 }
  artists { uuid id PK
            text name
            text sort_name }
  genres { uuid id PK
           text slug UK
           text name }
  playlists { uuid id PK
              text name
              bool is_smart
              jsonb rules }
  collections { uuid id PK
                text slug UK
                text name
                text description
                bool is_smart
                bool is_built_in
                jsonb rules
                timestamptz created_at
                timestamptz updated_at }
  play_events { uuid id PK
                uuid track_id FK
                timestamptz started_at
                int ms_played
                int position_ms
                bool completed
                text source }
  track_features { uuid track_id PK,FK
                   text status
                   double bpm
                   text key
                   text scale
                   double energy
                   double valence
                   double loudness
                   double danceability
                   double[] embedding "512 dims"
                   text source
                   int attempts }
  soulseek_downloads { uuid id PK
                       text status
                       int progress
                       uuid search_id
                       text result_id
                       text username
                       text remote_filename
                       text display_filename
                       text folder
                       text extension
                       bigint size_bytes
                       bigint bytes_transferred
                       int bitrate_kbps
                       int duration_ms
                       int sample_rate_hz
                       int bit_depth
                       bool lossless
                       uuid batch_id
                       uuid transfer_id
                       uuid upload_id
                       uuid import_id
                       uuid track_id FK
                       int attempts
                       bool already_in_library
                       jsonb warnings
                       text error_code
                       text error_message
                       timestamptz confirmed_at
                       timestamptz created_at
                       timestamptz updated_at
                       timestamptz finished_at }
  track_lyrics { uuid track_id PK
                 text source
                 int provider_id
                 bool instrumental
                 text plain_lyrics
                 text synced_lyrics
                 timestamptz fetched_at }
  track_lyrics_attempts { uuid track_id PK
                          text outcome
                          timestamptz attempted_at }
  uploads { uuid id PK
            text status
            text original_filename
            bigint declared_size
            bigint bytes_received
            text content_type
            text sha256_declared
            text sha256_actual
            int chunk_size
            int chunk_count
            uuid duplicate_track_id FK
            text error_code }
  import_jobs { uuid id PK
                uuid upload_id FK
                text status
                int progress
                uuid track_id FK
                jsonb warnings
                text error_code
                text error_message
                timestamptz started_at
                timestamptz finished_at }
  metadata_enrichments { text entity_type PK
                         uuid entity_id PK
                         text source
                         text musicbrainz_id
                         jsonb payload
                         timestamptz fetched_at }
  metadata_enrichment_attempts { text entity_type PK
                                 uuid entity_id PK
                                 text outcome
                                 timestamptz attempted_at }
```

Non-obvious choices:

- **`tracks.sha256` is unique** and is the digest of the bytes currently on disk. Duplicate
  detection is a database guarantee, not a worker convention. Re-uploading a file returns the
  existing track (`alreadyExists: true`). A tag edit rewrites the file, so the superseded digest
  moves to `track_content_hashes` (also unique) and every duplicate lookup consults both, via
  `findTrackIdByContentHash()`: a copy taken before the edit still resolves to the same track
  instead of creating a second row ([ADR-0015](adr/0015-tag-writeback.md)).
- **`tracks.tag_write_*` is the write queue's durable state**, not a cache of the file: `pending`
  (queued), `running` (claimed), `written`, `failed` with a code, `unsupported` for a container
  that cannot be tagged in place. `tag_write_sha256` records the digest an in-flight write will
  produce, which is how `library.gc` resolves the one crash window between `rename()` and the
  digest update.
- **`tracks.file_path` is unique and relative** to `data/library`. Absolute paths break volume
  moves and container recreation.
- **`album_artist` is a first-class artist row**, distinct from track-level `track_artists`.
  Compilations and features are the #1 source of library rot; modelling it up front avoids a
  migration in M3. `album_artist_id` is never null: a single-artist album has one album artist and
  one credit, not two rows.
- **`playCount` and `lastPlayedAt` are not columns.** They are derived from `play_events` in the
  query that serves `GET /tracks`, so the API can expose them in M1 without creating a counter that
  drifts when an event is dropped or deduped.
- **`albums.cover_sha256` is a content hash, not a foreign key to an image table.** Cover
  derivatives live in `derived/cover/{sha256[0:2]}/{sha256}.jpg` ([ADR-0005](adr/0005-audio-storage-and-streaming.md));
  the hash is the join key between the library index and the disposable cache. Re-importing the
  same album therefore reuses the artwork instead of duplicating it.
- **Transcodes are content-addressed cache entries too**, not rows: `derived/transcode/{sha256}/{profile}.{ext}`
  is keyed by the original digest, so the same bytes never encode twice and deleting the database
  loses no audio ([ADR-0021](adr/0021-transcode-cache.md)). `library.gc` reaps a derivative whose
  digest no track owns any more and enforces the size cap; nothing in Postgres tracks the cache.
- **`search_doc` is a generated `tsvector`** over title/artist/album with `unaccent` +
  `pg_trgm` for typo tolerance. No external search engine. (Revisit at >100k tracks.)
  Migration `0006_search_tuning.sql` adds the albums and artists trigram indexes and backfills
  `search_doc` with `unaccent`, so rows imported before the tuning match a folded query.
  `tracks` maintains its vector in its writers; `albums` and `artists` carry the same
  stored vector (GIN-indexed) maintained by database triggers (migration
  `0007_search_group_docs.sql`), so no writer can leave a group's candidates
  unindexable. Search candidate generation is a `UNION` of per-index branches
  (vector match, title/name trigram) over all three tables. The tracks group's branches are
  capped (500 rows per exact/title/album branch and 1 000 for the artist branch, exact by
  `ts_rank`, trigrams by `<->` distance through the GiST indexes of migration
  `0008_search_gist_indexes.sql`) and album/artist similarity is scored only for candidate
  rows through candidate-driven primary-key joins, so scoring work scales with the capped
  candidate set; candidate generation can still grow with the catalogue (every branch
  fetches an index-ordered margin of at most four times its cap — the exact branch ranks
  `ts_rank` only inside a lowest-id margin, and a trigram margin's boundary tie is
  completed by id — rather than ranking its whole match set), measured at 20k/60k tracks (the
  stress scale; the target is PRODUCT_SPEC §10.1's 2 000-track library) in
  docs/qa/LOAD_TEST.md section 7.5.
- **`play_events` is append-only.** Stats are derived with SQL aggregates; no counter columns to
  fall out of sync. Retention: keep raw events, aggregate on read (single user, small data).
  `position_ms` is nullable and additive (migration `0006_playback_position.sql`): it records the playhead offset a
  client reported with the event, which `ms_played` alone cannot express after a seek; events
  ingested before it existed report `ms_played` as their resume position.
- **Recommendations read the same rows the same way.** No precomputed table, no nightly batch, no
  state outside Postgres. The three surfaces are bounded queries merged with explicit `reason`
  labels (`recommendations.ts`), so the feature exists before audio analysis and does not change
  shape when `track_features` are populated. Since 2026-12-10 a track-seeded radio request also
  reads them: candidates the metadata predicates produce are ordered by cosine similarity over
  `track_features.embedding` (a LATERAL join keyed on the candidate track — there is no pgvector),
  restricted to rows from the same analysis window as the seed, with the metadata ordering as the
  tie-break and the fallback when the seed track has no `done` row. Album- and artist-seeded radio
  keep the metadata ordering (ADR-0012).
- **`collections` is its own table**, not a kind of playlist: `slug` (unique), `name`,
  `description`, `is_smart`, `is_built_in` and `rules` JSONB (`0001_init.sql`, seeded by
  `0002_seed_genres_and_collections.sql` with the built-in "Needs review" collection), served by
  its own endpoints `GET /collections` and `GET /collections/{id}/tracks` (§7), which evaluate the
  rules over `tracks` with the same Zod-validated rules schema the API exposes. `playlists` carry
  their own `is_smart`/`rules` for user smart playlists; manual and smart playlists share one
  table and one surface.
- **`metadata_enrichments` is an external cache, not library metadata.** Keyed polymorphically
  by `(entity_type, entity_id)` with no foreign key (the entity lives in `artists`, `albums` or
  `tracks`) and one row per entity, written by the automatic background backfill or an explicit
  refresh; it is not derived from files and a rescan never rebuilds it
  ([ADR-0024](adr/0024-metadata-enrichment.md), [ADR-0027](adr/0027-automatic-enrichment.md)).
  The payload is display-only and never modifies stored tags or audio; the `fetched_at` column is
  authoritative over the payload timestamp on read. `patchTrack`/`deleteTrack` remove track rows
  and emptied-album rows in the same transaction, `scanLibrary` clears removed track and
  emptied-album rows, and `library.gc` sweeps orphan rows for all three entity types
  (`orphanEnrichments` in `GcResult`). An in-flight lookup locks its entity row with `FOR KEY
  SHARE` before upserting, so a concurrent delete returns 404 and leaves no cache row.
- **`metadata_enrichment_attempts` stores the retry policy for failed lookups.** Keyed
  `(entity_type, entity_id)` with no foreign key and one row per entity (`outcome` is `not_found`
  or `unavailable`, `attempted_at` the last failure). Added by migration
  `0011_metadata_enrichment_attempts.sql` (ADR-0027). A success deletes the row; the sweep skips
  a fresh `not_found` for 30 days and a fresh `unavailable` for 15 minutes. The same delete, rescan
  and GC cleanup paths clear orphan rows (`orphanEnrichmentAttempts` in `GcResult`). The payload
  also carries the ADR-0028 optional artist `description`, `wikipediaUrl`, `aliases`, `genres`,
  `members`, `links` and `image` (`contentType` + `sha256`, pointing at
  `derived/enrichment/artist/<sha256>.<ext>`; `library.gc` prunes unreferenced files as
  `orphanEnrichmentImages`), and album/track `genres` (album also `links`). ADR-0029 adds the
  Deezer fallback provenance (`source` may be `deezer`, `musicbrainz_id` becomes nullable by
  migration `0012_enrichment_fallback_sources.sql`, payload `deezerId`,
  `descriptionSource`, `popularity`, `image.source`) and the album `cover` pointing at
  `derived/enrichment/album/<sha256>.<ext>` (pruned by the same GC field).

- **`track_features` is the M4 analysis row, written when a pg-boss round terminates.** The worker
  decodes each track with ffmpeg (mono, 44.1 kHz, first 300 s — the decode cap, unchanged), then
  `selectAnalysisWindow` (`apps/worker/src/features/signal.ts`) selects the loudest
  `ANALYSIS_WINDOW_SECONDS` of the decoded signal (default 20 s, range 10–300; candidate starts
  every 1 s plus the end-aligned start, earliest wins ties; 300 = the whole decode). Essentia.js
  (WASM) and the fallback estimators run over that window only, and **all seven stored columns
  (`bpm`, `key`, `scale`, `energy`, `valence`, `loudness`, `danceability`) plus the 512-dim
  mel-band embedding describe the window**, not the whole track: energy and loudness read higher
  than whole-track values on tracks with quiet passages, and the embedding's 16 time segments tile
  the window (ADR-0012 amendment, 2026-12-10). `analyzer_version` carries a `+window<N>s` suffix
  recording the configured window (e.g. `essentia.js-0.1.3+berrydisco-signal-1+window20s`); rows
  without the suffix are pre-window whole-decode rows, and rows under different suffixes are not
  comparable with each other — cosine similarity and the feature envelope are meaningful only
  among rows sharing the same suffix. Valence is a BerryDisco heuristic over the window (core
  essentia has no valence algorithm and its ML mood models are not bundled), and the embedding is
  computed in the worker over the window. `source` records per row whether the numbers are
  `essentia` or the deterministic `signal-fallback` estimators used when the WASM analyser
  cannot run, over the same selected window; fallback rows are never presented as essentia output. A `done` row always
  carries the complete set (enforced by CHECK constraints); a `failed` row records the
  attempts so far and is `source = 'none'` with `analyzer_version = 'none'` and every
  feature/embedding column null (no analysis produced it — a terminally failed re-analysis
  clears the previous window's numbers rather than keeping them under `failed`). A `failed` row is
  terminal only at `attempts >= 3`: below that the sweep re-enqueues the track and
  `GET /server/stats` counts it as pending, not failed, so `featuresPendingCount` is
  `trackCount - featuresAnalyzedCount - featuresFailedCount` and the three counters always
  sum to `trackCount`. A `done` row is analysis-current only when its `analyzer_version` ends
  in the currently configured `+window<N>s` suffix. No row means pending, which is the
  resumable state of the low-priority `features.analyze` backfill — a restart re-sends the
  tracks without a `done` row and those whose `done` row's suffix does not match the
  configured window, and recomputes none of the matching-suffix rows: changing
  `ANALYSIS_WINDOW_SECONDS` therefore re-analyses the library on the next sweep, and a library
  analysed before the window existed is repaired the same way. `featuresAnalyzedCount`
  (`count(*)` of `done` rows) is not suffix-aware: it counts rows whose stored features may
  still be superseded by the window in flight, so it can report a library as fully analysed
  while a window-change re-analysis is queued, and `featuresPendingCount` correspondingly
  understates that re-analysis backlog. The sweep pages in batches of 500 until the
  backlog is enqueued or 10,000 jobs are sent in one run (`FEATURES_SWEEP_MAX_ENQUEUED` in
  `apps/worker/src/features/analyze.ts`), so a 10k-track library drains in one sweep rather
  than 500 tracks per 6-hourly GC. Progress is visible in `GET /server/stats`
  (`featuresAnalyzedCount`, `featuresPendingCount`, `featuresFailedCount`). The embedding is
  a `double precision[]` with a `cardinality = 512` check, not pgvector: the shipped
  Postgres images carry no vector extension (migration `0006_track_features.sql`). The one reader
  besides the worker that writes it is track-seeded radio (§6, ADR-0012 signal 1), which orders
  `similar_to` by cosine similarity over it within the metadata candidate set.

- **`soulseek_downloads` is durable acquisition state, separate from `uploads`.** One row per
  requested search result: the resolved remote identity and metadata, the slskd batch/transfer
  ids, bytes/progress, advisory `warnings` JSONB, the synthetic `upload_id`/`import_id` once
  handed to the import pipeline, `track_id` once indexed, `already_in_library`, terminal
  `error_code`/`error_message`, and timestamps including `finished_at`. It is not a library
  table: deleting a track nulls `track_id` (`ON DELETE SET NULL`), and no table in the library
  depends on it. `slskd`'s SQLite state is a disposable cache (ADR-0003 amendment, ADR-0031).

- **`track_lyrics` is an external lyrics cache, not library metadata.** One row per track
  (`track_id` primary key referencing `tracks(id)` with `ON DELETE CASCADE`): `source` (`lrclib`
  or `lyricsovh`), nullable `provider_id`, `instrumental`, sanitised `plain_lyrics`, raw
  `synced_lyrics` LRC parsed on read, `fetched_at`; a check requires text or the instrumental
  flag (migration `0014_track_lyrics.sql`, ADR-0032). `track_lyrics_attempts` (`track_id`
  primary key, `outcome` in `not_found`/`unavailable`, `attempted_at`) holds the retry policy:
  a success deletes the row, `not_found` suppresses a new fetch for 30 days and `unavailable`
  for 15 minutes. Both cascade with the track, so track deletion and rescan removals leave no
  orphans and no GC sweep was added; writes lock the track row `FOR KEY SHARE`. Display only:
  lyrics never modify tags or audio files.

---

## 7. API surface

Base path `/api/v1`. Full contract: [`docs/api/openapi.yaml`](api/openapi.yaml); conventions,
errors, pagination and versioning: [`docs/api/API.md`](api/API.md).

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` |
| Server | `GET /health`, `GET /health/ready`, `GET /server/info`, `GET /server/stats`, `GET /server/stats/tracks`, `GET /server/stats/albums`, `GET /server/stats/artists`, `GET /server/stats/year-in-review` |
| Library | `GET /tracks`, `GET /tracks/{id}`, `POST /tracks/{id}/enrich`, `PATCH /tracks/{id}`, `DELETE /tracks/{id}`, `POST /tracks/delete` |
| Lyrics | `GET /tracks/{id}/lyrics` (cache read; a miss enqueues one `lyrics.fetch` job and answers 404 `lyrics_pending`), `POST /tracks/{id}/lyrics/refresh` (manual refresh) — capability `lyrics` + `features.lyrics`, absent while `ENABLE_LYRICS=false` (ADR-0032) |
| Media | `GET /tracks/{id}/stream`, `HEAD /tracks/{id}/stream`, `GET /tracks/{id}/download`, `GET /tracks/{id}/cover`, `GET /artists/{id}/image`, `GET /albums/{id}/cover` |
| Browse | `GET /albums`, `GET /albums/{id}`, `POST /albums/{id}/enrich`, `GET /artists`, `GET /artists/{id}`, `GET /artists/{id}/related`, `POST /artists/{id}/enrich`, `GET /genres`, `PATCH /genres/{id}` |
| Upload | `POST /uploads`, `GET /uploads/{id}`, `PUT /uploads/{id}/chunks/{n}`, `POST /uploads/{id}/complete`, `GET /imports/{id}`, `GET /imports?ids=` |
| Playlists | `GET/POST /playlists`, `PATCH/DELETE /playlists/{id}`, `POST/PATCH /playlists/{id}/items`, `DELETE /playlists/{id}/items/{itemId}`, `POST /playlists/mutations` (batched, ordered, idempotent replay, M3) — manual and smart playlists share one table and one surface |
| Collections | `GET /collections`, `GET /collections/{id}/tracks` — rule evaluation over `tracks`, including the seeded "Needs review" collection |
| Organise | `GET /library/organise/plan` (dry-run diff, nothing moves), `POST /library/organise/apply` (explicit `confirm`, enqueues `library.organise`; the worker renames and updates `tracks.file_path`) |
| Playback | `POST /playback/events`, `GET /server/playback` |
| Recommendations | `GET /recommendations/radio`, `GET /recommendations/forgotten`, `GET /recommendations/discovery` — deterministic rows derived from the index and play history, each with a `reason` (M4) |
| Search | `GET /search` — ranked `tsvector` + `pg_trgm`, grouped, one cursor per group |
| Soulseek (opt-in) | `POST /soulseek/searches`, `GET /soulseek/searches/{searchId}`, `GET/POST /soulseek/downloads`, `GET /soulseek/downloads/{downloadId}`, `POST /soulseek/downloads/{downloadId}/confirm|cancel|retry` — capability `soulseek`, absent while `SOULSEEK_ENABLED=false` (ADR-0031) |

The three enrich endpoints are the manual refresh on the automatic background enrichment system
(ADR-0024, ADR-0026, ADR-0027): they answer 404 `not_found` (`details.reason: enrichment_disabled`)
before spending the shared 10/min per-account bucket while `ENABLE_ENRICHMENT=false` (capability
absent, `features.externalEnrichment` false); enabled, they answer 404 on no match, 429 on the
11th call in a minute, and 503 on an upstream failure. Only `GET` detail responses include an
optional `enrichment` object read from `metadata_enrichments` (list responses omit it).

Conventions worth stating in the architecture, not just the API doc: **cursor pagination**
(`?cursor=&limit=`, opaque base64 of `(sort_key, id)`), **`If-None-Match` revalidation** on list
endpoints via weak ETags, **`Idempotency-Key`** on all `POST` that create rows, and
**`X-Request-Id`** echoed in every response and in logs.

Recommendations are the one read surface whose answer depends on history rather than only on the
index, so they state their basis instead of hiding it: every row carries `similar_to`,
`because_you_play` or `rediscover`, the ordering is deterministic, and a library with no plays is a
200 with fewer (or zero) rows, never an error. Radio is the exception to "never an error": its
seed id is required input, so a seed the library does not contain is a `404`, and an empty library
has no seed to offer — Forgotten favourites and Discovery are the two surfaces that answer
`200 {items: []}` on an empty library (API.md §15). Track-seeded radio ranks `similar_to` by embedding cosine similarity when the seed track has a
comparable `done` row and falls back to the metadata ordering when it does not (2026-12-10,
ADR-0012 signal 1); the endpoint shipped before the analysis pass existed and kept its shape when
the ranking started reading the embedding.

---

## 8. Clients

### 8.1 Electron (`apps/desktop`)

Three processes, strict boundaries:

| Layer | Owns | Never does |
| --- | --- | --- |
| **main** | Token custody (`safeStorage`), window lifecycle, auto-update, native file dialogs, chunked upload worker (resumable across window reloads) | Render UI, parse audio |
| **preload** | Typed `contextBridge` surface, allow-listed IPC channels | Expose `fs`, `ipcRenderer` raw |
| **renderer** | React 19, React Router, TanStack Query, Zustand for player state, `<audio>` + Web Audio graph | Touch disk, hold refresh tokens in `localStorage` |

Classes the renderer may never see use `contextIsolation: true`, `sandbox: true`,
`nodeIntegration: false`, a strict CSP and `webSecurity` on. Security posture:
[`docs/SECURITY.md`](SECURITY.md) §4.

Rationale for putting uploads in main: a 2 GB upload must survive a renderer reload, and the
renderer should not own a filesystem handle. ([ADR-0007](adr/0007-client-state-and-offline.md))

**Lyrics in Now Playing (ADR-0032).** The Now Playing overlay (`components/NowPlaying.tsx`) has a
full lyric mode toggled from a `Lyrics` control in the secondary row: it replaces the title block
and the queue with a large scrolling lyric view while the waveform, transport and secondary row
stay pinned. The active synced line is bright with a berry accent rule and auto-centred
(`scrollTo`, `smooth` unless reduced motion); a `requestAnimationFrame` loop reads the `<audio>`
element while playing and re-renders only when the line changes. A one-line live subtitle
(`components/NowPlayingLyrics.tsx`) under the artist/album meta shows the current synced line and
opens the view on click. The TanStack Query hook (`hooks/useLyrics.ts`) prefetches on play, polls
`GET /tracks/{id}/lyrics` every 1.5 s for at most 30 s while it answers `lyrics_pending`, and
exposes a `Refresh lyrics` control over `POST /tracks/{id}/lyrics/refresh`. Plain-only lyrics
render statically; loading, `No lyrics`, `Instrumental` and `Could not load lyrics` + `Retry` are
covered; no control renders and no lyrics request is made without the `lyrics` capability and
`features.lyrics` (`lib/capabilities.ts` `canViewLyrics`).

**Search, stats, organise, enrichment and Soulseek (M3/post-M4, desktop).** Capability-gated surfaces ship in
the renderer: Search (`GET /search`, capability `search`), Stats (`GET /server/stats/tracks|albums|artists`,
capability `stats.detail` and `features.statsDetail`) and Organise library (`GET /library/organise/plan` always first,
`POST /library/organise/apply` only behind a typed `ORGANISE` confirmation, capability
`library.organise`). The gate is `/server/info` (`lib/capabilities.ts`): without the capability the
nav item is hidden and the route redirects to Tracks, so an older server degrades by absence, never
by a dead screen. The same gate hides the Metadata panel on Artist, Album and Track detail unless
both the `enrichment.musicbrainz` capability and `features.externalEnrichment: true` are present.
The background worker fills the cache automatically (ADR-0027), so the panel shows a compact
loading state with no fetch action when facts are missing and keeps `Refresh metadata` only once
facts exist; detail queries poll every 5 s while `enrichment` is null and the gate is on, for at
most a 60 s window per detail view, stopping when facts arrive. Artist detail shows the cached
photo (Deezer or Wikimedia, through the loopback media proxy, monogram fallback) and the Metadata
facts list renders the description, aliases, genres, members, popularity counters (`Fans`,
`Albums`) and safe links; album and track panels show genres/links. Artwork everywhere — album
cards, track thumbnails, the player dock and the ambient backgrounds — resolves the embedded
cover first, then the cached external album cover, then the monogram (ADR-0028, ADR-0029); list
payloads carry `hasExternalCover` for it because they omit `enrichment`. Server state is TanStack
Query throughout; nothing moves on the dry-run.

**Which files may be queued.** Every path into the queue (dialog, drop, IPC `upload:add`) goes
through `src/main/selection.ts`, which walks a folder with `lstat` (no symlinks, no dot-entries)
and keeps only the extensions derived from `limits.allowedCodecs`
(`src/shared/codecs.ts`, the one codec→extension table in the client). A refused file is never
queued, so it never becomes a failed row and `POST /uploads` is never called for it; the count
is sent once over `berry:upload:skipped`. Extensions stay a pre-filter — the server decides by
magic bytes ([ADR-0005](adr/0005-audio-storage-and-streaming.md)).

**Playback modes, resume and recommendations.** The renderer player store (`store/player.ts`)
owns shuffle (a permutation of queue slots, current first, remapped by every queue mutation),
repeat (off/all/one) and the one-shot pending seek; the player bar is the only place that touches
the `<audio>` element and reports `positionMs` on each telemetry segment. `GET /server/playback`
feeds a once-per-session cross-device resume toast (`components/ResumePrompt.tsx`, pure pick in
`lib/resume.ts`), gated on the `playback.resume` capability. `GET /recommendations/*` feeds the
capability-gated `/for-you` lists and the track panel's radio action; every row shows its
server `reason` (`lib/recommendations.ts`) in the table and the queue panel. Auto-update stays a
main-process policy ([ADR-0022](adr/0022-desktop-auto-update.md)); main additionally pushes its
phase (`berry:auto-update:changed`, read at mount over `berry:auto-update:get`) for the
Settings → Updates row — no signature behaviour changes, and builds remain unsigned until the
owner's deferred certificates exist.

### 8.2 Shared UI contract

The desktop renderer is the only client, so it is the only consumer of the design tokens
([ADR-0023](adr/0023-desktop-only-client.md)). `tokens.json` is normative and generates
`packages/design-tokens/dist/tokens.css`, which the renderer imports once in `main.tsx`; no
component or stylesheet writes a colour, gradient, glass blur, spacing, radius or duration by
hand, and `design/DESIGN.md` states the layout rules while `design/DESIGN_SYSTEM.md` states the
component specifications ([ADR-0009](adr/0009-design-token-pipeline.md)). The Afterglow visual
language ([ADR-0030](adr/0030-afterglow-visual-language.md), tokens v2.0.0) adds gradient, glass,
glow/shadow, display/UI/mono font and motion tokens; glass is restricted to floating layers over
a scrim with an opaque fallback, and the change adds no backend, OpenAPI, schema or playback-state
surface.

---

## 9. State, sync and consistency

**The server is authoritative. The desktop client is online-only, and there is no CRDT.**

Justification: one user, one library, one source of truth. Concurrent writes from two installations
are not a scenario worth engineering for, and an offline queue would only invent a second copy of
state to reconcile ([ADR-0007](adr/0007-client-state-and-offline.md),
[ADR-0023](adr/0023-desktop-only-client.md)). Therefore:

- Reads: the renderer caches in TanStack Query and revalidates with the server's ETags. The cache is
  keyed by server ids, so it never shows an entity the server does not have; when the server is
  unreachable the surface shows its failure state with a retry rather than a stale library.
- Writes (upload, tag edit, playlist edit, delete): **online-only**. If the server is unreachable
  the UI says so and offers retry; nothing is queued. `POST /playlists/mutations` (API §8.4) stays
  in the contract as the server half — one atomic, ordered batch per `Idempotency-Key`, so a
  duplicate delivery applies nothing twice — with no client behind it since the Android queue was
  removed. The upload queue is not an exception: it persists in the main process so a quit or a
  renderer reload resumes at the last acknowledged chunk, and every chunk still travels to the
  server.
- Playback telemetry is the one high-frequency write. Events are batched client-side (10 events
  or 30 s), retried with backoff, and de-duplicated server-side on
  `(deviceId, eventId)`. Losing a few events is acceptable; a blocked player is not.
- Clock: the server stamps `startedAt`; the client sends its monotonic offset so a resumed
  session can be reconciled.

Multi-device resume ("continue where you left off") is served by `GET /server/playback`: the latest
event per `(deviceId, trackId)` pair, filtered by either id, newest first — no synchronisation
protocol needed, because the append-only event log is already the shared state. Each desktop
installation is its own `deviceId`: the player asks for the track it is about to start, ignores its
own device and finished listens, and offers the other installation's position as a one-shot toast
("Continue from 3:03") that seeks when accepted; every telemetry record carries `positionMs` so the
next installation has a position to offer. The `stats.detail` endpoints
(`/server/stats/tracks|albums|artists|year-in-review`) aggregate the
same log at read time; the artist identity is the credited performer with the album-artist
fallback, matching `Track.artists`. Both are gated by the `stats.detail` + `features.statsDetail`
and `playback.resume` capabilities/features in `/server/info`.

---

## 10. Cross-cutting concerns

| Concern | Approach |
| --- | --- |
| **Config** | Env vars validated by Zod at boot; process exits with a readable diff on invalid config. `POSTGRES_PASSWORD` and `JWT_SECRET` are mandatory — no insecure defaults, ever. Soulseek acquisition is off by default (`SOULSEEK_ENABLED=false`); enabled, it requires `SOULSEEK_BASE_URL` and a non-placeholder `SOULSEEK_API_KEY` (ADR-0031). Song lyrics are on by default (`ENABLE_LYRICS=true`, independent of `ENABLE_ENRICHMENT`); `ENABLE_LYRICS=false` removes the `lyrics` capability, `features.lyrics`, both routes and the `lyrics.fetch` queue (ADR-0032). |
| **Persistence** | Postgres is the index; the filesystem is the payload. `data/library` is authoritative for audio, `data/derived` is disposable cache, `data/inbox` is transient (evaluated for GC at boot), and `data/soulseek` (companion config, completed/incomplete transfers and staging) is disposable acquisition state excluded from backups (ADR-0031). |
| **Migrations** | Hand-written SQL in `packages/db/migrations/NNNN_lower_snake_case.sql`, the only schema source; the API applies pending files at boot behind `pg_advisory_xact_lock`, and `pnpm schema:snapshot` keeps `packages/db/src/schema-snapshot.json` current. The worker refuses to start if the schema is behind its binary or ahead of it (`assertSchemaCurrent`). Three migrations share the `0006_` prefix (`0006_playback_position.sql`, `0006_search_tuning.sql`, `0006_track_features.sql`) because `schema_migrations` keys rows by filename: renumbering them would re-run an already-applied migration under a new name. |
| **Jobs** | pg-boss on the same Postgres. Queues: `import.upload`, `import.scan`, `tags.write`, `library.gc`, `library.organise`, `features.analyze`, `lyrics.fetch` when lyrics are enabled, `media.derivative` when the transcode cache is enabled, and `enrichment.fetch` when metadata enrichment is enabled. Retries: 3 with exponential backoff, failed jobs retained for inspection. `import.upload` claims a batch of `WORKER_CONCURRENCY` jobs and runs them concurrently, settled per job, so one bad file never retries its siblings; the other queues stay at one job in flight (§5.4). `tags.write` is a job, not a request path, so a tag edit never waits for disk I/O ([ADR-0015](adr/0015-tag-writeback.md)). `media.derivative` is a job for the same reason: a play never waits for ffmpeg ([ADR-0021](adr/0021-transcode-cache.md)). `enrichment.fetch` runs the automatic background MusicBrainz backfill ([ADR-0027](adr/0027-automatic-enrichment.md)). |
| **Observability** | pino JSON logs with `requestId`/`jobId`, `/health` (liveness) and `/health/ready` (DB + jobs + writable data dir). Optional Prometheus `/metrics` behind `METRICS_ENABLED` and a mandatory `METRICS_TOKEN`; the route is not registered while the flag is off. Crash reporting is opt-in and off by default. ([ADR-0011](adr/0011-observability-and-backups.md)) |
| **Backups** | Documented `pg_dump` + `restic` recipe; a `library` restore is valid even with an empty DB (rescan). [Deployment](ops/DEPLOYMENT.md) §6. |
| **Security** | Argon2id, rotating refresh tokens, per-route rate limits, upload size/type allow-list, path-traversal-proof file resolution, `no-new-privileges` container. [SECURITY](SECURITY.md). |
| **Performance targets** | Library browse p95 < 150 ms @ 2k tracks; stream TTFB < 300 ms on LAN; import throughput > 40 tracks/min on a Pi 5; desktop cold start < 2 s. Measured 2026-12-07 under 1 CPU / 1 GB per container: browse p95 27.9 ms and stream TTFB p95 3.2 ms on loopback ([`qa/LOAD_TEST.md`](qa/LOAD_TEST.md)); the Pi 5 import figure is still unmeasured; the desktop cold start is measured on one workstation, spawn→first harness IPC (see TESTING §7.4 for why that endpoint, not first paint) 475 ms median, first paint not measured. Method and the per-target table: `docs/qa/TESTING.md` §6. |
| **i18n** | English at MVP. The renderer keeps its user-facing copy in pure modules (`lib/upload-copy.ts`, `lib/upload-summary.ts`, `lib/errors.ts`) instead of inside components; there is no locale table yet, and moving that copy into one is the follow-up that makes a second locale a file plus a lookup rather than a refactor. |

---

## 11. Risks and how the architecture absorbs them

| Risk | Mitigation |
| --- | --- |
| Users' libraries are messy (no tags, wrong years, duplicated albums) | Filename parsing as a tagged fallback, `PATCH /tracks` editing in-client, "needs review" collection driven by `metadata_confidence` |
| Container file ownership / volume permission pain | Non-root UID documented, `PUID/PGID`-style env support, startup check that writes a probe file and fails with an actionable message |
| Large FLAC libraries on a Pi | Streaming is I/O bound and unbuffered; transcode cache is opt-in per codec; rescan skips already-indexed paths and hashes only first-index/rebuild files |
| API churn while the client lags behind | `/api/v1` frozen for MVP; server sends `capabilities` in `/server/info`; the client feature-gates on capabilities, not version strings |
| Solo-dev scope creep into "Spotify clone" | Non-goals are written down and reviewed at each milestone exit |

## 12. Open questions

1. **ReplayGain / normalisation** — per-track gain at import vs analysis-time (M4). Leaning
   import-time for MP3/FLAC tags, analysis for the rest.
2. **Library scan roots** — how much of the self-hoster's existing folder structure to preserve
   when importing by scan rather than upload. Current answer: never move existing files, index
   in place.
3. **Second client** — a read-only browser player would help "listen from the office", but it
   competes for maintenance with the desktop client and needs its own ADR covering web auth, the
   CORS allow-list and hosting ([ADR-0023](adr/0023-desktop-only-client.md)). Not before M4.

---

## 13. ADR index

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](adr/0001-monorepo-and-toolchain.md) | Monorepo layout and toolchain (one pnpm install and one lockfile; no task runner) | Accepted (amended by 0018 and 0023) |
| [0002](adr/0002-backend-runtime.md) | Backend runtime: TypeScript + Fastify over Go/Nest | Accepted |
| [0003](adr/0003-postgres-only-state.md) | Postgres as the only stateful service; pg-boss instead of Redis | Accepted (amended by 0031) |
| [0004](adr/0004-single-user-auth.md) | Single-user auth: Argon2id + access JWT + rotating refresh tokens | Accepted |
| [0005](adr/0005-audio-storage-and-streaming.md) | Storage layout and Range-based streaming; transcode as cache | Accepted (amended by 0021) |
| [0006](adr/0006-metadata-and-classification.md) | Metadata extraction and three-tier classification | Accepted (amended by 0024, 0026, 0027 and 0028) |
| [0007](adr/0007-client-state-and-offline.md) | Server-authoritative state; Electron IPC and offline rules | Accepted (amended by 0018 and 0023) |
| [0008](adr/0008-contract-first-api.md) | Contract-first API | Superseded by 0014 |
| [0009](adr/0009-design-token-pipeline.md) | One token source generating the renderer's CSS | Accepted (amended by 0018, 0023 and 0030) |
| [0010](adr/0010-testing-and-ci-gates.md) | Test pyramid and CI gates | Accepted (amended by 0018, 0020 and 0023) |
| [0011](adr/0011-observability-and-backups.md) | Structured logs + readiness probes + restic backups, no metrics stack at MVP | Accepted |
| [0012](adr/0012-recommendations-approach.md) | Recommendations: content features first, collaborative later | Accepted |
| [0013](adr/0013-license.md) | License: AGPL-3.0-only for the whole repository | Accepted |
| [0014](adr/0014-contract-source.md) | Contract source: OpenAPI document with generated types | Accepted |
| [0015](adr/0015-tag-writeback.md) | Tag write-back: hand-written per-format writer, atomic temp+rename, digest history | Accepted |
| [0016](adr/0016-dart-client-generation.md) | Dart client generation: `swagger_parser`, plain DTOs, standalone Dio | Superseded by 0018 |
| [0017](adr/0017-virtualised-upload-list.md) | Virtualised upload list in the desktop renderer | Accepted |
| [0018](adr/0018-react-native-client.md) | React Native client: Expo, expo-router and a headless design gate | Superseded by 0023 |
| [0019](adr/0019-track-deletion-semantics.md) | Track deletion from the clients: one batch route, files deleted on request | Accepted |
| [0020](adr/0020-e2e-without-visible-windows.md) | Desktop E2E without visible windows: hidden-window seam, CI keeps `xvfb-run` | Accepted |
| [0021](adr/0021-transcode-cache.md) | Transcode cache: `media.derivative` job, served derivative, opt-in `TRANSCODE_ENABLED` | Accepted |
| [0022](adr/0022-desktop-auto-update.md) | Desktop auto-update through electron-updater: launch + 6 h checks, `-rc.` prerelease gate, unsigned-build dialog before install | Accepted |
| [0023](adr/0023-desktop-only-client.md) | Desktop-only client: the Android client, its jobs and its release asset are removed | Accepted |
| [0024](adr/0024-metadata-enrichment.md) | External metadata enrichment with MusicBrainz: cached in `metadata_enrichments` | Accepted (amended by 0026, 0027, 0028 and 0029) |
| [0025](adr/0025-import-integrity-repair.md) | Import integrity checks with hardened ffmpeg validation and silent FLAC repair | Accepted (amended by 0031) |
| [0026](adr/0026-enrichment-default-on.md) | Metadata enrichment enabled by default with the project contact fallback | Accepted (amended by 0027) |
| [0027](adr/0027-automatic-enrichment.md) | Automatic background metadata enrichment | Accepted (amended by 0028 and 0029) |
| [0028](adr/0028-artist-metadata-and-photos.md) | Artist biographies, photos and open artist metadata | Accepted (amended by 0029) |
| [0029](adr/0029-fallback-enrichment-providers.md) | Fallback enrichment providers: Deezer and Wikipedia | Accepted |
| [0030](adr/0030-afterglow-visual-language.md) | Afterglow visual language: deep ink, ambient colour, token glass/gradient/glow and purposeful motion | Accepted |
| [0031](adr/0031-soulseek-acquisition.md) | Soulseek acquisition through an opt-in slskd companion (shared validation, advisory suspected-lossy confirmation) | Accepted |
| [0032](adr/0032-lyrics.md) | Lyrics from public keyless providers: LRCLIB → lyrics.ovh, cached on demand, synced view in Now Playing | Accepted |

Template and conventions: [`docs/adr/README.md`](adr/README.md).

# Observability

> Status: documentation-first. The event and metric names below are the M1 contract; if the code
> emits something else, one of the two is a bug.
>
> [ADR-0011](../adr/0011-observability-and-backups.md) records the decision (structured logs,
> readiness probes, restic backups, no metrics stack at MVP); [ARCHITECTURE §10](../ARCHITECTURE.md)
> and this document elaborate it. Backups: [`DEPLOYMENT.md`](DEPLOYMENT.md) §9.

## 1. Philosophy

One user, one server, on hardware they own. No on-call rotation, no SLO review, nobody to page.

1. **Logs are the primary interface.** Structured, greppable, correlation-id'd. If you cannot
   diagnose a failed import with `docker compose logs worker | grep <importId>`, the logs are wrong.
2. **Metrics are opt-in.** `METRICS_ENABLED=false` by default, and `curl /metrics` is useful without
   Prometheus. Shipping a metrics *stack* is out of scope for the MVP.
3. **No phone-home.** No analytics endpoint, no update ping, no crash ingestion server. The server
   makes no outbound request by default; the only outbound traffic is the ACME certificate request
   from Caddy, metadata enrichment (`musicbrainz.org`, the Deezer fallback `api.deezer.com` /
   `cdn-images.dzcdn.net`, `en.wikipedia.org`, `es.wikipedia.org`, `www.wikidata.org` and Wikimedia
   image hosts `upload.wikimedia.org` / `thumb.wikimedia.org`), which is enabled by default and
   runs automatically in the background worker (ADR-0024, ADR-0026, ADR-0027, ADR-0028, ADR-0029),
   and floor lyrics lookups (`lrclib.net`, `api.lyrics.ovh`; ADR-0032), fetched on demand while
   `ENABLE_LYRICS` is on ([SECURITY §6.6](../SECURITY.md)) unless the matching flag is `false`.
4. **Diagnosis must survive the container.** stdout only, no log files in the image, no state that
   disappears on `docker compose down`. Rotation is Docker's job (`logging: max-size`).

## 2. Log schema

pino, JSON to stdout, one object per line. `pino-pretty` is dev-only; production is never
pretty-printed ([ADR-0002](../adr/0002-backend-runtime.md)).

```json
{"level":30,"time":1764972000123,"service":"api","version":"1.0.0","env":"production","event":"http.request","requestId":"01JEA7Q0K3","method":"GET","route":"/api/v1/tracks/:id/stream","statusCode":206,"durationMs":3.4,"msg":"request completed"}
```

Base fields on every line: `service` (`api`|`worker`), `version` (image tag), `env`, `pid`.

| Field | Required on | Notes |
| --- | --- | --- |
| `event` | every line | Dotted, from the closed set in §3. The grep key; `msg` is human text and may change. |
| `level` | every line | pino numeric 10–60, so `jq 'select(.level >= 50)'` works. |
| `requestId` | anything caused by an HTTP request | UUIDv7; an inbound `X-Request-Id` matching `[A-Za-z0-9._-]{8,64}` is reused, otherwise generated. Echoed in the response. |
| `jobId` | anything caused by a job | pg-boss job id. |
| `importId` | import events | `import_jobs.id`, the value clients poll. |
| `durationMs` | completed operations | Float. |
| `errorCode` | failures | The same stable string returned to clients (`unsupported_codec`, `sha256_mismatch`, …). |
| `err` | `level >= 50` | pino serializer: `{type, message, stack}`. |

`requestId` and `jobId` are what make this work: the API generates the request id in an `onRequest`
hook and copies it into the job payload, so one grep follows a click from HTTP through pg-boss into
the worker. Redaction is configured once at the logger, never per call site:

```js
redact: {
  paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.token',
          '*.secret', '*.refreshToken', '*.accessToken'],
  censor: '[redacted]',
}
```

## 3. Events

| `event` | Level | By | Fields beyond the base |
| --- | --- | --- | --- |
| `http.request` | 30 (40 for 4xx, 50 for 5xx) | api | `method, route, statusCode, durationMs` |
| `auth.login.succeeded` | 30 | api | `deviceId, platform, ip` |
| `auth.login.failed` | 40 | api | `reason` (`invalid_credentials`\|`rate_limited`), `ip`, `userAgent` |
| `auth.token.reused` | 40 | api | `deviceId, familyId` — a rotated token was presented; the family is revoked |
| `import.started` | 30 | worker | `importId, jobId, codec, bytes` |
| `import.succeeded` | 30 | worker | `importId, jobId, trackId, codec, bytes, durationMs` |
| `import.failed` | 50 | worker | `importId, jobId, errorCode, attempt` |
| `job.retry` | 40 | worker | `queue, jobId, attempt, delayMs, errorCode` |
| `job.dead_letter` | 50 | worker | `queue, jobId, attempts, errorCode` |
| `stream.range_invalid` | 40 | api | `trackId, rangeHeader` (truncated to 64 chars), `fileSize` |
| `library.scan.done` | 30 | worker | `root, added, updated, removed, skipped, durationMs` |
| `library.gc.done` | 30 | worker | `reapedInboxDirs, reapedDerivedFiles, bytesFreed` |
| `library.organise.done` | 30 | worker | `tracks, planned, moved, unchanged, collisions, blocked, failed, durationMs` |
| `ready.failed` | 40 | api | `checks` — the same object the probe returns |
| `config.invalid` | 60 | api, worker | `keys` (names only) — the process exits after this line |

`event` is a closed enum in `packages/contracts`, so a typo is a compile error rather than a line
nobody can find. A new event needs a row here in the same PR. Automatic metadata enrichment
logs `msg: "enrichment.fetch"` per job with `jobId`, `entityType`, `entityId` and `outcome`
(`stored` | `skipped-cached` | `not_found` | `missing-entity`), `msg: "enrichment.fetch stored"`
or `not_found`/`unavailable` with the reason, `msg: "enrichment provider unavailable"` with
`entityType`, `stage` (`wikipedia_summary` | `wikipedia_image` | `deezer_artist` |
`deezer_artist_image` | `deezer_album` | `deezer_album_cover` | `deezer_track`) and `reason`
only, and `msg: "enrichment backfill sweep"` with the enqueued count (ADR-0027, ADR-0028,
ADR-0029). Lyrics log `msg: "lyrics.fetch"` per job with `jobId`, `trackId`, `retryCount` and
`outcome` (`stored` | `skipped-cached` | `not_found` | `missing-track`), `msg:
"lyrics provider unavailable"` with `stage` (`lrclib` | `lyricsovh`) and `reason` only — never
the query, title, artist or upstream body — and `msg: "lyrics lookup unavailable"` with
`trackId` and `reason` for a manual refresh (ADR-0032).

## 4. Levels and what is never logged

`trace` unused. `debug`: per-request and per-byte detail (`stream.served`, SQL timings, resolved
paths). `info`: state transitions worth reading in a post-mortem. `warn`: degraded but continuing
(`job.retry`, `auth.login.failed`, `stream.range_invalid`, `ready.failed`). `error`: operation
failed, process alive. `fatal`: cannot continue, exits (`config.invalid`).

`LOG_LEVEL=info` in production. `debug` multiplies volume 10–20× during an import and costs real
throughput on a Pi: enable, reproduce, disable (§7.1).

**Never logged, at any level:** passwords or hashes, access/refresh tokens, the `Authorization`
header, `JWT_SECRET`, `DATABASE_URL` (it embeds the password), request bodies for `/auth/*`,
multipart bytes, external image URLs, Wikipedia article titles or artist names in enrichment
warnings, and request paths for media routes. Absolute file paths are debug-only; `info` carries library-relative paths at most.
The client IP does appear at `info` in `http.request` and `auth.login.*`, because per-IP rate
limits and the failed-login lockout are diagnosed from it. Log files are rotated by the container
runtime's `json-file` driver at 10 MB × 3 (`deploy/docker-compose.yml`); this document states no
retention duration of its own. These logs get pasted into public issues, so keep credentials and
tokens out ([ADR-0004](../adr/0004-single-user-auth.md),
[ADR-0011](../adr/0011-observability-and-backups.md)).

## 5. Health, liveness, readiness

| Endpoint | Question | Checks | On failure |
| --- | --- | --- | --- |
| `GET /api/v1/health` | Process alive and serving? | Event loop responsive. **No database, no disk.** `200 {"status":"ok","version":"1.0.0"}` | Restart |
| `GET /api/v1/health/ready` | Can it do useful work now? (Bearer token required) | `SELECT 1`; import-job count reachable; `DATA_DIR` writable (probe file written and removed) | `503`, no traffic, no restart |

Readiness is authenticated (`Authorization: Bearer <access token>`, [API.md](../api/API.md) §10): it
exposes infrastructure state, so a container healthcheck uses `/health` and only an operator or a
script holding a token polls readiness. It returns per-check detail so the failure explains itself:

```json
{"status":"ready","version":"1.0.0","time":"2026-01-01T00:00:00.000Z","checks":{"database":{"status":"up","latencyMs":1},"storage":{"status":"up"},"jobs":{"status":"up","queued":0}}}
```

A degraded dependency answers `503` with the same `checks` under `error.details.readiness` and
`"status":"degraded"`; a down check carries a `detail` string instead of a latency or count.

- **Never** use readiness as a liveness probe. A 30-second database blip would restart the API and
  drop in-flight uploads for a problem that fixes itself.
- **Never** use `/health` as readiness. It answers `200` while every real request fails.
- `/health` is unauthenticated by design — container healthchecks run inside the network namespace
  and cannot log in. Do not expose it elsewhere, and do not add an auth bypass "for consistency".
- `/health/ready` requires the bearer token; it is not a container healthcheck.

Docker's compose healthcheck probes `/health` on a 30 s interval with `start_period: 90s`
([`DEPLOYMENT.md`](DEPLOYMENT.md) §3): migrations at boot mean the API is legitimately not ready for
up to a minute on a cold Pi.

Kubernetes is not a supported target ([`DEPLOYMENT.md`](DEPLOYMENT.md) §1). If you insist:

```yaml
# Readiness needs a bearer token: poll it from an operator script, not a container probe.
startupProbe:  { httpGet: { path: /api/v1/health, port: 8080 }, failureThreshold: 30, periodSeconds: 3 }
livenessProbe: { httpGet: { path: /api/v1/health, port: 8080 }, periodSeconds: 30, failureThreshold: 3 }
```

One API replica only: the volume is `ReadWriteOnce` and the migration lock assumes a single writer.
Scale the worker with `Recreate`, never a rolling update that runs two image versions against one
schema — the worker refuses to start when the schema is ahead, which is a crash loop, not a rollback.

## 6. Optional metrics

`METRICS_ENABLED=true` exposes `GET /metrics` in Prometheus text format on the same port, and
requires `METRICS_TOKEN` (≥ 32 bytes) — the server refuses to boot with the flag on and no token,
and the route answers `401` without `Authorization: Bearer <METRICS_TOKEN>` (§10 of
[`SECURITY.md`](../SECURITY.md)). While the flag is off the route is **not registered**: there is no
`/metrics` to 404 from a handler, only the app's catch-all. No agent, no exporter, no sidecar.

The endpoint is deliberately **not** in [`docs/api/openapi.yaml`](../api/openapi.yaml): that
document is the JSON contract the clients are generated from, and this is an operational surface
with a different media type. This table is its contract.

The v1 server emits every family below except the three marked *not emitted*; those need a source
the API does not have and are named here rather than published as a constant zero.

```bash
curl -fsS -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:8080/metrics
```

| Metric | Type | Labels |
| --- | --- | --- |
| `berrydisco_http_requests_total` | counter | `method, route, status` |
| `berrydisco_http_request_duration_seconds` | histogram | `method, route` |
| `berrydisco_http_response_bytes_total` | counter | `route` |
| `berrydisco_stream_bytes_total` | counter | `partial` |
| `berrydisco_stream_range_requests_total` | counter | `kind` (`full`, `range`, `invalid`) |
| `berrydisco_imports_total` | counter | `status`, `error_code` — derived from `import_jobs` at scrape time |
| `berrydisco_import_duration_seconds` | histogram | `codec` — **not emitted** (the codec is a `tracks` column, not an import column) |
| `berrydisco_queue_depth` / `berrydisco_jobs_in_flight` | gauge | `queue` — `import.upload` only; the other queues have no durable table to read |
| `berrydisco_jobs_dead_lettered_total` | counter | `queue` — **not emitted** (pg-boss internals are not a supported read surface) |
| `berrydisco_library_tracks` | gauge | — (read at scrape; a `count(*)` on the index) |
| `berrydisco_inbox_bytes` | gauge | — (walked at most once per 60 s) |
| `berrydisco_db_pool_connections` | gauge | `state` (`idle`, `active`, `waiting`) — this process's own `pg_stat_activity` rows |
| `berrydisco_ready` | gauge | — (1/0, same checks as readiness) |

Request-duration buckets: `0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5`.

`route` is always the **templated** route (`/api/v1/tracks/:id/stream`), never the raw path — the one
rule that keeps cardinality at a few dozen series. Never label by track id, file path, `sha256`,
genre or query string: 20k tracks would fork the series count into the millions and take Postgres
down with the scrape. Cost warning: a 15 s scrape is free on a Pi, but *storing* it is a Prometheus
instance, which wants more RAM than the whole app (target: 1 GB total). ADR-0011 rejects a metrics
stack at MVP; use `curl -s localhost:8080/metrics` on demand, or point an existing homelab Prometheus
at it and accept that it is not the product's problem.

## 7. Debugging recipes

### 7.1 Enable debug logs safely

```bash
cd deploy && sed -i 's/^LOG_LEVEL=.*/LOG_LEVEL=debug/' .env && docker compose up -d api worker
# reproduce, then:
sed -i 's/^LOG_LEVEL=.*/LOG_LEVEL=info/' .env && docker compose up -d api worker
docker compose logs --since 15m api worker > /tmp/berry-debug.log
```

Debug lines contain resolved filesystem paths and SQL timings; treat the file as private.

### 7.2 Follow one request through api → worker → postgres

```bash
curl -sS -D- -H 'X-Request-Id: drill-0001' -H 'Range: bytes=0-1023' \
  http://127.0.0.1:8080/api/v1/tracks/<id>/stream -o /dev/null
docker compose logs --since 10m api worker | grep drill-0001
```

For an upload, follow the import id, not the request id: `docker compose logs worker | grep "$(jq -r
.importId /tmp/up.json)"`. Postgres logs carry **no** `requestId` — there is no per-request
`application_name` or `SET LOCAL` correlation in the v1 design. Correlate on timestamp: take
`durationMs` from the `http.request` line and look for a matching `duration: N ms` statement in
`docker compose logs postgres`; `log_min_duration_statement=500` keeps that volume low.

### 7.3 A job appears stuck

```bash
docker compose ps worker; docker compose logs --tail=100 worker
curl -fsS -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8080/api/v1/health/ready | jq .checks
docker compose exec postgres psql -U berrydisco -d berrydisco \
  -c "select id, status, error_code, coalesce(started_at, created_at) as since from import_jobs where status in ('queued','running') and coalesce(started_at, created_at) < now() - interval '5 minutes' order by coalesce(started_at, created_at);" \
  -c "select status, count(*) from import_jobs group by 1;"
```

Then the queue's own bookkeeping — **table names are pg-boss internals and change between minor
versions**, so inspect, do not automate:
`docker compose exec postgres psql -U berrydisco -d berrydisco -c '\dt pgboss.*'` and
`-c "select name, state, count(*) from pgboss.job group by 1,2;"`.

Escalation order: worker down → restart it. Worker up, queue empty, no `import_jobs` row → the job was
never enqueued (check the `202` and the upload). Worker up, queue non-empty, no progress → look for a
lock:

```sql
select pid, state, wait_event, query_start, left(query,80) from pg_stat_activity order by query_start;
```

### 7.4 A library page is slow

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, title, duration_ms FROM tracks
WHERE search_doc @@ websearch_to_tsquery('simple', 'aphex')
ORDER BY added_at DESC LIMIT 50;
```

Read in order: `Seq Scan` with `rows=` far below the estimate → stale statistics, run `ANALYZE
tracks;`. High `Rows Removed by Filter` on a bitmap scan → the wrong index. `Buffers: shared read=`
in the thousands → cold cache, not a slow query. Under ~20 ms is fine; the target is p95 150 ms at
2k tracks ([ARCHITECTURE §10](../ARCHITECTURE.md); the scale is the reference library of
[PRODUCT_SPEC](../product/PRODUCT_SPEC.md) §10.1, and a `LOADTEST_INFLATE_TO=20000` run is a stress
case, not the target). `EXPLAIN ANALYZE` executes the statement — use
plain `EXPLAIN` on writes. `pg_stat_statements` is not enabled by default; add
`-c shared_preload_libraries=pg_stat_statements` to the postgres command if you want aggregated
timings, at a small memory and disk cost.

### 7.5 Import throughput

```bash
docker compose logs worker | jq -r 'select(.event=="import.succeeded") | .durationMs' \
  | awk '{s+=$1; n++} END {print n" imports, avg "s/n" ms"}'
```

If the average rises after a disk or OS change, separate the I/O parts (whole-file SHA-256, tag
parse, cover work) from the ffmpeg parts: every non-duplicate import now also runs a metadata limit
preflight and a full ffmpeg decode validation, and a damaged FLAC a repair encode plus
re-validation (ADR-0025). `import.succeeded` `durationMs` therefore includes decode CPU bounded by
`MEDIA_THREADS` and `maxTrackDurationSec`; up to `WORKER_CONCURRENCY` (max 4) imports can spawn
ffmpeg concurrently while the transcode cache stays one encode at a time. Check
`WORKER_CONCURRENCY` and `MEDIA_THREADS` before blaming disk ([`DEPLOYMENT.md`](DEPLOYMENT.md) §7).

## 8. Client-side observability

**Crash reports are opt-in and off by default in the desktop client.** There is no ingestion server: a
report is a file the user chooses to attach to a GitHub issue — a direct consequence of §1 item 3 and of
having no backend to receive one.

When enabled (Settings → Privacy → *Send anonymous crash reports*), a report contains the app
version, the Electron version, OS and architecture, the last 100 redacted log lines, the server
version from `GET /server/info`, the failing request's `requestId`, HTTP status and `errorCode`, and
a boolean "upload in progress". It contains **no** track titles, artist names, file paths, library
size, server URL, email or token. The toggle is the only switch — no env var silently re-enables it —
and it is per device. Turning it off deletes previously written reports on next launch.

**Log bundle export** is the feature that gets used, and it works regardless of that toggle. Desktop:
Help → *Export logs* writes `berrydisco-logs-<ISO-8601>.zip` to Downloads, containing `app.log` (last
500 lines, main and renderer interleaved by timestamp), `version.json` (app, Electron, OS, server
version) and `summary.txt` (library size, last error code, uptime). The bundle applies the server's
redaction rules: tokens `[redacted]`, the
server URL reduced to scheme + host, library paths replaced with `<library>/…`. The bundle is plain
text on purpose — the user must be able to read what they are about to publish.

## 9. Targets for one user

Review criteria, not alerts. The only automated notification in the project is the nightly `e2e` job
opening an issue ([`CI_CD.md`](CI_CD.md) §4).

| Signal | Target | Source |
| --- | --- | --- |
| Stream TTFB p95, LAN | < 300 ms | `berrydisco_http_request_duration_seconds{route="/api/v1/tracks/:id/stream"}` |
| Stream TTFB p95 over 20 Mbps uplink | < 800 ms | same, measured from the client |
| Library browse p95 @ 2k tracks | < 150 ms | `berrydisco_http_request_duration_seconds{route="/api/v1/tracks"}` |
| Import success rate | ≥ 99 %, excluding `unsupported_codec` | `berrydisco_imports_total` |
| Login p95 | < 400 ms | dominated by Argon2id cost, which is intentional |
| Readiness availability | ≥ 99.5 % monthly (~3.6 h) | `berrydisco_ready`, or `docker compose ps` |
| Restore from backup | proven quarterly | [`DEPLOYMENT.md`](DEPLOYMENT.md) §9 drill |

When one is violated: read the logs (§7), then file an issue with the exported bundle. Nothing
escalates automatically, and nothing should — a self-hosted single-user server that pages its owner at
03:00 has misunderstood its job.

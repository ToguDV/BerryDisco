# Deployment

> Status: **partly measured** (2026-12-07). §1–§10 are the specification; §12 records what the
> shipped path was actually run against and what it measured, and the rest is still a specification.
> `deploy/Dockerfile`, `deploy/docker-compose.yml`, `deploy/Caddyfile`, `deploy/backup.sh` and
> `.env.example` are the deliverables. Commands assume your working directory is `deploy/` (or add
> `-f deploy/docker-compose.yml`).
>
> Rationale lives in [`../ARCHITECTURE.md`](../ARCHITECTURE.md) and [`../adr/`](../adr/README.md);
> this is the operational recipe.

## 1. Supported hosts

| Host | Status | Notes |
| --- | --- | --- |
| Linux x86_64 (NAS, mini-PC, VPS) | Supported | Reference platform, `linux/amd64`. |
| Linux arm64 (Pi 5 4 GB+, arm NAS) | Supported | `linux/arm64`. Pi 4 works, below the comfort line. |
| NAS via Docker (DSM 7, QNAP, Unraid, TrueNAS SCALE) | Supported with caveats | Compose v2 required. Do not put `data/library` on a share managed by the NAS UI — §6. |
| Windows (containers) / macOS as *host* | Not supported | Clients only. No Windows container images, no Docker Desktop volume semantics, case-insensitive filesystems break the path policy. |
| Kubernetes / Swarm | Not supported | Single-host compose is the product. No chart, no operator, no HA. ([ADR-0003](../adr/0003-postgres-only-state.md)) |
| 512 MB devices | Not supported | Postgres alone wants ~200 MB. 1 GB minimum, 2 GB comfortable. |

Also: Docker Engine 24+ with Compose v2 (`docker compose`, not `docker-compose`), ~1 GB free beyond
the library for `derived/` and image layers, and a host clock kept in sync (access tokens are
time-validated with a ±60 s skew window).

## 2. Quick start

```bash
git clone https://github.com/ToguDV/BerryDisco.git && cd BerryDisco
cp .env.example deploy/.env        # env_file and ./data resolve relative to deploy/
cd deploy
sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -base64 48)|" .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=')|" .env
sed -i "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=')|" .env
sed -i "s|^ADMIN_EMAIL=.*|ADMIN_EMAIL=you@example.com|" .env          # the address you log in with
sed -i "s|^PUBLIC_BASE_URL=.*|PUBLIC_BASE_URL=http://127.0.0.1:8080|" .env   # must match what clients use
sudo mkdir -p data/library data/derived data/inbox
sudo chown -R 1000:1000 data           # PUID:PGID; the container cannot fix this itself
docker compose --env-file .env up -d --build   # or `pull` when using a published image
docker compose --env-file .env ps      # api reaches "healthy" in ~12 s on the reference host (§12)
curl -fsS http://127.0.0.1:8080/api/v1/health | jq   # liveness; readiness needs a Bearer token
```

`tr -d '/+='` keeps the password URL-safe: it is embedded verbatim in `DATABASE_URL`. The API
refuses to boot — `Error: ADMIN_PASSWORD still contains the example placeholder`, exit code 1 — if
`ADMIN_PASSWORD` is left at the template value, and the same for `JWT_SECRET` under 32 bytes or
still equal to the placeholder. Both `sed` lines above are mandatory, not a suggestion.

`/api/v1/health` answers `200` as soon as the process listens (liveness, no database). The
`ready` probe is the one that matters on install: it checks the database row store, the writable
`DATA_DIR` and the import queue, and it needs a Bearer token (`401` without one). A `503` carries
the failed checks inside the error envelope — the exact body, captured from a live stack:

```json
{"error":{"code":"service_unavailable","message":"One or more dependencies are not ready.","details":{"readiness":{"status":"degraded","checks":{"database":{"status":"up","latencyMs":0},"storage":{"status":"down","detail":"data directory is not writable"},"jobs":{"status":"up","queued":0}}},"requestId":"01a25298-4f6f-7f18-bc88-d99fe6de6c90"}}
```

`storage.status: "down"` means the `chown` did not cover `data/library` and `data/inbox`.

Set `ADMIN_EMAIL` / `ADMIN_PASSWORD` before the first start — the account is created on first boot
only, and editing them later has no effect ([`RUNBOOK.md`](RUNBOOK.md) §1). Log in with
`POST /api/v1/auth/login`, change the password from the client, then delete it from `.env`: it is a
bootstrap credential, not a setting. Never publish port 8080 directly; terminate TLS in front (§4).

Those two variables also prefill the **dev** client: `pnpm dev:desktop` exports them to the dev
renderer as `VITE_BERRYDISCO_DEV_EMAIL` / `VITE_BERRYDISCO_DEV_PASSWORD` so a cold start signs in
with no typing ([`CONTRIBUTING.md`](../../CONTRIBUTING.md)). That is a development convenience
only — this deployment never sets them for a client build, and a release client ignores them
(`import.meta.env.DEV` is false). The same script points the dev client at a throwaway Electron
profile (`BERRYDISCO_USER_DATA_DIR=/tmp/berrydisco-dev/userdata`): a packaged build and
`electron-vite dev` share the default `~/.config/@berrydisco/desktop`, so the override is what
keeps a development launch from restoring the installed client's session against this server.

## 3. `deploy/docker-compose.yml`

Two services from one image tag, one database, one bind mount. The comments are load-bearing: they
are what stops the next reader from deleting the line that keeps their disk from filling.

```yaml
name: berrydisco

x-logging: &logging
  driver: json-file
  options: { max-size: "10m", max-file: "3" }

x-hardening: &hardening
  security_opt: ["no-new-privileges:true"]
  cap_drop: [ALL]

services:
  postgres:
    image: postgres:16.9-alpine          # pin the minor; a major bump is a migration, §8.4
    restart: unless-stopped
    env_file: .env
    environment:
      POSTGRES_DB: ${POSTGRES_DB:-berrydisco}
      POSTGRES_USER: ${POSTGRES_USER:-berrydisco}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD in .env}
      PGDATA: /var/lib/postgresql/data/pgdata
    command: ["postgres", "-c", "shared_buffers=256MB", "-c", "max_connections=50",
              "-c", "work_mem=8MB", "-c", "maintenance_work_mem=64MB",
              "-c", "random_page_cost=1.1", "-c", "log_min_duration_statement=500"]
    volumes: [pgdata:/var/lib/postgresql/data]
    shm_size: 256mb
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U $$POSTGRES_USER -d $$POSTGRES_DB"]
      interval: 10s
      timeout: 5s
      retries: 6
      start_period: 30s
    logging: *logging
    security_opt: ["no-new-privileges:true"]   # no cap_drop: init needs CAP_CHOWN on pgdata
    networks: [dbnet]                          # no ports: the DB is never externally reachable

  api:
    image: ghcr.io/togudv/berrydisco:${BERRYDISCO_TAG:?pin BERRYDISCO_TAG, e.g. 0.1.0}
    restart: unless-stopped
    init: true                                 # tini reaps ffmpeg children
    user: "${PUID:-1000}:${PGID:-1000}"
    read_only: true                            # nothing outside /data needs writing
    tmpfs: ["/tmp:size=64m,mode=1777", "/run:size=8m,mode=0755"]
    env_file: .env
    environment:
      DATABASE_URL: postgres://${POSTGRES_USER:-berrydisco}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB:-berrydisco}
      DATA_DIR: /data                          # must equal the mount point
      NODE_ENV: production
    volumes: ["./data:/data"]
    ports: ["127.0.0.1:8080:8080"]             # loopback; Caddy/nginx/Traefik in front
    depends_on:
      postgres: { condition: service_healthy }
    healthcheck:                               # node 22 global fetch: no curl in the image
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 90s                        # migrations run at boot behind pg_advisory_lock
    stop_grace_period: 30s                     # default 10 s truncates open streams
    deploy:
      resources:
        limits: { memory: 512M, cpus: "1.0" }
    logging: *logging
    <<: *hardening
    networks: [app, dbnet]

  worker:
    image: ghcr.io/togudv/berrydisco:${BERRYDISCO_TAG:?pin BERRYDISCO_TAG, e.g. 0.1.0}
    restart: unless-stopped
    init: true
    user: "${PUID:-1000}:${PGID:-1000}"
    command: ["node", "dist/worker.js"]         # same image as api, different entrypoint
    read_only: true
    tmpfs: ["/tmp:size=1g,mode=1777", "/run:size=8m,mode=0755"]   # ffmpeg scratch (M4 analysis decodes here; the image ships ffmpeg since M4)
    env_file: .env
    environment:
      DATABASE_URL: postgres://${POSTGRES_USER:-berrydisco}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB:-berrydisco}
      DATA_DIR: /data
      NODE_ENV: production
    volumes: ["./data:/data"]
    depends_on:
      postgres: { condition: service_healthy }
      api: { condition: service_healthy }       # guarantees migrations are applied
    # No healthcheck: the worker has no HTTP port. Its signal is `docker compose ps` plus the
    # api readiness probe, which fails when the pg-boss queue is unreachable.
    # On SIGTERM the worker stops claiming jobs and gives the batch in flight 8 s before failing it
    # for a retry; Docker's default 10 s SIGKILL is above that. See §7 to wait longer instead.
    # stop_grace_period: 30s
    deploy:
      resources:
        limits: { memory: 1G, cpus: "2.0" }
    logging: *logging
    <<: *hardening
    networks: [app, dbnet]

  caddy:
    image: caddy:2.8-alpine
    profiles: [tls]                             # docker compose --profile tls up -d
    restart: unless-stopped
    env_file: .env
    environment:
      CADDY_DOMAIN: ${CADDY_DOMAIN:-music.example.com}
      CADDY_TLS: ${CADDY_TLS:-internal}
    ports: ["80:80", "443:443", "443:443/udp"]  # udp for HTTP/3
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data                        # certificates: losing this re-issues, no data loss
      - caddy_config:/config
    depends_on:
      api: { condition: service_healthy }
    cap_add: [NET_BIND_SERVICE]                 # cap_drop ALL above; 80/443 need this back
    logging: *logging
    <<: *hardening
    networks: [app]

volumes:
  pgdata:
  caddy_data:
  caddy_config:

networks:
  app: {}
  dbnet:
    internal: true                              # postgres has no route off the host
```

The checked-in `deploy/docker-compose.yml` adds a `build:` stanza so `docker compose up --build`
works from a checkout, and reads the image from `BERRYDISCO_IMAGE` (default `ghcr.io/togudv/berrydisco`)
plus `BERRYDISCO_TAG`. Remove the `build:` stanza when deploying a published image; the name and tag
still come from `.env`. The image is published by the `publish-image` job on a `v*` tag
([`CI_CD.md`](CI_CD.md) §7); a public repository's package inherits its visibility, so an
anonymous `pull` works. If a `pull` answers `unauthorized`, set the package to public on its
settings page.

`ACME_EMAIL` is not set by the checked-in file and nothing reads it: the Caddyfile takes its
issuer from `CADDY_TLS` (§4). A leftover `ACME_EMAIL` in an existing `.env` is harmless and
ignored; the field to set is `CADDY_TLS`.

The compromise `security_opt` on postgres is deliberate: the official entrypoint `chown`s `PGDATA`
as root on first init and needs `CAP_CHOWN`, so it gets `no-new-privileges` without `cap_drop`.
`deploy.resources.limits` is honoured by Compose v2; `reservations` are Swarm-only and unused here.

Variables not visible above, all from `.env` and validated at boot by Zod: `PUBLIC_BASE_URL` (must
match the proxy URL; it is not used to bind anything), `MAX_UPLOAD_MB` (default `2048`, must be ≤
the proxy body limit), `ALLOWED_CODECS` (default `flac,mp3,m4a,aac,ogg,opus,wav,aiff`), `LOG_LEVEL`
(`info`), `CORS_ORIGINS` (empty; the desktop client does not use CORS), `METRICS_ENABLED` (`false`),
`METRICS_TOKEN` (empty; required ≥ 32 bytes when metrics are enabled, otherwise the API refuses to
boot). `PUID`/`PGID` (`1000`) are Compose substitution variables for the container `user:` line — the
server never reads them and Zod does not know them. The transcode cache adds `TRANSCODE_ENABLED` (`false`, ADR-0021),
`TRANSCODE_CACHE_MAX_MB` (`4096`, enforced by LRU eviction), `MEDIA_THREADS` (`1`, caps
`-threads` for import validation, FLAC repair and the transcode cache) and `FFMPEG_PATH` (empty =
the `ffmpeg` in the image; parsed into `config.ffmpegPath`, default `ffmpeg` when empty — the
worker's binary for import integrity validation/repair, M4 analysis decoding and the transcode
cache; leave empty to use the image's binary), `MAX_TRACK_DURATION_SEC` (`14400`, the `-t`/parse
limit on import validation and repair), `ANALYSIS_WINDOW_SECONDS` (`20`, range 10–300:
the loudest window the M4 analyser summarises per track, ADR-0012 amendment 2026-12-10;
`300` is whole-decode; rows are marked `+window<N>s` in `analyzer_version` and are comparable
only within the same suffix — changing this value re-analyses the library on the next sweep,
because `done` rows whose suffix does not match the new value are re-enqueued and recomputed). Turning `TRANSCODE_ENABLED` on also
adds `wma,ape,dsf` to the advertised `limits.allowedCodecs`, so do not list them yourself.
External metadata enrichment ([ADR-0024](../adr/0024-metadata-enrichment.md),
[ADR-0026](../adr/0026-enrichment-default-on.md),
[ADR-0027](../adr/0027-automatic-enrichment.md),
[ADR-0028](../adr/0028-artist-metadata-and-photos.md),
[ADR-0029](../adr/0029-fallback-enrichment-providers.md)) adds
`ENABLE_ENRICHMENT` (`true` by default) and `ENRICHMENT_CONTACT` (empty by default; empty or
blank falls back to `https://github.com/ToguDV/BerryDisco`; an explicit contact must be
non-placeholder, single-line printable ASCII and ≤200 characters after trim — it is the contact
in the required `User-Agent: BerryDisco/<version> (<contact>)`). With
`ENABLE_ENRICHMENT=false` the server omits the `enrichment.musicbrainz` capability, reports
`features.externalEnrichment: false`, the three enrich routes answer 404 `not_found`
(`details.reason: enrichment_disabled`) before spending the shared 10/min per-account bucket, and
the worker neither creates, sweeps nor works `enrichment.fetch`. Enabled (the default), the API
answers manual refreshes and the worker automatically backfills missing metadata through the
`enrichment.fetch` queue at worker boot, after imports/scans, after `library.gc` and on a
15-minute retry timer; both processes make outbound HTTPS to `musicbrainz.org:443`, to
`api.deezer.com:443` and `cdn-images.dzcdn.net:443` for the fallback facts, artist photos, album
covers and popularity, to `en.wikipedia.org:443` / `es.wikipedia.org:443` and
`www.wikidata.org:443` for biographies, and to `upload.wikimedia.org:443` /
`thumb.wikimedia.org:443` for Wikimedia thumbnails (exact host allow-list, public-IP DNS guard,
at most 2 revalidated redirects, 5 s timeout, up to 4 attempts with exponential
backoff/`Retry-After` for transient 429/5xx, 10 MiB JSON / 2 MiB image caps, 1 request/second
per-process limiter, 10/min per account on the API routes; [SECURITY §6.6](../SECURITY.md)), so
the host needs egress to those eight hosts unless enrichment is disabled (the exact allow-list
also keeps `coverartarchive.org`, but no request uses it). Successful rows
skip forever; `not_found` attempts suppress the sweep for 30 days and `unavailable` attempts for
15 minutes (`metadata_enrichment_attempts`, migration `0011_metadata_enrichment_attempts.sql`;
fallback source/id columns relaxed by `0012_enrichment_fallback_sources.sql`). Artist photos and
album covers are cached under `derived/enrichment/artist/<sha256>.<ext>` and
`derived/enrichment/album/<sha256>.<ext>`, served by `GET /artists/{artistId}/image` and
`GET /albums/{albumId}/cover`, and unreferenced files are pruned by `library.gc`; no Cover Art
Archive image is downloaded (its redirects leave the exact allow-list).

Song lyrics ([ADR-0032](../adr/0032-lyrics.md)) add `ENABLE_LYRICS` (`true` by default) and need
no other setting. Enabled, the API serves `GET /tracks/{trackId}/lyrics` (a cache read; a miss
enqueues one `lyrics.fetch` job and answers 404 `details.reason: lyrics_pending`) and
`POST /tracks/{trackId}/lyrics/refresh` (manual refresh, 10/min per account), the worker works
`lyrics.fetch` at one job at a time, and both processes make outbound HTTPS to `lrclib.net:443`
(primary) and `api.lyrics.ovh:443` (fallback) through the same guard and a 1 req/s per-process
limiter. With `ENABLE_LYRICS=false` the `lyrics` capability is absent, `features.lyrics` is
false, the worker neither creates nor works the queue and both routes answer 404 `not_found`
with `details.reason: lyrics_disabled` before spending quota. The host needs egress to those two
hosts unless lyrics are disabled; the cache is `track_lyrics` (migration
`0014_track_lyrics.sql`), cascade-deleted with the track.

`POSTGRES_PASSWORD`, `JWT_SECRET` and a non-placeholder
`ADMIN_PASSWORD` are mandatory and have no working defaults, ever. `BERRYDISCO_TAG` is a Compose substitution variable
only — the application never reads it. `LIBRARY_SCAN_ROOTS` is parsed by `packages/config` and
consumed by no code path in v1: the manual rescan takes an explicit path (`pnpm cli rescan --path`),
so the empty default in `.env.example` changes nothing.

`TRUST_PROXY` is a **boolean** (`packages/config/src/index.ts`), not a CIDR: `true` makes Fastify
answer `request.ip` from the leftmost `X-Forwarded-For` entry, so it is correct only when exactly
one proxy sits in front and the API port is unreachable from anywhere else — which is what
`deploy/docker-compose.yml` gives you (loopback publish plus the bundled Caddy). `.env.example`
ships `true` for that reason. Set it to `false` if clients reach port 8080 directly; a direct
client can otherwise choose its own rate-limit bucket by sending the header.

### 3.1 Soulseek acquisition profile (opt-in, ADR-0031)

Soulseek acquisition is off by default and adds a companion `slskd` service only when both the
flag and the compose profile are enabled. It requires a Soulseek account and about 512 MB of RAM
for the companion; hosts without that headroom leave it off.

```bash
cd deploy
# .env: SOULSEEK_ENABLED=true, SOULSEEK_BASE_URL=http://slskd:5030,
#       SOULSEEK_API_KEY=$(openssl rand -hex 24), SLSKD_SLSK_USERNAME=..., SLSKD_SLSK_PASSWORD=...
mkdir -p data/soulseek/slskd data/soulseek/downloads data/soulseek/incomplete
sudo chown -R "${PUID:-1000}:${PGID:-1000}" data/soulseek
docker compose --profile soulseek up -d
# with TLS too: docker compose --profile tls --profile soulseek up -d
```

- The bundled `slskd` service runs headless on the internal compose network only: **no ports are
  published**, **no directories are shared** (download-only), it is non-root/read-only with
  `no-new-privileges` and `cap_drop: ALL`, and it never mounts `data/library`. Only
  `data/soulseek/downloads` is shared with the worker, which moves each completed file out into
  `data/soulseek/staged` before validation.
- `SOULSEEK_API_KEY` authenticates BerryDisco to slskd's REST API (`X-API-Key`) and is passed to
  the bundled container as `SLSKD_API_KEY`; keep it 16–255 characters and never reuse a
  placeholder. The server refuses to boot with `SOULSEEK_ENABLED=true` and a missing/placeholder
  key or base URL.
- Incoming peer connections use slskd's default listen port `50300/tcp` inside the container. It
  is not published by default; if peers in queue are slow you may publish it deliberately
  (`ports: ["50300:50300/tcp"]`) knowing it is an unauthenticated P2P port on the host.
- `data/soulseek` is disposable (slskd config/transfer SQLite, completed/incomplete files and
  staging) and is **not** part of the backup: only `data/library` is snapshotted (§9). Losing it
  loses in-flight downloads, not the library. `library.gc` and the Soulseek sweep clean staged
  files; unanswered confirmation records expire after 48 h.
- **External slskd:** set `SOULSEEK_BASE_URL` to the external URL and `SOULSEEK_API_KEY` to its API
  key, and make its completed-downloads directory visible to the worker at
  `SOULSEEK_DOWNLOADS_DIR` (default `${DATA_DIR}/soulseek/downloads`). The worker must have filesystem
  access to that directory; slskd does not need to see BerryDisco's library.
- Turning it off: set `SOULSEEK_ENABLED=false` and remove the `soulseek` profile (or stop it with
  `docker compose --profile soulseek down`); the routes go back to 404, the client hides the
  section and no queue or sweep runs. In-flight `soulseek_downloads` rows stay in Postgres.

## 4. TLS with Caddy (`--profile tls`)

Two variables drive it, both in `.env`:

| Variable | Value | Effect |
| --- | --- | --- |
| `CADDY_DOMAIN` | `music.example.com` | The host name Caddy serves and requests a certificate for. |
| `CADDY_TLS` | `internal` (default) or `you@example.com` | `internal` issues from Caddy's own CA — no public DNS, no ACME, clients must trust the root. An e-mail address asks a public CA over ACME for `CADDY_DOMAIN` and registers that address for expiry notices. |

The value reaches the site block as the argument of the `tls` directive, i.e. Caddy's
`tls [internal|<email>]` form. It must not be empty — `tls` with no argument is a Caddyfile parse
error, which is why the line carries the `:internal` default instead of reading a bare placeholder.
The previous revision had a global `email {$ACME_EMAIL}` line: with `ACME_EMAIL=` (the template
default) Caddy exited with `wrong argument count or unexpected line ending after 'email'` and
restarted forever. That line is gone; do not add one back without a value.

`deploy/Caddyfile` (verbatim, minus this paragraph):

```caddyfile
{
	admin 127.0.0.1:2019
}

{$CADDY_DOMAIN} {
	tls {$CADDY_TLS:internal}

	# Never compress audio: doubles CPU for no gain and breaks seeking in some players.
	@compressible not {
		header Content-Type audio/*
	}
	encode @compressible zstd gzip

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		-Server
	}

	# 2 GB audio + multipart overhead. Keep >= MAX_UPLOAD_MB.
	@uploads path /api/v1/uploads/* /api/v1/imports
	request_body @uploads {
		max_size 2200MB
	}

	# Streaming: no buffering, Range passes through untouched.
	@stream path /api/v1/tracks/*/stream /api/v1/tracks/*/download
	reverse_proxy @stream api:8080 {
		flush_interval -1
	}

	reverse_proxy api:8080 {
		flush_interval -1
	}

	log {
		format json
	}
}
```

Caddy gets public certificates over ACME and needs ports 80 and 443 reachable for HTTP-01. For a
LAN-only install keep `CADDY_TLS=internal` and a name that resolves on the LAN: clients must trust
the local root, which lives in the `caddy_data` volume under
`/data/caddy/pki/authorities/local/root.crt`:

```bash
docker compose exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > berrydisco-root.crt
# then import that file as a trusted root on the machine that runs the desktop client, or pin it:
curl --cacert berrydisco-root.crt https://music.lan/api/v1/health
```

What was measured on this host with `CADDY_DOMAIN=berrydisco.lan`, `CADDY_TLS=internal` and the
profile up: TLS 1.3 terminated at Caddy, `ssl_verify_result=0` against that exported root, HTTP/2,
`308` from the plain-HTTP listener to HTTPS, `strict-transport-security` on every response, no
`Server` header on the site block, and `curl` to the host's LAN address on the API port refused
(§12). Editing this file on a running stack needs `up -d --force-recreate caddy`, not `restart` —
the bind mount pins the old inode ([`RUNBOOK.md`](RUNBOOK.md) §9).

## 5. Other reverse proxies

Invariant across proxies: **`Range` and `206` pass through untouched, bodies are not buffered, audio
is not compressed, and HSTS is set here.** The API ships `x-content-type-options`, `x-frame-options`,
`referrer-policy`, `permissions-policy` and `cross-origin-resource-policy` on every response
(`apps/api/src/app.ts`), but it never sends `Strict-Transport-Security`: nothing in the API knows
whether the connection arrived over TLS. If the proxy below does not add it, the deployment has no
HSTS, whatever the API does.

nginx:

```nginx
location / {
    proxy_pass http://api:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Range $http_range;   # pass byte ranges through
    proxy_set_header If-Range $http_if_range;
    proxy_buffering off;                  # 206 must not be batched
    proxy_request_buffering off;          # uploads stream straight to the API
    proxy_read_timeout 3600s;             # long FLACs, paused streams
    client_max_body_size 2200m;           # >= MAX_UPLOAD_MB
    gzip off;                             # never on audio
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    proxy_hide_header Server;
}
```

Traefik: do not attach `compress` to this router (it compresses audio and rewrites
`Content-Length`), raise the body limit with
`traefik.http.middlewares.berry-body.buffering.maxRequestBodyBytes: "2306867200"`, and add
`traefik.http.middlewares.berry-hsts.headers.stsSeconds: "31536000"`.

Set `TRUST_PROXY=true` for a single hop so rate limiting and `http.request` logs see the real client
(§3).
The failure modes: a buffering proxy makes TTFB equal to download time; one that drops or rewrites
`Range` produces `416` or playback restarting at zero on every seek; gzip on `audio/flac` produces
decode errors in the desktop player.

## 6. Volume ownership and permissions

`./data` is a bind mount, so the container cannot fix its own permissions. From `deploy/`:

```bash
sudo chown -R "${PUID:-1000}:${PGID:-1000}" data
sudo chmod -R u=rwX,g=rX,o= data                # the API is the only reader
sudo find data -type d -exec chmod g+s {} +     # new files inherit the group
```

How `PUID`/`PGID` is applied at runtime — entrypoint re-exec via `setpriv`, or an image built for a
fixed UID — is **not decided; see [ARCHITECTURE §11](../ARCHITECTURE.md)**. The contract the operator
sees is identical either way: the process runs as that UID and that GID owns the tree.

`data/library` and `data/inbox` **must be on the same filesystem**: import ends with `rename()` from
`inbox/` into `library/`. Across filesystems that becomes copy+unlink — slower, non-atomic, and an
interrupted import leaves a partial file under the canonical name.

SMB/NFS: `fsync` is weaker than on a local disk, so a power loss can lose a file that was reported
written. Case-insensitive mounts (SMB, exFAT) collapse `Album/` and `album/` and defeat the collision
policy ([ADR-0005](../adr/0005-audio-storage-and-streaming.md)). If the library lives on a NAS
share, mount it on the Docker *host* (`vers=3.0`, NFSv4.1) and bind-mount the local path.

The startup probe exists because every failure above looks identical from a client ("import
broken"). The API writes and deletes `DATA_DIR/.probe-<pid>` at boot; on failure it exits naming the
path, its UID and the expected `chown`, instead of accepting requests that will fail later
([ARCHITECTURE §11](../ARCHITECTURE.md)).

## 7. Sizing

Guidance from the reference hardware. The only figure here that is a target rather than an estimate
is ">40 tracks/min on a Pi 5" ([ARCHITECTURE §10](../ARCHITECTURE.md)).

| Library | Tracks | Host | RAM | CPU | `data/` |
| --- | --- | --- | --- | --- | --- |
| ≤ 20 GB FLAC | ~800 | Pi 5 4 GB | 1 GB total | 2 cores | 1.15× library |
| 100 GB mixed | ~4k | x86 NAS, 4 GB | 2 GB | 2–4 cores | 1.2× |
| 500 GB mixed | ~20k | VPS 4 GB, SSD | 2–3 GB | 2 vCPU | 1.25× |
| 1 TB+ | 40k+ | NAS + SSD for `pgdata` | 4 GB | 4 cores | 1.3× |

Overhead is `derived/` plus upload staging; `pgdata` stays under ~1 GB at 40k tracks. Put `pgdata` on
the fastest device; `library` can be slow and large. Every non-duplicate import now runs a
pre-decode metadata limit check (`maxTrackDurationSec`, sample rate, channels) and a full `ffmpeg`
decode validation; a damaged FLAC gets a lossless repair encode and a re-validation before indexing
(ADR-0025). Imports are therefore no longer purely I/O-bound: up to `WORKER_CONCURRENCY` (≤4)
imports can spawn ffmpeg concurrently, each capped by `MEDIA_THREADS` threads and
`maxTrackDurationSec` (`-t`). The pre-ADR-0025 throughput estimates — ~40/min on a Pi 5, 150–300/min
on an x86 NAS for small MP3s, 4–10 s for a 700 MB FLAC — predate decode validation and need
re-measuring on the reference host. Transcoded formats (M4) cost about one core per concurrent job,
once per track — a cache write, not a per-play cost ([ADR-0005](../adr/0005-audio-storage-and-streaming.md)).
Enabling Soulseek acquisition adds the opt-in `slskd` companion (ADR-0031), budgeted at 512 MB
and one CPU on top of the figures above; it is off by default. The image bundles `ffmpeg` (~90
MB); `media.derivative` stays single-flight (`batchSize: 1`,
[ADR-0021](../adr/0021-transcode-cache.md)) so at most one derivative encode runs beside the
imports and decode validations, each process bounded by `MEDIA_THREADS`. Size
`TRANSCODE_CACHE_MAX_MB` against the free space of the data volume, not against the library.

`WORKER_CONCURRENCY` is the number of imports one worker process runs at the same time (pg-boss
batch size, settled per job), clamped to 4 in code. One in-flight import can hold a 16 MiB embedded
cover decoded by sharp (~60 MB) plus a few MB of parsed tags, so 4 jobs is ~300 MB of headroom against
the 1 GB worker limit, and behaviour scales in that window. Each in-flight import may also spawn an
ffmpeg decode-validation or repair process; keep `MEDIA_THREADS=1` on a Pi 5 so the concurrent
processes do not oversubscribe its cores (ADR-0025):

| Host RAM | vCPU | `WORKER_CONCURRENCY` | Why |
| --- | --- | --- | --- |
| 1 GB (Pi 5 4 GB: worker shares) | 2 | 1 | one import plus Postgres is the whole memory budget |
| 2 GB | 2 | 2 | ~140 MB of import heap, room for a 512 MB Postgres |
| 4 GB | 4 | 4 | the clamp ceiling; more does not fit |

On `SIGTERM` the worker stops fetching, waits 8 s for the batch in flight, then fails anything still
running so it is retried on the next start (the inbox chunks are still there; re-assembly rewrites
the file from scratch). Docker's default `stop_grace_period` is 10 s, above that grace. If you import
700 MB FLACs (decode validation and a possible repair encode add wall time) and would rather wait
than retry, set `stop_grace_period: 30s` on the `worker` service and start it from the result above
— do not raise them independently.

## 8. Upgrades

### 8.1 The short version

```bash
cd deploy
docker compose exec -T postgres pg_dump -U berrydisco -Fc berrydisco > /backup/pre-upgrade-$(date +%F).dump
sed -i 's/^BERRYDISCO_TAG=.*/BERRYDISCO_TAG=1.1.0/' .env
docker compose pull
docker compose up -d api           # migrations run here, behind pg_advisory_lock
docker compose up -d worker caddy
curl -fsS http://127.0.0.1:8080/api/v1/health | jq   # liveness; readiness needs a Bearer token
```

Pin `BERRYDISCO_TAG` to an exact version. `latest` is published, but consuming it means an
unattended `pull` can migrate your database.

### 8.2 Migration lock

The API applies committed migrations at boot inside `pg_advisory_lock`, so two
containers or a restart race cannot run one twice. The worker refuses to start when the schema is
ahead of its binary — that is what stops an old worker writing rows against a table it does not
understand. So: upgrade the API first and wait for `healthy` (the compose file encodes this in
`depends_on`); a worker that exits immediately after an upgrade is usually still on the old image;
migrations are forward-only, so a rollback across a schema change needs the dump.

### 8.3 Rollback

```bash
docker compose down                                # not -v: keeps pgdata and ./data
sed -i 's/^BERRYDISCO_TAG=.*/BERRYDISCO_TAG=1.0.0/' .env
docker compose pull && docker compose up -d
# only if the failed release migrated the schema:
docker compose exec -T postgres psql -U berrydisco -d postgres -c "DROP DATABASE berrydisco WITH (FORCE)" -c "CREATE DATABASE berrydisco"
docker compose exec -T postgres pg_restore -U berrydisco -d berrydisco --no-owner < /backup/pre-upgrade-2026-12-05.dump
```

Restoring the dump loses play events recorded since it. That is the trade, and the reason the
pre-upgrade dump is not optional.

### 8.4 Postgres major version (16 → 17)

Docker does not upgrade `PGDATA` in place. Small databases take the boring path:

```bash
docker compose exec -T postgres pg_dumpall -U berrydisco > /backup/all-16.sql
# edit the image to postgres:17.x-alpine, stop the stack, remove the volume, start, then:
docker compose exec -T postgres psql -U berrydisco -d postgres < /backup/all-16.sql
```

Larger ones run `pg_upgrade` in a sidecar with both data directories mounted. Never point a 17 binary
at a 16 directory; if you did, Postgres refuses to start and the data is intact — restart the old
image and do it properly.

## 9. Backup and restore

Two different problems: the database (rebuildable by rescan, except play history) and
`data/library` (irreplaceable).

`deploy/backup.sh` does both, restic runs **in a container**, and no restic install is needed on the
host:

```bash
cd deploy
export RESTIC_REPOSITORY=/mnt/backup/berrydisco        # or a path, s3:…, b2:…, sftp:…
export RESTIC_PASSWORD_FILE=/etc/berrydisco/restic.pw  # mode 600; or RESTIC_PASSWORD
export DATA_DIR=/srv/berrydisco/deploy/data            # host path that contains library/
./backup.sh
```

The first run initialises the repository (`restic init`), then writes two snapshots per run: one
tagged `db` (the `pg_dump` streamed through stdin, so a 500 MB database needs no 500 MB of free
space) and one tagged `library`. It ends with `restic check` and prints `restic snapshots`.

`backup.sh` mounts `data/library` at its own absolute host path inside the `restic/restic` container,
so snapshot paths are the same strings `tracks.file_path` and [`RUNBOOK.md`](RUNBOOK.md) §7 use —
`/srv/berrydisco/deploy/data/library/AlbumArtist/Album/01 Title.flac`. That is why a restore must
target a **mounted** directory: inside the container, a path that is not bind-mounted does not
exist. `derived/` and `inbox/` are excluded: disposable and transient (GC'd after 48 h), so backing
them up multiplies restore time for no recovery value. Without `RESTIC_REPOSITORY` the same script
writes `backups/<UTC stamp>/{db.dump,library.tar.gz,SHA256SUMS}` instead, which is the fallback for
a host with no repository.

Nightly timer — `/etc/systemd/system/berrydisco-backup.service`:

```ini
[Unit]
Description=BerryDisco backup
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
WorkingDirectory=/srv/berrydisco/deploy
Environment=RESTIC_REPOSITORY=/mnt/backup/berrydisco
Environment=RESTIC_PASSWORD_FILE=/etc/berrydisco/restic.pw
Environment=DATA_DIR=/srv/berrydisco/deploy/data
ExecStart=/usr/bin/env ./backup.sh
# Retention needs the same container and the same mounts, so it is one more call:
ExecStart=/bin/sh -c 'docker run --rm -e RESTIC_REPOSITORY -e RESTIC_PASSWORD_FILE \
  -v /mnt/backup/berrydisco:/mnt/backup/berrydisco -v /etc/berrydisco/restic.pw:/etc/berrydisco/restic.pw:ro \
  restic/restic:0.17.3 forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune'
```

`berrydisco-backup.timer` is `OnCalendar=*-*-* 03:30:00`, `Persistent=true`, `WantedBy=timers.target`.
Enable with `systemctl enable --now berrydisco-backup.timer`, confirm with `systemctl list-timers`
and `restic snapshots`.

**Restore drill, quarterly, into a scratch directory.** `R` below is the same `docker run` shape the
script uses; keep it in your shell history, not in a file:

```bash
R() { docker run --rm -i --user "$(id -u):$(id -g)" -e RESTIC_CACHE_DIR=/tmp/restic-cache --tmpfs /tmp \
  -v /srv/berrydisco/deploy/data:/srv/berrydisco/deploy/data:ro \
  -v /mnt/backup/berrydisco:/mnt/backup/berrydisco \
  -v /etc/berrydisco/restic.pw:/etc/berrydisco/restic.pw:ro \
  -v /tmp/drill:/tmp/drill \
  -e RESTIC_REPOSITORY -e RESTIC_PASSWORD_FILE restic/restic:0.17.3 "$@"; }
R snapshots --latest 3
R restore latest --tag library --target /tmp/drill     # files land under /tmp/drill/srv/berrydisco/...
R restore latest --tag db --target /tmp/drill          # /tmp/drill/berrydisco.dump
cd /srv/berrydisco/deploy
docker compose exec -T postgres createdb -U berrydisco berrydisco_drill
docker compose exec -T postgres pg_restore -U berrydisco -d berrydisco_drill --no-owner \
  < /tmp/drill/berrydisco.dump
docker compose exec -T postgres psql -U berrydisco -d berrydisco_drill \
  -c "select count(*) from tracks" -c "select count(*) from playlists"
```

Compare the row counts with the live database, and `sha256sum` one restored audio file against the
original. A restore is not tested until `pg_restore` succeeded, the counts match, *and* one restored
track played from a client pointed at the drilled stack. The numbers from the drill on this host are
in §12.

**RPO/RTO, stated plainly:** with that schedule, RPO is **≤ 24 h** for play history, metadata edits
and the audio files themselves. RTO is **~15 min** on the same host (restore dump, restore library,
`up -d`) and **2–4 h** on a new host, dominated by downloading the library. A library restore with
an empty database is a valid recovery: rescan and you have a working server minus play history
([ADR-0005](../adr/0005-audio-storage-and-streaming.md)).

## 10. Uninstall, or migrate to a new host

Nothing in a running server is authoritative except `data/library` and the database.

```bash
cd deploy
docker compose exec -T postgres pg_dump -U berrydisco -Fc berrydisco > /mnt/usb/berrydisco.dump
docker compose down                                    # keeps volumes and ./data
rsync -a --info=progress2 data/library/ /mnt/usb/library/
```

On the new host: create the tree, `chown -R PUID:PGID`, restore `.env` (a fresh `JWT_SECRET` is fine
— clients re-login), `docker compose up -d postgres`, then load the dump **before** the API migrates
the empty database:

```bash
docker compose exec -T postgres pg_restore -U berrydisco -d berrydisco --no-owner --clean < /mnt/usb/berrydisco.dump
docker compose up -d
```

If the dump is unusable, `rsync` the library only and rescan: the index rebuilds, play history does
not. Complete removal is `docker compose down -v` (deletes `pgdata` and the Caddy volumes);
`data/library` survives as a bind mount — delete it yourself, with intent.

## 11. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| API exits at boot: `EACCES` on `/data/.probe-*` | `PUID:PGID` does not own `./data` | `sudo chown -R 1000:1000 data`; check `id` inside the container |
| Import fails `ENOSPC` while `df` shows free space | `inbox/` full of abandoned uploads | `du -sh data/inbox/*`, remove stale dirs, wait for `library.gc` |
| Clients loop on 401 after an upgrade | `JWT_SECRET` changed; refresh tokens still valid | [`RUNBOOK.md`](RUNBOOK.md) §2 |
| Uploads accepted, imports stay `queued` | worker down or crash-looping | `docker compose ps worker`; [`RUNBOOK.md`](RUNBOOK.md) §4 |
| `413` on a large upload | proxy body limit below `MAX_UPLOAD_MB` | raise `request_body max_size` / `client_max_body_size` / Traefik body middleware |
| `416` on seek, or seeks restart at 0 | proxy rewrote `Range`/`If-Range`, or a header filter stripped `Accept-Ranges` | §5 |
| Decode errors in the desktop player for FLAC | proxy gzip on `audio/*` | disable compression for audio |
| One core pinned at 100 % | an import's ffmpeg decode validation/FLAC repair (up to `WORKER_CONCURRENCY`, each `MEDIA_THREADS` threads), or (M4) transcode cache miss | expected while validation/repair or a derivative encode runs; lower `WORKER_CONCURRENCY`/keep `MEDIA_THREADS=1` per §7; a transcode cache miss is expected on first play (limit worker CPU or pre-warm) |
| `database files are incompatible with server` | Postgres major changed under `pgdata` | restart old image, then §8.4 |
| `relation "tracks" does not exist` in worker logs | worker started before the API migrated | §8, upgrade order |
| Library shows fewer tracks than files on disk | files added outside the app | trigger `import.scan` — note the entry point for a manual rescan is not part of the v1 HTTP contract ([ARCHITECTURE §7](../ARCHITECTURE.md)) |
| "Recently played" empty after a restore | restored database predates the events | expected: RPO is 24 h |
| Readiness flaps while the API is healthy | probe hits `/health` in a custom setup | use `/health/ready` for readiness and `/health` only for liveness ([`OBSERVABILITY.md`](OBSERVABILITY.md) §5) |
| Caddy restarts every few seconds, log says `wrong argument count or unexpected line ending after 'email'` | the global `email` line has no value (`ACME_EMAIL` empty) | the shipped `Caddyfile` has no `email` line; put the address in `CADDY_TLS` instead (§4). If you added one, give it a literal value |
| Caddy keeps serving the old config after you edited `deploy/Caddyfile` | the bind mount pins the inode an editor replaced | `docker compose up -d --force-recreate caddy` ([`RUNBOOK.md`](RUNBOOK.md) §9) |
| API exits with `ADMIN_PASSWORD still contains the example placeholder` | `.env` still has the template value | §2: generate it before the first start |
| API restart-loops, log says `Fatal: password authentication failed for user "berrydisco"` | `pgdata` was initialised with a different `POSTGRES_PASSWORD`. Postgres reads that variable only on first init; editing `.env` afterwards does not change the role's password | Fresh install (no data worth keeping): `docker compose down -v`, then `up -d` again. Existing database: `docker compose exec postgres psql -U berrydisco -d postgres -c "ALTER USER berrydisco WITH PASSWORD '…'"` with the value from `.env` |
| `caddy` fails to start: `failed to bind host port 0.0.0.0:80/tcp: address already in use` | something else on the host owns port 80 or 443 | stop it, or publish Caddy on other ports and front it from whatever already owns 80/443 (§5) |
| Worker up, imports never start, API log shows no `migrations applied` | API is crash-looping on a config error, so `worker` waits on `service_healthy` forever | `docker compose logs api \| head -20`, fix `.env` |
| Published Postgres port refuses connections (`docker port` empty, `127.0.0.1:<port>` refused) while `docker ps` shows the container up | `dbnet` is `internal: true`: a published port on a container attached only to an internal network is never programmed by Docker (the binding stays in `HostConfig`, nothing listens) | Attach Postgres to a non-internal network for the session that needs the port — copy `deploy/loadtest/docker-compose.load.yml` as the override (it adds `app` to the `postgres` service's networks; the worked example is [`LOAD_TEST.md`](../qa/LOAD_TEST.md) §7.3) — or use `docker compose exec postgres psql`. The shipped `internal: true` wiring is deliberate: the DB gets no route off the host |

## 12. What has been verified, and with which numbers

Everything below was run against the files in this tree (HEAD `ac61422` + the changes that landed
with this section) on one host, with the project name `berrydisco-verify`, the API published on
`127.0.0.1:18180` and Caddy on `127.0.0.1:18183`. Host: Linux x86_64, 12 vCPU, 15.5 GiB RAM,
Docker Engine 29.9.1, Docker Compose v5.6.0, `data/` on the same disk as everything else. The image
was built locally, so no registry pull is included in any number below.

Numbers are one run unless the row says otherwise. "Median" means the middle of three runs.

**Re-run on 2026-12-07** against the current tree, following §2 exactly on a fresh install
(`down -v`, an empty `deploy/data`, `up -d --build`): image built and tagged
`ghcr.io/togudv/berrydisco:0.1.0`, `api` and `postgres` healthy, `GET /health` 200, login 200,
`/health/ready` 200 with `database`/`storage`/`jobs` all `up`, a 41 552 B FLAC imported through one
chunk (`204`, `succeeded` in ~1.9 s), `Range: bytes=0-1023` answering `206` with the first 1024
bytes sha256-identical to the source, and Caddy (`--profile tls`, `CADDY_TLS=internal`) serving
HTTP/2 with `ssl_verify_result=0` against the exported local root and a `308` on plain HTTP. Two
environment differences from the run below: the API was published on `127.0.0.1:8080` (not 18180)
and Caddy on `18443`/`18080` (not 18183), because port 80 was already taken on this host — which is
why §11 now lists that failure. The numbers in §12.1–§12.8 are the original run and were not
re-measured.

### 12.1 Image and build context

| Measurement | Value | How |
| --- | --- | --- |
| Build context sent to the daemon | 247.96 kB | `docker build --progress=plain`, `transferring context`; `.dockerignore` excludes `data/`, `node_modules/`, `docs/` |
| Checkout without `.dockerignore` | 26 GB (24 GB of it `data/`) | `du -sh` of the tree |
| Cold build (no layer cache) | 1 m 14.6 s | `pnpm install --frozen-lockfile` 11.1 s, prod install + prune 14.9 s, `scripts/build.mjs` 1.8 s, image export 15.5 s |
| Rebuild after a source change, warm layers | 83–96 s | three runs; `pnpm` re-downloads into the build stage because the store is not a cache mount |
| Image size | 850 MB on disk (164 MB compressed content) | `docker image inspect --format '{{.Size}}'` → 850 104 960 bytes |
| Image entrypoints | `dist/server.js`, `dist/worker.js`, `dist/cli.js` | build log: `Built dist/server.js, dist/worker.js and dist/cli.js` |

### 12.2 Cold start (the measurement behind M2 exit criterion 3)

Three runs, each after `down -v` and a wiped `data/`, following §2 only and starting **without** the
`tls` profile. Origin is the moment `docker compose --env-file .env up -d` is called with the image
already present (the `pull` case).

| Step | Run 1 | Run 2 | Run 3 | Median |
| --- | --- | --- | --- | --- |
| `/api/v1/health` 200 (process listening) | 7.35 s | 7.34 s | 7.10 s | 7.34 s |
| `up -d` returned | 12.11 s | 12.05 s | 11.92 s | 12.05 s |
| first `POST /auth/login` → 200 | 12.19 s | 12.11 s | 12.00 s | 12.11 s |
| `/health/ready` → 200 with the token | 12.24 s | 12.15 s | 12.04 s | 12.15 s |
| first `206` range read of an imported track | 12.91 s | 12.79 s | 12.70 s | **12.79 s** |
| `up -d` returned → first play | 800 ms | 742 ms | 776 ms | 776 ms |

One further run used `up -d --build` (which rebuilt the image, because sources had changed): 78.6 s
to liveness and **84.2 s to first play**.

**What this is not.** The criterion asks for a person following only this document, on a clean VPS,
three attempts, median, to the first audio frame in a *client*. What is measured here: a scripted
sequence on the dev host, to the first byte of a `206` response for a track imported seconds earlier,
with local images. Registry pull, DNS, TLS through a real client and a human reading the page for the
first time are all outside the number. Treat 12.79 s as an upper bound only for the software part.

Also observed on every run: five migrations applied at boot (`0001_init.sql` … `0005_tag_writeback.sql`),
`api` started before `worker` (`depends_on: service_healthy`), and `docker compose ps` reported `api`
and `postgres` healthy.

### 12.3 Upload, import, stream, restart

| Check | Result |
| --- | --- |
| `GET /api/v1/health` without a token | 200 (liveness only; no database access) |
| `GET /api/v1/health/ready` without a token | 401 `unauthorized` |
| `GET /api/v1/health/ready` with a Bearer token after login | 200, `checks: {database: up, storage: up, jobs: up, queued: 0}` |
| Wrong `DATA_DIR` permission (measured by `chmod 500` on the data dir) | 503 with `details.readiness.storage.status: "down"`; back to 200 after `chmod 775` |
| 41 552 B FLAC through the chunked API | 1 chunk, `204`, import `succeeded` (0.6 s from the first request), file at `library/Test Artist/Test Album/01 Test Track.flac` |
| `Range: bytes=0-1023` on that track | `206`, `content-range: bytes 0-1023/41552`, `content-length: 1024`, bytes identical to the source |
| `docker compose restart api worker`, then the same access token | `200` list, `206` stream, `200` refresh — session survived; no re-login needed |
| the audio file after the restart | unchanged (`sha256` identical, same path) |
| 105 840 148 B WAV through the chunked API | 13 chunks, 0.90–0.96 s total (105–112 MiB/s), import settled in 0.3 s (`partial`: `missing_year`) |
| 105 840 365 B single multipart `POST /api/v1/imports` | `202` in 0.77–1.24 s; not truncated (the server hashed the full body and imported it) |
| full stream of the 105 840 148 B track | 200, 105 840 148 bytes in 0.52 s (205 MB/s), `content-length` intact |
| audio compression with `accept-encoding: gzip, zstd, br` | no `content-encoding` on `/stream`; the transfer stayed `audio/wav` |

### 12.4 Caddy, `tls internal`

Run with `CADDY_DOMAIN=berrydisco.lan`, `CADDY_TLS=internal`, `--profile tls`, Caddy published on
`127.0.0.1:18183`.

| Check | Result |
| --- | --- |
| Shipped `Caddyfile` starts with no edit and an empty template | it did not before this change: `email {$ACME_EMAIL}` exited with `wrong argument count` and the container restarted every few seconds (§4) |
| Handshake | TLS 1.3, `TLS_AES_128_GCM_SHA256`, X25519, HTTP/2 via ALPN |
| Chain against the exported local root (`/data/caddy/pki/authorities/local/root.crt`) | `Verification: OK`, `curl --cacert` → `ssl_verify_result=0`, root valid to 2036-10-15 |
| Plain HTTP | `308 Permanent Redirect` to `https://` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` on every response |
| `Server` header | absent from the site block (`-Server`); the automatic `308` HTTP→HTTPS redirect is answered before that block and does carry `Server: Caddy` |
| API reachable directly | refused from the host's LAN address (`192.168.1.3:18180`, curl exit 7); loopback publish only (`docker port` → `127.0.0.1:18180`) |
| 100.9 MiB upload through Caddy | 13 chunks in 0.90 s; multipart 100.9 MiB in 0.77 s; neither truncated |
| `Range: bytes=0-1023` through Caddy | `206`, `content-range: bytes 0-1023/105840148`, first 1024 bytes `sha256`-identical to the source file |

Through Caddy the API's own headers are what a client sees: `x-content-type-options: nosniff`,
`x-frame-options: DENY`, `referrer-policy: no-referrer`, `permissions-policy: interest-cohort=()`,
`cross-origin-resource-policy: same-origin` (also on `/stream`), `cache-control: private, max-age=0,
must-revalidate` on media. There is **no** `Content-Security-Policy` header on API responses and the
API does not send HSTS itself; see the note in §5 and [`../SECURITY.md`](../SECURITY.md) §7.1 for the
difference between the documented header set and the one the server emits.

### 12.5 restic backup and restore

`deploy/backup.sh`, `RESTIC_REPOSITORY` on a local directory, `restic/restic:0.17.3` in a container,
no restic on the host. Library under test: 3 tracks, 201.914 MiB, 105 840 148 B being the largest.

| Measurement | Value |
| --- | --- |
| First run (init + 2 snapshots + `restic check`) | 18.06 s wall; snapshot writes 2.96 s (db 1.24 s, library 1.72 s) |
| Second run (incremental, `check`) | 5.66 s wall; 2.18 s of backup work |
| Snapshot content | db 91.0 KiB (`pg_dump -Fc`, streamed through stdin), library 201.914 MiB in 3 files |
| Repository on disk | 2.3 MB (1.3 MB apparent) — the fixtures are pure tones, so they compress; a real FLAC library will not |
| `restic stats` | 2 snapshots, 12 files, 202.003 MiB |
| Restore of the library into an empty directory | 1.89 s, 11 files/dirs, 201.914 MiB |
| Restore of the dump | 1.17 s |
| `sha256` of restored audio files vs originals | 3 of 3 identical |
| `pg_restore` into a fresh `berrydisco_drill` | 0.86 s |
| Row counts, live vs drilled | `tracks` 3/3, `playlists` 1/1, `playlist_items` 3/3, `play_events` 1/1, `albums` 2/2, `users` 1/1, `refresh_tokens` 1/1 |

Bugs this run found in `backup.sh`, all fixed: it had no restic path at all (host tar + `pg_dump`
only), `DATA_DIR=/data` from `.env` overwrote the host path so every `cd` failed, and it staged the
dump in a host file instead of streaming it.

Remote backends, run 2026-12-11 (`feat/second-pass-gaps`), each init → backup (db + library) →
`restic check` → restore one track → sha256 comparison:

| Backend | Endpoint | Result |
| --- | --- | --- |
| `s3:` | Moto scratch endpoint on loopback (MinIO pull denied by this host's mirror) | Restored file sha256 identical (`7914d348…1041`) — §12.3 |
| `sftp:` | `atmoz/sftp` container, key auth (the entrypoint's pre-existing `backup` user: key installed as `/var/backups/.ssh/authorized_keys`, upload dir `/var/backups/upload`) | `deploy/backup.sh` with `RESTIC_REPOSITORY=sftp:backup@127.0.0.1:/upload`, `RESTIC_DOCKER_NETWORK=host`, `RESTIC_SSH_DIR=<ssh home>`, `RESTIC_RUN_USER=0:0` (backup.sh now passes network/ssh-dir/run-user through to the restic container): 2 snapshots, `restic check` clean; restored `02-mp3-track.mp3` sha256 `b68120c4…aa10`, identical to source |

Both remote backends are therefore exercised with a sha256-matching restore; the §12.8 row
for `sftp:` is deleted.

### 12.6 `library.gc`

Enqueued with `docker compose exec api node dist/cli.js gc` (the worker also runs one sweep at
start). The worker logged this (`event: "library.gc.done"`), with the pino envelope (`level`, `time`,
`service`, `msg`) stripped:

```json
{"event":"library.gc.done","reapedInboxDirs":2,"reapedDerivedFiles":2,"bytesFreed":0,"expiredUploads":1,"staleInboxDirs":1,"idempotencyKeys":0,"loginFailures":0,"refreshTokens":0,"orphanCovers":1,"orphanDerivatives":0,"evictedDerivatives":0,"importJobs":0}
```

| Fixture | Expected | Observed |
| --- | --- | --- |
| Unreferenced `derived/cover/ab/<sha>.jpg`, mtime 3 h old | deleted | deleted (`orphanCovers: 1`) |
| Cover referenced by `albums.cover_sha256` | kept | kept |
| `inbox/<uuid>/`, mtime 49 h old | deleted | deleted (`staleInboxDirs: 1`) |
| `inbox/<uuid>/`, mtime now | kept | kept |
| Open upload whose `expires_at` had passed, chunk on disk | session `expired`, directory deleted | both (`expiredUploads: 1`) |

One nuance: the sweep unlinks the orphan cover but leaves the now-empty `derived/cover/<prefix>/`
directory behind — an empty directory per dead prefix, which the next cover with that prefix reuses.

### 12.7 Idle resource use after the import

`docker stats --no-stream`, 3 tracks, no stream running:

| Service | Memory | Limit |
| --- | --- | --- |
| api | 82.25 MiB | 512 MiB |
| worker | 59.53 MiB | 1 GiB |
| postgres | 69.86 MiB | host |
| caddy | 17.13 MiB | host |

Postgres at 70 MiB holds 3 tracks and 2 albums: `shared_buffers=256MB` is a ceiling that fills with
real traffic, so [`RUNBOOK.md`](RUNBOOK.md) §12's 200–350 MB expectation is not contradicted by this
row — it is simply a smaller data set than that expectation describes.

Verified on this host 2026-12-11 (`feat/second-pass-gaps`), each run with the image built from
this tree and a scratch Postgres:

- **PUID/PGID mismatch (the operator default):** a data directory owned `1000:1000` with the
  container run as `--user 1001:1001` fails at boot — migrations apply, then
  `Fatal: EACCES: permission denied, mkdir '/data/library'`, exit 1. That is the §11 symptom
  exactly, and the fix remains §11's (`chown` the data tree to the container uid): the image
  cannot fix ownership it does not have.
- **Matched uid end-to-end (A25 local half; the production run is owner-only, PRODUCT_SPEC §6.1):** a data directory owned `1001:1001`
  with the container run as `1001:1001` created `library`/`inbox`/`derived` owned `1001:1001`;
  one fixture uploaded through `POST /uploads` → chunk `PUT` (204) → `complete` (202) →
  import `succeeded`, the imported file owned `1001:1001`, `GET /tracks/{id}` 200; after
  restarting both api and worker on the same data directory, `GET /tracks/{id}` still 200.
  (The earlier same-uid-only `Server listening` observation is superseded by this run; it is
  not cited as evidence any more.)
- **Upgrade across versions — image-level, closed except the dogfood copy (A26, §12.8):**
  `bash scripts/upgrade-smoke.sh --image 0.1.0 0.1.1` run locally green on 2026-12-12: the
  v0.1.0 image boots, three fixtures and a playlist are imported into it, the stack is
  upgraded in place to the v0.1.1 image, track and playlist ids are unchanged, migrations
  go 5 → 11 and are stable across an api restart, and a `Range` request answers 206. The
  migration-replay mode (`scripts/upgrade-smoke.sh v0.1.0`, one database, user id unchanged,
  second run a no-op) also stands. The nightly `upgrade-smoke` job in `e2e-nightly.yml` runs
  the same command across the latest two release tags from the workflow's own checkout
  (the script builds the from-image from a `v$FROM` worktree; it is not run from a tag tree,
  where the `--image` mode does not exist). The only remainder is ROADMAP M2 exit 5's
  dogfood-database copy and the O3 real-install rollback, both owner-only (§12.8).
- **restic `s3:` backend:** init/backup/restore against a scratch S3 endpoint (Moto on
  loopback; the MinIO image pull was denied by this host's registry mirror) with the restored
  file's sha256 identical (`7914d348…1041`).
- **restic `sftp:` backend (A27 local half, §12.5; the owner's-target run is owner-only, PRODUCT_SPEC §6.1):** `deploy/backup.sh` with
  `RESTIC_REPOSITORY=sftp:backup@127.0.0.1:/upload` against a containerised SFTP server
  (`atmoz/sftp`, key auth) completed init/db/library/check; restoring the library snapshot
  reproduced the backed-up track with sha256 identical (`b68120c4…aa10`).

### 12.8 What this host could not verify

| Not verified | Why |
| --- | --- |
| M2 exit criterion 3 as written (a person, a clean VPS, three attempts, first audio frame in a client) | one host, scripted sequence, no client UI; see §12.2 |
| Upgrade across `BERRYDISCO_TAG` versions, image-level (A26) | **Closed except the dogfood copy.** `bash scripts/upgrade-smoke.sh --image 0.1.0 0.1.1` ran locally green 2026-12-12 (v0.1.0 image boot, fixtures + playlist imported, in-place upgrade, ids unchanged, migrations 5 → 11 stable across an api restart, `Range` 206; §12.3), and the nightly `upgrade-smoke` job in `e2e-nightly.yml` runs the same command across the latest two tags. Open remainders, both owner-only: ROADMAP M2 exit 5's upgrade against a copy of the dogfood database, and O3 (a real installed upgrade rolled back and played from, PRODUCT_SPEC §6.1) |
| Registry pulls (`docker pull` of the published image) | the image was built locally |
| `linux/arm64` (Pi 5, arm NAS) | no ARM host here |
| Public ACME certificates, DNS, port 80/443 reachability | no public domain; only `tls internal` was exercised |
| SMB/NFS bind mounts, NAS-managed shares, case-insensitive filesystems (§6) | no such mount on this host |
| Windows/macOS hosts, Kubernetes/Swarm | not supported targets (§1) |
| macOS / Windows code signing and notarisation | **deferred by the owner (2026-12-10)** — an acquisition problem (no certificate exists), not an engineering one. Every desktop artefact ships unsigned (`mac.identity: null`, `notarize: false`; [`CI_CD.md`](CI_CD.md) §8.2), so no measurement here or in CI is evidence that a signed or notarised build installs or updates cleanly |

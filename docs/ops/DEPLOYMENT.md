# Deployment

> Status: documentation-first. `deploy/docker-compose.yml`, `deploy/Caddyfile` and `.env.example`
> are M1 deliverables; this file is their specification. All commands below assume your working
> directory is `deploy/` (or add `-f deploy/docker-compose.yml`).
>
> Rationale for the shape of the system lives in [`../ARCHITECTURE.md`](../ARCHITECTURE.md) and
> [`../adr/`](../adr/README.md). This document is the operational recipe.

---

## 1. Supported hosts

| Host | Status | Notes |
| --- | --- | --- |
| Linux x86_64 (NAS, mini-PC, VPS) | Supported | Reference platform. `linux/amd64` image. |
| Linux arm64 (Raspberry Pi 5, 4 GB+, arm NAS) | Supported | `linux/arm64` image. Pi 4 works but is below the comfort line. |
| NAS via Docker (Synology DSM 7, QNAP, Unraid, TrueNAS SCALE) | Supported with caveats | Needs Docker Compose v2. Do not put `data/library` on a network share owned by the NAS UI — see §6. |
| macOS / Windows as a *host* | Not supported | Clients only. Docker Desktop volume performance and filesystem case-insensitivity break the path policy. |
| Kubernetes / Swarm | Not supported | Single-host compose is the product. No chart, no operator, no HA story. ([ADR-0003](../adr/0003-postgres-only-state.md)) |
| 512 MB devices (Pi Zero, 1 GB VPS with shared CPU) | Not supported | Postgres alone wants ~200 MB. Minimum is 1 GB; 2 GB is comfortable. |

Also required: Docker Engine 24+ with Compose v2 (`docker compose`, not `docker-compose`),
~1 GB of free disk beyond the library for `derived/` and image layers, and a host clock kept in
sync (`timedatectl` / NTP) because JWTs are time-validated with a ±60 s skew window.

## 2. Quick start

```bash
git clone https://github.com/<owner>/berrydisco.git && cd berrydisco
cp .env.example deploy/.env        # env_file and ./data resolve relative to deploy/
```

Generate the two secrets. Never reuse the example values; the API refuses to boot with
`JWT_SECRET` shorter than 32 bytes or equal to the placeholder.

```bash
cd deploy
sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -base64 48)|" .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=')|" .env
```

Create the data tree and set ownership before the first boot — the container runs as
`PUID:PGID` (default `1000:1000`) and cannot fix permissions itself.

```bash
sudo mkdir -p data/library data/derived data/inbox
sudo chown -R 1000:1000 data
```

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` (the account is created on first boot only;
changing them later has no effect — see `../RUNBOOK.md` §1), then:

```bash
docker compose --env-file .env pull
docker compose --env-file .env up -d
docker compose --env-file .env ps          # wait for api: healthy (up to ~90 s: migrations)
curl -fsS http://127.0.0.1:8080/api/v1/health/ready | jq
```

`/api/v1/health` answers `200` as soon as the process is listening (liveness, no DB). The
`ready` probe is the one that matters on install: it checks the database, the pg-boss job queue
and that `DATA_DIR` is writable. A `503` with `{"checks":{"dataDir":"not_writable"}}` means the
`chown` in the previous step did not cover `data/library` and `data/inbox`.

First login is `POST /api/v1/auth/login` with the `ADMIN_EMAIL` / `ADMIN_PASSWORD` you set. Then
change the password from the client and delete it from `.env` — it is a bootstrap credential, not
a setting. Do not expose port 8080 to the internet; terminate TLS in front of it (§4).

## 3. `deploy/docker-compose.yml`

Two services from one image tag, one database, one bind mount. The hardening choices are
annotated because they are the ones people delete first when something breaks.

```yaml
# deploy/docker-compose.yml — M1 deliverable.
name: berrydisco

x-logging: &logging
  driver: json-file
  options:
    max-size: "10m"
    max-file: "3"

x-hardening: &hardening
  security_opt:
    - no-new-privileges:true
  cap_drop:
    - ALL

services:
  postgres:
    image: postgres:16.9-alpine      # pin the minor: a major bump is a migration, see §8.4
    restart: unless-stopped
    env_file: .env
    environment:
      POSTGRES_DB: ${POSTGRES_DB:-berrydisco}
      POSTGRES_USER: ${POSTGRES_USER:-berrydisco}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD in .env}
      PGDATA: /var/lib/postgresql/data/pgdata
    command:                         # ADR-0003 follow-up: defaults sized for a 1-2 GB host
      - postgres
      - -c
      - shared_buffers=256MB
      - -c
      - max_connections=50
      - -c
      - work_mem=8MB
      - -c
      - maintenance_work_mem=64MB
      - -c
      - random_page_cost=1.1         # SSD/NVMe; use 4.0 for spinning rust
      - -c
      - log_min_duration_statement=500
    volumes:
      - pgdata:/var/lib/postgresql/data
    shm_size: 256mb
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U $$POSTGRES_USER -d $$POSTGRES_DB"]
      interval: 10s
      timeout: 5s
      retries: 6
      start_period: 30s
    logging: *logging
    <<: *hardening
    networks: [dbnet]
    # no ports: never reachable from outside the compose network

  api:
    image: ghcr.io/berrydisco/berrydisco:${BERRYDISCO_TAG:?pin BERRYDISCO_TAG in .env, e.g. 1.0.0}
    restart: unless-stopped
    init: true                       # reap children; the worker shells out to ffmpeg
    user: "${PUID:-1000}:${PGID:-1000}"
    read_only: true                  # image rootfs is read-only; /tmp and /run are tmpfs
    tmpfs:
      - /tmp:size=64m,mode=1777
      - /run:size=8m,mode=0755
    env_file: .env
    environment:
      DATABASE_URL: postgres://${POSTGRES_USER:-berrydisco}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB:-berrydisco}
      DATA_DIR: /data                # must match the mount point below
      LIBRARY_SCAN_ROOTS: /data/library
      NODE_ENV: production
    volumes:
      - ./data:/data
    ports:
      - "127.0.0.1:8080:8080"        # loopback: put Caddy/Traefik/nginx in front
    depends_on:
      postgres:
        condition: service_healthy
    healthcheck:                     # node 22 global fetch; keeps the image free of curl
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:8080/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 90s              # migrations run at boot behind pg_advisory_lock
    stop_grace_period: 30s           # let in-flight streams close
    deploy:
      resources:
        limits: { memory: 512M, cpus: "1.0" }
    logging: *logging
    <<: *hardening
    networks: [app, dbnet]

  worker:
    image: ghcr.io/berrydisco/berrydisco:${BERRYDISCO_TAG:?pin BERRYDISCO_TAG in .env, e.g. 1.0.0}
    restart: unless-stopped
    init: true
    user: "${PUID:-1000}:${PGID:-1000}"
    command: ["node", "dist/worker.js"]   # same image as api, different entrypoint
    read_only: true
    tmpfs:
      - /tmp:size=1g,mode=1777      # ffmpeg scratch for M4 transcodes
      - /run:size=8m,mode=0755
    env_file: .env
    environment:
      DATABASE_URL: postgres://${POSTGRES_USER:-berrydisco}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB:-berrydisco}
      DATA_DIR: /data
      NODE_ENV: production
    volumes:
      - ./data:/data
    depends_on:
      postgres:
        condition: service_healthy
      api:
        condition: service_healthy   # guarantees migrations have been applied
    # No healthcheck: the worker has no HTTP port. Its liveness signal is `docker compose ps`
    # plus the api readiness probe, which fails when the pg-boss queue is unreachable.
    deploy:
      resources:
        limits: { memory: 1G, cpus: "2.0" }
    logging: *logging
    <<: *hardening
    networks: [app, dbnet]

  caddy:
    image: caddy:2.8-alpine
    profiles: [tls]                  # docker compose --profile tls up -d
    restart: unless-stopped
    env_file: .env
    environment:
      ACME_EMAIL: ${ADMIN_EMAIL}
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"                # HTTP/3
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data             # certificates: losing this means re-issuing, not data loss
      - caddy_config:/config
    depends_on:
      api:
        condition: service_healthy
    cap_add:
      - NET_BIND_SERVICE             # cap_drop: ALL above; 80/443 need this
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
    internal: true                   # postgres has no route off the host
```

What each hardening line buys, so the next reader does not undo it:

| Choice | Why |
| --- | --- |
| `read_only: true` + tmpfs | Nothing in either process needs to write outside `/data`. A read-only rootfs turns a path-traversal write bug into an error, not a compromise. |
| `cap_drop: ALL` | Neither Node process needs a capability. `NET_BIND_SERVICE` is added back only to Caddy. |
| `no-new-privileges` | Blocks setuid escalation inside the container. ([ARCHITECTURE §10](../ARCHITECTURE.md)) |
| non-root `user: PUID:PGID` | Files land in `data/library` with the owner your SMB/NFS clients expect; no root-owned albums. |
| `init: true` | PID 1 is `tini`, so ffmpeg zombies from a crashed job do not accumulate. |
| `depends_on: condition: service_healthy` | Prevents the worker from starting against a schema the API has not migrated yet. |
| `stop_grace_period: 30s` | Docker sends SIGTERM then SIGKILL; a 10 s default truncates active streams. |
| `dbnet` internal | Postgres cannot reach the internet even if an attacker gets SQL execution. |
| `logging: max-size 10m, max-file 3` | Docker's default json-file driver grows without bound and is the single most common cause of a full disk on a self-hosted box. |

`env_file: .env` supplies the contract below; `environment:` overrides only what differs per
process. The full list, with the values M1 must validate:

| Variable | Default | Notes |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | — required | Also embedded in `DATABASE_URL`. |
| `POSTGRES_DB` / `POSTGRES_USER` | `berrydisco` | Must agree between the two services and `DATABASE_URL`. |
| `DATABASE_URL` | — required | `postgres://user:pass@postgres:5432/db`. Compose builds it; set it only for out-of-compose runs. |
| `JWT_SECRET` | — required | ≥32 bytes. Rotating it invalidates access tokens but not refresh tokens. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | — required | Bootstrap only, applied on first boot. |
| `PUBLIC_BASE_URL` | `http://localhost:8080` | Used for absolute links and CORS origin checks. Must match the proxy URL in production. |
| `DATA_DIR` | `/data` | In-container path. Must equal the mount point. |
| `MAX_UPLOAD_MB` | `2048` | Must be ≤ the proxy body limit (§5). |
| `ALLOWED_CODECS` | `flac,mp3,m4a,aac,ogg,opus,wav,aiff` | Anything else is rejected at import with `unsupported_codec`. |
| `LOG_LEVEL` | `info` | `debug` is verbose enough to hurt throughput on a Pi. |
| `TRUST_PROXY` | `false` | Set `true` (or the hop count) only when a proxy you control is in front. |
| `CORS_ORIGINS` | empty | Not needed by native clients; required if you add a browser tool. |
| `METRICS_ENABLED` | `false` | Enables `/metrics` (§ see `OBSERVABILITY.md`). |
| `LIBRARY_SCAN_ROOTS` | `/data/library` | Colon-separated; used by `import.scan` only. |
| `PUID` / `PGID` | `1000` | Must match the on-disk owner of `./data`. |

## 4. TLS with Caddy (`--profile tls`)

`deploy/Caddyfile`:

```caddyfile
{
	email {$ACME_EMAIL}
	admin 127.0.0.1:2019
}

music.example.com {
	# Never compress audio: it doubles CPU for zero gain and breaks seeking in some players.
	@compressible not {
		header Content-Type audio/*
	}
	encode @compressible zstd gzip

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		-Server
	}

	# Uploads: 2 GB audio + multipart overhead. Keep >= MAX_UPLOAD_MB.
	@uploads path /api/v1/uploads/* /api/v1/imports
	request_body @uploads {
		max_size 2200MB
	}

	# Streaming: pass through, do not buffer, do not rewrite Range.
	@stream path /api/v1/tracks/*/stream /api/v1/tracks/*/download
	reverse_proxy @stream api:8080 {
		flush_interval -1
	}

	reverse_proxy api:8080 {
		flush_interval -1
	}

	log {
		output stdout
		format json
	}
}
```

Caddy obtains certificates automatically over ACME and needs ports 80 and 443 reachable from the
internet for HTTP-01. For a LAN-only install, replace the site address with `music.lan` and add
`tls internal` (self-signed CA — clients must trust it, or use Tailscale and skip TLS entirely).

## 5. Other reverse proxies

The invariant across proxies: **`Range` and `206` pass through untouched, bodies are not
buffered, and audio is not compressed.**

nginx:

```nginx
location / {
    proxy_pass http://api:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Range $http_range;          # pass byte ranges
    proxy_set_header If-Range $http_if_range;
    proxy_buffering off;                          # 206 must not be batched
    proxy_request_buffering off;                  # stream uploads to the API
    proxy_read_timeout 3600s;                     # long FLACs, paused streams
    client_max_body_size 2200m;                   # ≥ MAX_UPLOAD_MB
    gzip off;                                     # never on audio
}
```

Traefik: do not attach the `compress` middleware to this router (it compresses audio and
rewrites `Content-Length`), and set `buffering.maxRequestBodyBytes` above `MAX_UPLOAD_MB`:

```yaml
traefik.http.middlewares.berry.body.maxrequestbodybytes: "2306867200"
traefik.http.routers.berry.middlewares: berry-body@docker
```

Set `TRUST_PROXY=1` for a single proxy hop; the API then uses `X-Forwarded-For` for rate
limiting and logs. Leaving it `false` behind a proxy makes every request look like it came from
the proxy — rate limits still work, per-IP diagnosis does not.

Failure modes to know: a proxy that buffers the whole file makes the first byte arrive after the
whole file (a 60 s TTFB on a Pi); a proxy that rewrites or drops `Range` produces `416 Range Not
Satisfiable` or playback that restarts from zero on every seek; gzip on `audio/flac` produces
decode errors in ExoPlayer on some Android versions.

## 6. Volume ownership and permissions

`./data` is a bind mount, so the container cannot fix its own permissions: `PUID:PGID` must own
the tree. The one-liner, from `deploy/`:

```bash
sudo chown -R "${PUID:-1000}:${PGID:-1000}" data
sudo chmod -R u=rwX,g=rX,o= data          # o= because the API is the only reader
sudo find data -type d -exec chmod g+s {} +   # files inherit the dir group
```

`data/library` and `data/inbox` **must be on the same filesystem**, because the import path ends
with a `rename()` from `inbox/` into `library/`. Across filesystems (two bind mounts, one on SMB)
that rename becomes a copy+unlink: slower, non-atomic, and interrupted imports leave partial
files under the canonical name.

SMB/NFS caveats: `fsync` semantics on network mounts are weaker than local disks, so a power loss
can leave a file that was reported written. Case-insensitive mounts (SMB, exFAT) collapse
`Album/` and `album/` and defeat the collision policy in [ADR-0005](../adr/0005-audio-storage-and-streaming.md).
If the library lives on a NAS share, mount it on the Docker *host* with `vers=3.0` (or NFSv4.1)
and bind-mount the local path — do not give Docker a raw SMB URL.

The startup probe exists because every failure above looks identical from the client ("import
fails"). The API writes and deletes `DATA_DIR/.probe-<pid>` at boot; if that fails it exits with
a readable error naming the path, the UID it runs as and the expected `chown`, instead of serving
requests that will fail later. That is the difference between a five-minute install and a
forum thread ([ARCHITECTURE §11](../ARCHITECTURE.md)).

## 7. Sizing

Numbers below are guidance from the reference hardware, not guarantees. The one figure that is a
target rather than an estimate is ">40 tracks/min on a Pi 5" ([ARCHITECTURE §10](../ARCHITECTURE.md)).

| Library | Tracks | Host | RAM | CPU | Disk (`data/`) |
| --- | --- | --- | --- | --- | --- |
| ≤ 20 GB FLAC | ~800 | Pi 5 4 GB | 1 GB total | 2 cores | 1.15× library |
| 100 GB mixed | ~4k | x86 NAS, 4 GB | 2 GB | 2–4 cores | 1.2× |
| 500 GB mixed | ~20k | small VPS 4 GB, SSD | 2–3 GB | 2 vCPU | 1.25× |
| 1 TB+ | 40k+ | NAS + SSD for `postgres` | 4 GB | 4 cores | 1.3× |

Disk overhead is `derived/` (covers, later transcodes) plus the upload staging area. `pgdata`
stays under ~1 GB even at 40k tracks. Put `pgdata` on the fastest device you have; `library` can
be slow and large.

Import cost is I/O-bound: tag parse plus SHA-256 over the whole file. Expect ~40 tracks/min on a
Pi 5, 150–300/min on an x86 NAS for small MP3s, and 4–10 s for a single 700 MB FLAC anywhere.
CPU matters only for hashing and (from M4) transcoding: budget roughly one core per concurrent
transcode job, and note that transcoding is a one-off cache write, not a per-play cost
([ADR-0005](../adr/0005-audio-storage-and-streaming.md)).

## 8. Upgrades

### 8.1 The short version

```bash
cd deploy
docker compose exec -T postgres pg_dump -U berrydisco -Fc berrydisco > /backup/pre-upgrade-$(date +%F).dump
sed -i 's/^BERRYDISCO_TAG=.*/BERRYDISCO_TAG=1.1.0/' .env
docker compose pull
docker compose up -d api          # migrations run here, behind pg_advisory_lock
docker compose up -d worker caddy
curl -fsS http://127.0.0.1:8080/api/v1/health/ready | jq
```

Pin `BERRYDISCO_TAG` to an exact version. `latest` is published, but consuming it means an
unattended `pull` can migrate your database.

### 8.2 Migration lock behaviour

The API applies committed migrations at boot inside `pg_advisory_lock`, so two API containers or
a restart race cannot run the same migration twice. The worker refuses to start when the schema
version is ahead of the binary it runs — that is what stops an outdated worker from writing rows
against a table it does not understand. Practical consequences:

- Upgrade the API first, wait for `healthy`, then the worker. The compose file encodes this as
  `depends_on: api: condition: service_healthy`.
- A worker that exits immediately after an upgrade usually means it kept the old image. Check
  `docker compose exec worker node -e "console.log(process.env.BERRYDISCO_VERSION)"` or simply
  that both services print the same tag in their first log line.
- Migrations are forward-only. There is no `down` migration; a rollback that needs to undo a
  schema change requires the pre-upgrade dump from §8.1.

### 8.3 Rollback

```bash
docker compose down                       # not -v: keep pgdata and ./data
sed -i 's/^BERRYDISCO_TAG=.*/BERRYDISCO_TAG=1.0.0/' .env
docker compose pull && docker compose up -d
# only if the failed release migrated the schema:
docker compose exec -T postgres psql -U berrydisco -d postgres -c "DROP DATABASE berrydisco WITH (FORCE)"
docker compose exec -T postgres psql -U berrydisco -d postgres -c "CREATE DATABASE berrydisco"
docker compose exec -T postgres pg_restore -U berrydisco -d berrydisco --no-owner < /backup/pre-upgrade-2026-12-05.dump
```

Restoring the dump loses play events recorded since the backup. That is the trade; it is why the
pre-upgrade dump is not optional.

### 8.4 Postgres major version (16 → 17)

Docker does not upgrade `PGDATA` in place. Either:

```bash
# database is small (<1 GB): dump and restore is the boring, reliable path
docker compose exec -T postgres pg_dumpall -U berrydisco > /backup/all-16.sql
# edit the image to postgres:17.x-alpine, stop the stack, remove the volume, start, then:
docker compose exec -T postgres psql -U berrydisco -d postgres < /backup/all-16.sql
```

or run `pg_upgrade` in a sidecar with both `PGDATA` directories mounted. Use `pg_dumpall` /
`pg_upgrade` only; never point a 17 binary at a 16 data directory. If you did, Postgres refuses
to start with `database files are incompatible with server` — the data is intact, restart the old
image and do it properly.

## 9. Backup and restore

Two things must be backed up, and they are not the same problem: the database (rebuildable by
rescanning the library, except play history) and `data/library` (irreplaceable, the user's files).

```bash
export RESTIC_REPOSITORY=/mnt/backup/berrydisco        # or s3:..., b2:..., sftp:...
export RESTIC_PASSWORD_FILE=/etc/berrydisco/restic.pw  # chmod 600, root-owned
restic init
```

Nightly, from a systemd timer (`/etc/systemd/system/berrydisco-backup.{service,timer}`):

```ini
# berrydisco-backup.service
[Unit]
Description=BerryDisco backup
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
WorkingDirectory=/srv/berrydisco/deploy
Environment=RESTIC_REPOSITORY=/mnt/backup/berrydisco
Environment=RESTIC_PASSWORD_FILE=/etc/berrydisco/restic.pw
ExecStart=/bin/sh -c 'docker compose exec -T postgres pg_dump -U berrydisco -Fc berrydisco | restic backup --stdin --stdin-filename berrydisco.dump --tag db'
ExecStart=/usr/bin/restic backup /srv/berrydisco/deploy/data/library --tag library --exclude-caches --one-file-system
ExecStart=/usr/bin/restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
```

```ini
# berrydisco-backup.timer
[Unit]
Description=Nightly BerryDisco backup
[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true
[Install]
WantedBy=timers.target
```

`systemctl enable --now berrydisco-backup.timer`, then confirm with `systemctl list-timers` and
`restic snapshots`.

Exclude `derived/` (disposable cache, rebuilt on demand) and `inbox/` (transient staging, GC'd
after 48 h). Backing them up multiplies restore time for zero recovery value. Exclude `.probe-*`
by pattern if it ever appears in a snapshot.

The `pg_dump` goes through stdin into restic rather than a temp file, so a 500 MB database does
not need 500 MB of free space on the host at 03:30. It is a consistent snapshot because
`pg_dump` holds a single transaction; concurrent imports are fine.

Restore drill — run this quarterly, on a scratch directory, not over the live library:

```bash
restic snapshots --tag db | tail -3
restic dump latest /tmp/berrydisco.dump > /tmp/restore.dump        # stdin snapshots are dumpable by name
createdb -U berrydisco berrydisco_drill
pg_restore -U berrydisco -d berrydisco_drill --no-owner /tmp/restore.dump
psql -U berrydisco -d berrydisco_drill -c "select count(*) from tracks"
restic restore latest --tag library --target /tmp/drill --include /srv/berrydisco/deploy/data/library
```

A restore is not tested until a `pg_restore` succeeded and one track from the restored tree
played from a client pointed at the drilled stack.

RPO/RTO, stated plainly: with the schedule above, **RPO is ≤ 24 h** for play history and library
metadata, and ≤ 24 h for the audio files themselves (whatever `data/library` changed since the
last snapshot). **RTO is ~15 min** on the same host (restore dump, dump library, `up -d`) and
**2–4 h** on a new host, dominated by downloading the library from the backup target. A library
restore with an empty database is a valid recovery: rescan and you have a working server minus
play history ([ADR-0005](../adr/0005-audio-storage-and-streaming.md)).

## 10. Uninstall and migration to a new host

Nothing in a running BerryDisco is authoritative except `data/library` and the database.

```bash
cd deploy
docker compose down                                    # keeps volumes and ./data
docker compose exec -T postgres pg_dump -U berrydisco -Fc berrydisco > /mnt/usb/berrydisco.dump
rsync -a --info=progress2 data/library/ /mnt/usb/library/
```

On the new host: create the data tree, `chown -R PUID:PGID`, restore `.env` (new `JWT_SECRET` is
fine — clients re-login), `docker compose up -d`, then load the dump:

```bash
docker compose exec -T postgres pg_restore -U berrydisco -d berrydisco --no-owner --clean < /mnt/usb/berrydisco.dump
docker compose restart api worker
```

Restore the dump *before* letting the API migrate a fresh database, or you will restore over a
schema the dump does not match. If the dump is unusable, `rsync` the library only and rescan: the
index rebuilds, play history does not.

Complete removal: `docker compose down -v` deletes `pgdata` and the Caddy volumes; `data/library`
survives because it is a bind mount. Delete it yourself, with intent.

## 11. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| API exits at boot: `EACCES` on `/data/.probe-*` | `PUID:PGID` does not own `./data` | `sudo chown -R 1000:1000 data`; confirm `id` inside the container |
| Import fails with `ENOSPC` but `df` shows free space | `inbox/` filled with abandoned uploads | `du -sh data/inbox/*`, remove stale dirs, wait for the 48 h `library.gc` |
| Clients stuck in a 401 loop after upgrade | `JWT_SECRET` changed; refresh tokens still valid so the client retries forever | sign in again, or restore the old secret; see `../RUNBOOK.md` §2 |
| Uploads accepted but imports stay `queued` | worker is down or crash-looping | `docker compose ps worker`, `docker compose logs --tail=50 worker` |
| `413 Payload Too Large` on a large upload | proxy body limit below `MAX_UPLOAD_MB` | raise `request_body max_size` / `client_max_body_size` / Traefik body middleware |
| `416 Range Not Satisfiable` on seek | proxy rewrote or dropped `Range`/`If-Range` | disable buffering, pass `Range` through (§5) |
| Playback fine, seeks restart at 0 | same, plus `Accept-Ranges` stripped by a header filter | remove header-stripping middleware |
| Sustained 100 % CPU on one core | (M4) transcode cache miss for an unsupported codec | expected on first play; cap worker CPU or pre-warm imports |
| `decoding failed` in ExoPlayer for FLAC | proxy is gzip-compressing audio | disable compression for `audio/*` |
| Playlist "recently played" empty after restore | restored database older than the events | expected: RPO is 24 h |
| `database files are incompatible with server` | Postgres major version changed under an existing `pgdata` | restart the old image, then follow §8.4 |
| `relation "tracks" does not exist` from the worker | worker started before the API migrated | upgrade order in §8.2; check `depends_on` |
| Library shows fewer tracks than files on disk | files added outside the app | run a scan (`import.scan`), or restart to trigger the boot scan |

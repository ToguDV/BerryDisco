# Runbook

> Status: **Living** (2026-12-05) — every incident that is not covered here gets a new section,
> and every procedure that failed gets fixed. A runbook nobody has executed is a wish list.
>
> Procedures for a running server. Install, upgrade, backup and sizing: [`DEPLOYMENT.md`](DEPLOYMENT.md).
> "Is this install healthy, and what did the shipped path actually measure?":
> [`DEPLOYMENT.md`](DEPLOYMENT.md) §12.
> Log fields and probes: [`OBSERVABILITY.md`](OBSERVABILITY.md).
>
> Commands assume the checkout's `deploy/` as working directory and `POSTGRES_USER=POSTGRES_DB=berrydisco`.
> Run the diagnosis before the fix: it tells you which of the two likely causes you actually have.
> Verified on a live stack 2026-12-07: §7 (restic restore through the container) and §9 (TLS with
> `tls internal`, plus the `--force-recreate` trap). Every other section is still a procedure nobody
> has executed against a running server — treat its commands as a plan, not as evidence.

## 1. Locked out of the login

**Symptom** — the only account rejects the password; clients show `invalid_credentials`.
**Blast radius** — yourself only.

```bash
docker compose exec api node dist/cli.js reset-password --email you@example.com
docker compose run --rm --entrypoint node api dist/cli.js reset-password --email you@example.com  # if the container will not boot
```

The CLI writes a new Argon2id hash and revokes every refresh token — a reset you did not make is a
compromise signal. If the CLI is broken, empty the user tables so the API re-creates the account from
`ADMIN_EMAIL`/`ADMIN_PASSWORD` on boot:
`psql -c "delete from refresh_tokens; delete from devices; delete from users;"`, then `restart api`.
**Verify** — `POST /api/v1/auth/login` returns an `accessToken`.

## 2. Lost or rotated `JWT_SECRET`

**Symptom** — every client gets `401`, or refreshes in a loop, after a `.env` edit or a restore from
another host. **Blast radius** — read-only; no data at risk.

```bash
docker compose logs --since 30m api | jq -c 'select(.event=="auth.login.failed")'
docker compose exec api printenv JWT_SECRET | wc -c       # must be >= 32
cp .env.bak .env && docker compose up -d api              # old value still available: done, nothing else needed
sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -base64 48)|" .env && docker compose up -d api   # it is gone
docker compose exec postgres psql -U berrydisco -d berrydisco -c "update refresh_tokens set revoked_at = now() where revoked_at is null;"
```

Refresh tokens are opaque rows and do not depend on the secret, so restoring the old value costs
nothing; a new value forces every client to sign in again.
**Verify** — `/api/v1/auth/me` returns `200` with a fresh token.

## 3. Disk full

**Symptom** — imports fail with `ENOSPC`, Postgres logs `could not write to file`, readiness is `503`
(Postgres shuts down rather than corrupt data). **Blast radius** — all writes; streams survive until
the host wedges.

```bash
df -h .; du -sh data/library data/derived data/inbox; docker system df
docker compose exec postgres du -sh /var/lib/postgresql/data/pgdata/pg_wal
find data/inbox -mindepth 1 -maxdepth 1 -type d -mtime +2 -exec rm -rf {} +   # past the 48 h GC window
docker image prune -f && docker builder prune -f
docker compose exec postgres psql -U berrydisco -d berrydisco -c "select pid, now()-xact_start as age, state from pg_stat_activity where xact_start < now() - interval '10 minutes';"
```

In order: stale staging, image layers, a long transaction retaining WAL.
**Verify** — `df -h .` has headroom, readiness `200`, one small upload completes. **Post-incident** —
confirm `logging: max-size` is effective; keep backups off the same filesystem.

## 4. Import queue backed up

**Symptom** — uploads finish but `GET /api/v1/imports/{id}` stays `queued`/`running` far too long.
**Blast radius** — new imports only; playback unaffected.

```bash
docker compose ps worker; docker compose logs --tail=100 worker
docker compose up -d worker
docker compose exec postgres psql -U berrydisco -d berrydisco \
  -c "select status, count(*) from import_jobs group by 1;" \
  -c "select error_code, count(*) from import_jobs where error_code is not null group by 1;"
```

Causes: worker down or crash-looping (§11), disk full (§3), `unsupported_codec` rejections mistaken for
a stall, or jobs dead-lettered after 3 retries. There is no admin retry endpoint in the v1 contract
([ARCHITECTURE §7](../ARCHITECTURE.md)): a retry is a re-submission from a client, keyed on `sha256`.
**Verify** — `select count(*) from import_jobs where status not in ('done','failed')` is `0`.

## 5. Duplicate file, or replacing a bad rip

**Symptom** — a re-upload returns `alreadyExists: true`, or you want a better encode of an existing
track. **Blast radius** — one track row.

`tracks.sha256` is unique, so identical bytes are one track forever ([ARCHITECTURE §6](../ARCHITECTURE.md));
re-uploading them is the correct, cheap outcome. Replacing audio with a *different* encode is not a v1
feature: delete the row, then the file, then import.

```bash
curl -sS -X DELETE -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:8080/api/v1/tracks/$TRACK_ID -o /dev/null -w '%{http_code}\n'
rm -v "data/library/<AlbumArtist>/<Album>/<NN> <Title>.flac"
```

**Verify** — `select count(*) from tracks where sha256 = '<hash>'` is `1` after the new file imports.

## 6. Delete a track whose file is already gone

**Symptom** — `DELETE /api/v1/tracks/{id}` returns `500`, or the album page streams an error; the file
was removed by `rm`, a NAS client or a failed `rsync`. **Blast radius** — that track's history and
playlist entries.

```bash
docker compose exec postgres psql -U berrydisco -d berrydisco -c "select id, file_path, sha256 from tracks where id = '<id>';"
ls -l "data/library/<file_path>"
# if the API cannot unlink a missing file (ENOENT behaviour is unspecified — file an issue), use SQL:
# begin; delete from playlist_items where track_id='<id>'; delete from play_events where track_id='<id>';
#        delete from track_artists where track_id='<id>'; delete from tracks where id='<id>'; commit;
```

**Verify** — `select count(*) from tracks where file_path = '<file_path>'` is `0`.
**Post-incident** — deletions outside the app are invisible until a scan; prefer the client.

## 7. Restore one track from backup

**Symptom** — one file is corrupted or lost, the rest of the library is intact.
**Blast radius** — one file, if you restore to the path the database already records.

```bash
# restic runs in a container: no host install, and the repository is not on the host's PATH.
# Snapshot paths are the absolute host paths, so the target MUST be bind-mounted below.
R() { docker run --rm -i --user "$(id -u):$(id -g)" -e RESTIC_CACHE_DIR=/tmp/restic-cache --tmpfs /tmp \
  -v "$PWD/data:$PWD/data:ro" \
  -v /mnt/backup/berrydisco:/mnt/backup/berrydisco \
  -v /etc/berrydisco/restic.pw:/etc/berrydisco/restic.pw:ro \
  -v /tmp/r:/tmp/r \
  -e RESTIC_REPOSITORY=/mnt/backup/berrydisco -e RESTIC_PASSWORD_FILE=/etc/berrydisco/restic.pw \
  restic/restic:0.17.3 "$@"; }
R restore latest --tag library --target /tmp/r \
  --include "$PWD/data/library/<AlbumArtist>/<Album>/<NN> <Title>.flac"
sudo install -o 1000 -g 1000 -m 640 "/tmp/r$PWD/data/library/<AlbumArtist>/<Album>/<NN> <Title>.flac" \
  "data/library/<AlbumArtist>/<Album>/<NN> <Title>.flac"
```

Run it from `deploy/` so `$PWD/data` is the library the container sees. Restore to the exact
`tracks.file_path`: the index already points there, so nothing else changes and no rescan is needed.
If the row is gone too, re-upload through a client — it lands on the canonical path.
**Verify** — `curl -H 'Range: bytes=0-4095' .../api/v1/tracks/<id>/stream` returns `206`, 4096 bytes.

## 8. Revoke every device

**Symptom** — phone lost or stolen, or every client should be signed out.
**Blast radius** — every client signs in again; a revoked device stops within 15 min (access token TTL).

```bash
docker compose exec postgres psql -U berrydisco -d berrydisco \
  -c "select id, device_id, platform, created_at, last_used_at from refresh_tokens where revoked_at is null order by last_used_at desc;" \
  -c "update refresh_tokens set revoked_at = now() where revoked_at is null;"
```

Prefer the client's "sign out other devices" when it exists; the SQL also covers a device that is
offline and cannot be told to log out.
**Verify** — the next refresh from any client returns `401 invalid_token`.

## 9. TLS certificate failure

**Symptom** — clients cannot connect, browsers warn, `curl` reports an expired or untrusted
certificate. **Blast radius** — connectivity only; nothing is lost.

```bash
docker compose ps caddy; docker compose logs --tail=100 caddy | grep -i -E 'acme|tls|certificate|error'
docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile
docker compose exec caddy cat /data/caddy/pki/authorities/local/root.crt > berrydisco-root.crt  # tls internal only
dig +short music.example.com                                         # a stale AAAA is the classic cause
curl -sSI http://music.example.com/.well-known/acme-challenge/probe   # must reach Caddy, not another server
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

**Editing `deploy/Caddyfile` needs a recreate, not a restart.** Compose bind-mounts the file into the
container, so an editor that writes a new inode (vim, VS Code, `sed -i`, most others) leaves the
container reading the old one: `docker compose exec caddy caddy reload` and `docker compose restart
caddy` both keep serving the previous config, silently, and `caddy validate` validates the stale file
too. Measured on this host (2026-12-07): after rewriting the file, `restart` kept the previous parse
error. Use `docker compose up -d --force-recreate caddy`, and confirm with
`docker compose exec caddy caddy adapt --config /etc/caddy/Caddyfile | head -c 200`.

A restart loop whose log says `wrong argument count or unexpected line ending after 'email'` is a
Caddyfile syntax error, not a TLS or DNS problem: an environment placeholder expanded to nothing.
The shipped file avoids that by giving `tls` a default (`{$CADDY_TLS:internal}`); if you add a global
`email`, give it a literal address.

Causes: DNS points elsewhere, port 80/443 blocked or taken, an ACME rate limit after repeated failures
(5 failed validations per hour), or `caddy_data` recreated so re-issuing got throttled. To debug
validation without burning quota, add `acme_ca https://acme-staging-v02.api.letsencrypt.org/directory`,
fix the cause, remove it.
**Verify** — `curl -o /dev/null -w '%{http_code} %{ssl_verify_result}\n' https://…/api/v1/health` gives
`200 0`. Renewal is silent until it fails, so check the expiry date quarterly; `down -v` destroys
`caddy_data` and forces re-issue.

## 10. Postgres will not start after a power loss

**Symptom** — `postgres` restarts in a loop, `api` waits on `service_healthy`, nothing is served.
**Blast radius** — everything. The one procedure where a wrong move costs the index (not the audio,
which lives in `data/library`).

```bash
docker compose logs --tail=80 postgres
docker compose exec postgres pg_controldata /var/lib/postgresql/data/pgdata | head -20   # if it runs
docker compose down
sudo cp -a /var/lib/docker/volumes/berrydisco_pgdata /var/lib/docker/volumes/berrydisco_pgdata.broken
docker run --rm -v berrydisco_pgdata:/var/lib/postgresql/data postgres:16.9-alpine pg_controldata /var/lib/postgresql/data/pgdata
# last resort, only with a dump in hand: docker volume rm berrydisco_pgdata && docker compose up -d postgres
```

`database system was not properly shut down; automatic recovery in progress` is normal — let it finish;
500 MB replays WAL in seconds. `could not locate a valid checkpoint record` or `invalid magic number`
means the directory is damaged: restore the newest dump ([`DEPLOYMENT.md`](DEPLOYMENT.md) §8.3). With no
dump, start empty, let the API migrate, rescan — you lose play history and edits, not the music.
Last-chance extraction: `postgres --single -D /var/lib/postgresql/data/pgdata berrydisco`, then
`copy (select …) to stdout`.
**Verify** — `select count(*) from tracks;` is plausible, readiness `200`. A UPS is cheaper than this.

## 11. Worker crash loop

**Symptom** — `docker compose ps` shows `worker` restarting every few seconds; imports never start.
**Blast radius** — imports, scans, derivatives; streaming and browsing unaffected.

```bash
docker compose ps worker
docker inspect --format '{{.State.ExitCode}} oom={{.State.OOMKilled}} {{.State.Error}}' berrydisco-worker-1
docker compose logs --tail=60 worker
docker compose up -d worker && docker compose logs -f --tail=20 worker
```

Exit `137` with `oom=true` → memory limit too low for the job. Exit `1` mentioning `schema` → the worker
image is older than the database: run the API of the same tag or roll both back
([`DEPLOYMENT.md`](DEPLOYMENT.md) §8). Exit `1` with `EACCES` → `./data` ownership. Silent rapid
restarts → check `dmesg` for the OOM killer.
**Verify** — the worker stays up 5 minutes and one import completes; capture the exit code and first 20
log lines before restarting, they are the whole report.

## 12. High memory

**Symptom** — the host swaps or the OOM killer fires; `docker stats` shows a service growing.
**Blast radius** — everything, if the OOM killer picks Postgres.

```bash
docker stats --no-stream
docker compose exec postgres psql -U berrydisco -c "select pid, state, now()-query_start as age, left(query,60) from pg_stat_activity order by age desc nulls last limit 10;"
docker compose exec api node -p "require('v8').getHeapStatistics().heap_size_limit/1e6"
docker compose restart api                              # mitigation for a suspected Node leak
```

Expected on a 2 GB host: `postgres` 200–350 MB (`shared_buffers=256MB`), `api` 90–150 MB, `worker`
120–300 MB plus any transcode. Growth without load means a leak in a long-lived list query — restart,
then report with the log bundle. Stuck query: `select pg_terminate_backend(<pid>);`. To cap Node instead
of the host, add `NODE_OPTIONS=--max-old-space-size=384` to that service.
**Verify** — `docker stats --no-stream` stable over 10 minutes, readiness green. The compose limits are a
budget; keep their sum below host RAM.

## 13. Corrupted FLAC (or any unreadable file)

**Symptom** — playback fails from every client, or the worker logs `import.failed` with `parse_failed`.
**Blast radius** — one track; a rescan does not fix bytes.

```bash
docker compose exec worker sh -c 'ffprobe -v error -show_format -show_streams /data/library/...flac'
docker compose exec worker sh -c 'flac -t /data/library/...flac'
```

ffmpeg/flac are guaranteed in the worker image only from M4; before that use a throwaway container with
the tree mounted read-only (`docker run --rm -v "$PWD/data:/data:ro" linuxserver/ffmpeg …`). Unreadable →
restore the file (§7). Readable with wrong tags → `PATCH /api/v1/tracks/{id}`. Re-encoding to "repair"
changes the `sha256`, so it is delete-then-import (§5), never an in-place overwrite that leaves the old
row's hash claiming the same audio.
**Verify** — `Range: bytes=0-4095` returns `206` with the expected length and 30 s of playback completes.

## 14. Emergency read-only mode

**Symptom** — the server must stop mutating now: failing disk, suspicious import, an integrity check you
do not want racing a scan. **Blast radius** — everything that writes; playback keeps working.

```bash
docker compose stop worker                 # imports, scans, derivatives, GC stop; api/postgres stay up
# to refuse writes at the edge too, add to the Caddyfile and reload (no restart):
#   @writes path /api/v1/uploads/* /api/v1/imports /api/v1/playback/events
#   respond @writes "maintenance" 503
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

**Verify** — a `Range` stream returns `206`, an upload returns `503`, readiness still returns `200`: it
checks that the queue is *reachable*, not that a worker is consuming it (deliberate). To leave the mode,
`docker compose up -d worker`, remove the `respond` block and reload; stale `inbox/` and orphaned
`derived/` files are reaped by the next `library.gc`.

## Safe commands

Live — bounded cost, no schema or data-shape change: `docker compose logs|ps|stats`; `pg_dump -Fc`
(consistent MVCC snapshot, brief extra I/O); `psql` `SELECT` and `EXPLAIN` (never `ANALYZE` on writes);
`restic backup|check|snapshots`; `docker compose restart worker` (imports pause, streams continue);
`docker compose pull` (nothing changes until `up -d`); copying files into `data/library` (invisible until
a scan); `curl /health`, `/health/ready`, `/metrics`.

Downtime — stop `api` (and usually `worker`) first, and take a dump: `up -d` with a new `BERRYDISCO_TAG`
(migrations run at boot; never two versions live); `pg_restore` over the live database; `chown -R` or
`chmod -R` on `data` (mid-import changes leave half-owned files); `VACUUM FULL`, `REINDEX`, `pg_resetwal`,
`pg_upgrade`; changing `JWT_SECRET` (not downtime, but every client is signed out at once);
`docker compose down -v` (destroys `pgdata` — confirm the host first).

## Escalation

BerryDisco has **one maintainer**: no on-call, no SLA, no paid support. Be honest about that before
putting a library you cannot re-rip behind it.

Bugs and questions go to the repository issue tracker with the exported log bundle, the exact version
from `docker compose ps` or the client's About panel, and what you ran; expect a few business days.
Data-loss bugs (wrong file deleted, migration that drops rows) go to the same place with the dump and the
`restic snapshots` list, and jump the queue. Security reports: **the private channel is not published
yet** — `SECURITY.md` is planned but absent, so open a draft security advisory rather than a public issue;
that is a known gap, not a policy. Not supported: debugging your NAS's SMB mount
([`DEPLOYMENT.md`](DEPLOYMENT.md) §6 and §11 exist for that).

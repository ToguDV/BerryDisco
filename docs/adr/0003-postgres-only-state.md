# 0003 — Postgres as the only stateful service

- **Status:** Accepted
- **Date:** 2026-12-05
- **Affects:** `packages/db`, `apps/api`, `apps/worker`, `deploy/`
- **Amended by:** [0031](0031-soulseek-acquisition.md) (2026-12-31) — the opt-in Soulseek
  acquisition companion (slskd) keeps its own transfer/config SQLite file under
  `data/soulseek/slskd`, treated as a disposable cache; all product state (download records,
  uploads, imports, library) stays in Postgres.

## Context

The server needs: relational metadata (artists/albums/tracks), full-text search, JSONB for smart
collection rules, job scheduling with retries, session/refresh-token storage, and later vector
search for recommendations. Self-hosters must be able to run this on a NAS or a Raspberry Pi
with one command. Every extra stateful service is another thing to back up, monitor and
explain in the install guide.

An embedded database (SQLite) would be the lightest possible answer. Navidrome proves SQLite is
sufficient for a music library at this scale.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. PostgreSQL 16 for everything, including the job queue (pg-boss)** | One service; FTS (`tsvector`+`pg_trgm`), JSONB, pgvector later; concurrent api+worker without writer-lock contention; standard backup story | ~150–250 MB RSS baseline; more than SQLite on a 1 GB box |
| B. SQLite + a single process | Minimal footprint; zero network; trivial backup (one file) | One writer at a time — api and worker fighting over writes is exactly the shape of this workload; no concurrent streaming + import; FTS5 lacks `unaccent`/trigram parity; pgvector unavailable for M4 |
| C. Postgres + Redis (BullMQ) | Battle-tested queue; delayed jobs, rate limits, dashboards | A second service, second backup, second failure mode — for a queue that handles a handful of jobs per minute |
| D. MongoDB | Flexible metadata documents | Loses relational integrity where it matters (albums ↔ tracks), weaker SQL aggregates for stats |
| E. Postgres + S3/MinIO for audio | Scale-out storage, range requests from object store | Requires a bucket, credentials, and a second container; the files are already on the user's disk |

## Decision

**PostgreSQL 16 is the only stateful service. `pg-boss` provides job queues on the same
database.** Audio bytes live on a bind-mounted filesystem — never in the database, never in a
blob store.

The data volumes in play (≤10⁵ tracks, ≤10⁶ play events for a heavy user) are far below the
point where SQLite's simplicity would beat Postgres's concurrency and search features. And the
M4 recommendation work wants `pgvector`, which has no credible SQLite equivalent.

## Consequences

**Positive**
- One `docker volume` for the DB + one bind mount for media = a backup story a non-expert can
  execute (`pg_dump` + `restic`).
- Jobs, sessions, and library rows are transactionally consistent: an import that writes a track
  and enqueues a derivative job commits atomically.
- `pg_trgm` + `unaccent` + generated `tsvector` gives decent search with zero extra infra.

**Negative / accepted costs**
- Higher idle memory than SQLite; documented minimum is 1 GB RAM with a note that 2 GB is
  comfortable. A 512 MB Pi Zero is out of scope.
- `pg-boss` polls by default (`pollingInterval` 2 s), so job latency is up to ~2 s. Acceptable:
  imports are already multi-second. Use `NOTIFY`-based polling if it ever matters.
- Postgres major-version upgrades require `pg_upgrade` or dump/restore. Mitigated by pinning
  the image and documenting the upgrade path in `docs/ops/DEPLOYMENT.md`.

**Follow-up**
- Set `shared_buffers`, `work_mem` in compose defaults sized for 1–2 GB hosts.
- Enable `pg_trgm`, `unaccent`, and `vector` (M4) via an init migration.
- Advisory lock (`pg_advisory_lock`) around migrations at boot so api and worker cannot race.

## Revisit if

BerryDisco is ever ported to run on ≤256 MB devices, or the library exceeds ~10⁶ tracks and
search latency degrades (then: dedicated search engine, still without adding Redis).

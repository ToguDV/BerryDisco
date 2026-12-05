# 0011 — Observability and backups

- **Status:** Accepted
- **Date:** 2026-12-05
- **Affects:** `apps/api`, `apps/worker`, `deploy/`

## Context

The operator and the maintainer are the same person. When something breaks on a NAS in another
room, the available debugging surface is: container logs, a health endpoint, and whatever the
client shows. Adding a metrics stack (Prometheus + Grafana + Loki) to a product that must be
installed with one compose file trades a real benefit for a real cost: three more containers,
more RAM, more upgrade paths on a 1 GB box.

Backups are the other half of operability. The failure that actually happens to self-hosters is
a dead SD card, not a sophisticated attack.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Structured logs + readiness probes + documented `pg_dump`/restic backups; `/metrics` opt-in** | Near-zero footprint; debuggable with `docker compose logs`; operator keeps their own backup tooling | No historical dashboards, no alerting; requires discipline to read logs |
| B. Full LGTM stack bundled | Dashboards, alerting, log search | 400–800 MB extra RAM, three more services to patch, contradicts ADR-0003 |
| C. Hosted observability (Sentry/Grafana Cloud) | Great UX, alerting for free tier | Phone-home in a self-hosted product; requires an account and outbound traffic by default |
| D. No health endpoints, no logs beyond stdout defaults | Zero effort | Undebuggable; Docker cannot restart intelligently; clients cannot show "server unhealthy" |

## Decision

**Tiered observability: structured logs and probes always; metrics opt-in; no telemetry ever
without explicit consent.**

1. **Logs**: pino JSON to stdout, one line per event, with `requestId`, `userId` (one user, so
   it is a constant — but it makes the schema honest), `route`, `statusCode`, `durationMs`, and
   for jobs `jobId`, `queue`, `attempt`. Levels: `info` for state transitions, `warn` for
   recoverable anomalies, `error` for failures needing action, `debug` off by default and
   enabled with `LOG_LEVEL=debug`. Rotation is the container runtime's job (`json-file` with
   `max-size=10m`, `max-file=3`), documented in compose.
2. **Probes**: `/health` (process up, no dependencies) and `/health/ready` (DB query, pg-boss
   reachable, data dir writable, schema version compatible). The worker exposes liveness via a
   heartbeat row, because a worker with a dead connection looks alive from the outside.
3. **Metrics**: `METRICS_ENABLED=false` by default. When enabled, `/metrics` exposes a small
   Prometheus set (HTTP histogram, import counters, queue depth, library size, disk free).
   Never exposed without auth on a public listener — Caddy config in `docs/ops/DEPLOYMENT.md`
   restricts it to the private network.
4. **Backups**: `pg_dump -Fc` daily + `restic` snapshot of `data/library` (and `.env` in the
   repo's own encrypted store, not in the library). `derived/` and `inbox/` are excluded — both
   are reconstructible. A restore drill is part of the release checklist, because an untested
   backup is a rumour.

## Consequences

**Positive**
- The default install footprint stays at three containers.
- A single `X-Request-Id` follows a request from client → api → job → worker in `docker logs`.
- Backup instructions fit on one page and can be automated with a two-line cron job.

**Negative / accepted costs**
- No historical graphs out of the box. Operators who want them can scrape `/metrics`.
- Log-based debugging assumes the operator can read JSON lines; `pnpm logs:pretty` and the
  client's "export log bundle" action soften this.
- `pg_dump` on a large library is slow-ish (minutes). Documented: run it at night, use
  `-Z6`, and note that the audio itself is not in the dump.

**Follow-up**
- Correlate job logs with the originating request by storing `requestId` in the job payload.
- Never log passwords, tokens, or full filesystem paths above `debug`; hash the IP at `info`.
- Optional Sentry/GlitchTip integration documented but off, behind `CRASH_REPORTING_URL`.

## Revisit if

The product grows a second user or an operator-facing dashboard requirement (then ship an
optional `compose.observability.yml` overlay rather than bundling it), or a hosted offering
appears (then metrics become mandatory and centralised).

# 0004 — Single-user authentication

- **Status:** Accepted
- **Date:** 2026-12-05
- **Affects:** `apps/api/src/routes/auth`, `apps/api/src/plugins/auth`, clients' secure storage

## Context

The product is explicitly single-user, but the server is exposed to a network — often the
public internet behind Caddy, sometimes a LAN, sometimes a Tailscale tailnet. "Single user"
must therefore mean *one account, strongly protected*, not *no authentication*.

Two clients authenticate: a long-lived desktop app and a phone that may be offline for days.
Tokens must survive restarts, and a lost phone must be revocable from the desktop. There is no
signup UI, no email delivery, no password reset by email, no OAuth provider to configure.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Email + password (Argon2id) → short JWT access + opaque rotating refresh token in Postgres** | Works offline-tolerant; revocable per device; no third-party service; refresh tokens are opaque so revocation is instant | Must implement rotation/reuse detection; two token types to explain |
| B. Long-lived API key only | Dead simple; great for scripts | No expiry, no rotation, one secret in every client; leaked key = permanent access; no device list |
| C. JWT only, long TTL | Stateless, trivial | Cannot revoke without a denylist; a stolen laptop stays valid for days |
| D. OIDC / Authelia / Authentik | Real SSO, MFA for free | Adds a service to every install; contradicts "one compose file"; overkill for one account |
| E. Session cookies (HttpOnly) | Best browser story, no token storage | Native clients (Flutter, Electron main) have no cookie jar; CSRF handling needed anyway |
| F. Supabase Auth / Clerk | Zero auth code | Cloud dependency in a self-hosted product; pricing/telemetry friction |

## Decision

**One user account, created from env on first boot (`ADMIN_EMAIL`, `ADMIN_PASSWORD`), hashed
with Argon2id. Clients log in and receive a 15-minute JWT access token (HS256, `jose`) plus a
30-day opaque refresh token, stored server-side as a SHA-256 hash and rotated on every use.**

Concretely:

- Access token: JWT `{sub, sid, jti, iat, exp, aud:"berrydisco-client"}`; never stored on disk in
  the renderer, held in memory.
- Refresh token: 32 random bytes, base64url; DB row `refresh_tokens(id, user_id, token_hash,
  device_id, platform, user_agent, expires_at, revoked_at, rotated_from)`. Reuse of a rotated
  token revokes the whole family (theft detection).
- `POST /auth/logout` revokes the presented refresh token (and optionally the device).
- Every refresh failure — unknown, expired, revoked, reused — answers `401 invalid_grant`,
  deliberately indistinguishable. A distinct "reuse detected" code would confirm to whoever
  replayed a stolen token that detection fired, and clients do not need the distinction: on any
  refresh 401 they wipe tokens and return to login ([SECURITY](../SECURITY.md) §5). Reuse still
  revokes the whole family and emits `auth.refresh.reuse_detected` in the server log.
- Optional TOTP second factor is designed for but not implemented in the MVP; the UI shows a
  disabled "two-factor" row so it does not later look bolted on.
- Rate limiting: 5 failed logins per 15 min per IP + per account, constant-time compare, generic
  error message (`invalid_credentials`) that never reveals whether the account exists.
- Signup endpoint does not exist. If a second account is ever needed, that is a new ADR.

## Amendment 2026-12-06 — the upload rate limit

Accepted, and narrower than the decision above: it changes one number in the rate-limit bullet,
not the authentication model.

`POST /uploads` was limited to 60 sessions per hour **per account**. In a single-user service that
is the wrong instrument. The account is the owner's, the owner is the person importing, and the
owner cannot abuse themselves; what the limit actually did was refuse a real library. Measured on
the developer instance: a 1,039-file folder produced 282 `429` responses, the first at file 35
(the shared 600/min read bucket, drained by chunk `PUT`s and UI polling), and the hard wall at file
61 (the hourly session bucket, with `Retry-After` advertising 43 minutes). 60 files imported, 979
never left the disk, and the client turned each refusal into a permanent per-file failure.

| Surface | Limit | Window | Key | Why this and not less |
| --- | --- | --- | --- | --- |
| `POST /uploads` | 3600 | 1 h | account | only a retry loop creates sessions this fast |
| Open upload sessions | 64 | at once | account | bounds staged bytes in the inbox, which is the one thing an upload can grow without limit |
| Chunk `PUT` | 1200 | 1 h | upload session | unchanged; a retry loop on one file |
| `GET /imports/{id}` | 600 | 1 h | import job | a poll loop on one job; enough for the 10-minute import budget at 1 s |

Disk is bounded independently and already was: `limits.maxUploadBytes` per file,
`assertFreeSpace()` before a session is created, and `library.gc` for staged directories whose
session expired. Authentication and exposure are untouched — an unauthenticated caller still gets
`401` before any bucket is consulted, so these numbers do not protect a login, they protect the
inbox.

Chunk `PUT`s and import polls also stop consuming the shared 600/min read window. That window
exists to stop a runaway UI poll loop, not to meter a transfer the user asked for; a library import
is thousands of such requests, and charging them to it starved the reads the interface needs to
repaint. Browse, search, stream and session creation still pay for it.

## Amendment 2026-12-14 — the enrichment bucket

The three opt-in enrichment routes (`POST /artists/{artistId}/enrich`,
`POST /albums/{albumId}/enrich`, `POST /tracks/{trackId}/enrich`) share one **10 requests per
60 s per-account** bucket. The 11th enabled call in the window answers `429 rate_limited` with a
positive integer `Retry-After` in 1–60 s. A server with `ENABLE_ENRICHMENT=false` checks the flag
before consuming that bucket, so every call answers `404 not_found` with
`details.reason: enrichment_disabled` and spends no quota. The outbound lookups remain serialized
at MusicBrainz's one request per second ([ADR-0024](0024-metadata-enrichment.md),
[SECURITY](../SECURITY.md) §6.6).

**Revisit if** the service stops being single-user (then a per-account quota is a product decision,
not a guard), or if `maxUploadBytes` grows enough that 64 open sessions can plausibly exhaust the
volume (then lower the cap or add a byte budget per account).

## Consequences

**Positive**
- Revocation is immediate and per-device; "sign out my old phone" is a real feature, not a
  nicety.
- No auth SaaS in a product whose entire premise is self-hosting.
- Tokens are opaque to the clients' storage layer: Electron keeps them in `safeStorage`,
  Android in the Keystore via `flutter_secure_storage`.

**Negative / accepted costs**
- Implementing rotation + reuse detection correctly is real work and must be tested
  (`docs/qa/TESTING.md` §4 has the required cases, including the race where two refreshes
  arrive concurrently).
- No password reset flow: recovery is `docker compose exec api node dist/cli.js reset-password`.
  Documented in the runbook.
- HS256 shared secret means horizontal scaling would require replicas to share `JWT_SECRET` —
  fine for one container, documented as a constraint.

**Follow-up**
- `JWT_SECRET` must be ≥32 bytes and is validated at boot; the server refuses to start with the
  example value.
- Clock skew tolerance ±60 s when verifying.
- Log `auth.login.failed` with IP, never with the submitted password or token.

## Revisit if

A hosted multi-tenant offering appears (then OIDC), or the user base expands beyond one person
per instance (then a `users`-centric redesign, which the schema already permits).

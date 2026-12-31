# BerryDisco

[![CI](https://github.com/ToguDV/BerryDisco/actions/workflows/ci.yml/badge.svg)](https://github.com/ToguDV/BerryDisco/actions/workflows/ci.yml)
[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE)

Self-hosted music server with a first-class desktop client. Your library, your server, your
files — but with the one thing Navidrome makes painful: **you can upload from the client**.

BerryDisco is a monorepo containing a Docker-deployable backend and one desktop client
([ADR-0023](docs/adr/0023-desktop-only-client.md)):

| Platform | Tech | Status |
| --- | --- | --- |
| Server (`apps/api`, `apps/worker`) | Fastify 5 · TypeScript · PostgreSQL · pg-boss | M1 implemented |
| Desktop (`apps/desktop`) | Electron · React 19 · Vite | M2 core flows plus the M3/M4 desktop surfaces |

Single-user product. Auth exists to protect the library over the network, not to model tenancy.

## Documentation first

This repository is intentionally **documentation-first**: the documents below are the contract,
and the backend plus the desktop client implement them. When the docs and the code disagree, one of
them is a bug — fix it in the same pull request.

| Read this | If you want to know |
| --- | --- |
| [`docs/product/PRODUCT_SPEC.md`](docs/product/PRODUCT_SPEC.md) | What BerryDisco is, who it is for, and what the MVP does *not* do |
| [`docs/product/ROADMAP.md`](docs/product/ROADMAP.md) | Milestones M0–M4 and their exit criteria |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System shape, monorepo layout, data model, request flows |
| [`docs/adr/`](docs/adr/README.md) | Every significant decision, with the alternatives that were rejected |
| [`docs/api/API.md`](docs/api/API.md) · [`openapi.yaml`](docs/api/openapi.yaml) | The HTTP contract (source of truth for the client) |
| [`design/DESIGN.md`](design/DESIGN.md) | UX principles, screen inventory, flows, states |
| [`design/DESIGN_SYSTEM.md`](design/DESIGN_SYSTEM.md) · [`tokens.json`](design/tokens.json) | Visual language of the desktop client |
| [`design/mockup.html`](design/mockup.html) | Afterglow interactive prototype — open it in any browser, no build step (the proposal artifact is [`design/redesign-v2.html`](design/redesign-v2.html)) |
| [`docs/qa/TESTING.md`](docs/qa/TESTING.md) | Test pyramid, contract tests, CI gates |
| [`docs/ops/DEPLOYMENT.md`](docs/ops/DEPLOYMENT.md) | Docker Compose, volumes, TLS, backups, upgrades |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Threat model and hardening checklist for an internet-exposed server |
| [`docs/GLOSSARY.md`](docs/GLOSSARY.md) | Domain vocabulary (library, blob, sidecar, smart collection…) |

Full index: [`docs/README.md`](docs/README.md).

## Viewing the Afterglow prototype

```bash
xdg-open design/mockup.html     # or just double-click it
```

Self-contained: no network, no build, no JS dependencies. Tokens are declared as CSS custom
properties in the same file, mirroring `design/tokens.json` v2.0.0 (Afterglow).

## Before contributing

Read [`AGENTS.md`](AGENTS.md) (humans and AI agents alike) and
[`CONTRIBUTING.md`](CONTRIBUTING.md). Report a vulnerability privately through the policy in
[`SECURITY.md`](SECURITY.md); everything else goes through the issue templates. The short version:

- Node 22+ · pnpm 11+ · Docker. One `pnpm install` at the root covers every workspace
- One PR = one concern. Docs and code move together.
- Any decision that is hard to reverse gets an ADR in `docs/adr/` **before** the code lands.

## What the backend delivers

A single-user backend in one Compose stack:

- **Auth:** Argon2id bootstrap account, 15-minute HS256 access tokens, opaque rotating refresh
  tokens with family revocation on reuse, `/auth/me`, per-IP/account login throttling.
- **Library:** cursor-paginated tracks, albums, artists and genres; tag edits; delete with an
  optional file removal; generated `search_doc` ready for M3.
- **Upload:** two-step resumable chunks (8 MiB), sha256 dedupe, per-file import jobs, single-shot
  multipart imports for scripts, and a worker that runs metadata limit preflight and then
  validates each assembled upload's audio stream with hardened ffmpeg (silently repairing damaged
  FLAC losslessly and failing unrecoverable or non-FLAC corruption as `file_damaged`, while
  infrastructure failures retry as `import_failed`; ADR-0025), parses tags, extracts covers, moves
  files into the canonical tree and indexes them transactionally.
- **Streaming:** original bytes with `Range`, `206`/`416`, `HEAD`, `ETag` and cover art.
- **Playlists:** manual playlists with a full-permutation reorder, smart playlists with a closed
  rule vocabulary evaluated as SQL, and seeded collections (Recently added, Needs review, Never
  played, Lossless).
- **Playback telemetry:** batched, idempotent play events deduped on `(deviceId, eventId)`.
- **Soulseek acquisition (opt-in, ADR-0031):** server-side search and download through an
  operator-run slskd companion (`SOULSEEK_ENABLED=false` by default, bundled `soulseek` compose
  profile or external, no shares), durable download queue with progress/cancel/retry, validation
  through the same import pipeline and a non-blocking suspected-lossy confirmation before
  indexing.
- **Metadata enrichment:** automatic background MusicBrainz lookups in the worker, cached in
  `metadata_enrichments` and shown beside tags, on by default and needing no configuration
  (`ENABLE_ENRICHMENT`, `ENRICHMENT_CONTACT` falling back to the project URL, ADR-0024, ADR-0026,
  ADR-0027), plus open Wikipedia/Wikidata biographies, aliases, genres, members, safe links,
  popularity and cached artist photos served by `GET /artists/{artistId}/image` (ADR-0028), with
  a strict-name Deezer fallback for facts, photos, album covers (`GET /albums/{albumId}/cover`)
  and popularity when MusicBrainz has no match or is unavailable (ADR-0029); the three POST
  routes remain as manual refresh. `ENABLE_ENRICHMENT=false` omits the capability and
  `features.externalEnrichment` is false while the routes answer 404; enabled routes share a
  10/min per-account bucket and outbound HTTPS is guarded and limited to 1 req/s per process.
  Never fetched in the import transaction and no Cover Art Archive image download.
- **Lyrics (ADR-0032):** on-demand lyrics from public keyless providers — LRCLIB primary
  (synced LRC + plain text) with lyrics.ovh as the plain-text fallback — cached per track in
  `track_lyrics` (1 req/s outbound limiter, 30-day `not_found` / 15-minute `unavailable` attempt
  windows) and shown in the desktop Now Playing overlay as a full scrolling lyric view with the
  active synced line highlighted, plus a one-line live subtitle under the track meta.
  `GET /tracks/{id}/lyrics` (cache read; a miss enqueues one job), `POST
  /tracks/{id}/lyrics/refresh`, capability `lyrics` + `features.lyrics`; `ENABLE_LYRICS=false`
  disables it all.
- **Ops:** Postgres-only state, pg-boss jobs, readiness probe, GC, `rescan`/`reset-password`/
  `revoke-sessions`/`unblock` CLI, Docker image, Caddy TLS profile and a backup script.

`PATCH /tracks` writes the edit into the file (atomic temp + fsync + read-back + rename, never
moving it) through a `tags.write` job: MP3 (ID3v2.3/2.4), FLAC (Vorbis comments) and non-fragmented
MP4/M4A. A container without a writer reports `tagWriteStatus: unsupported` rather than a silent
success ([ADR-0015](docs/adr/0015-tag-writeback.md)).

The desktop client implements the M2 core flows (connect, login, library, upload with resume,
player, playlists, smart rules, metadata review) plus the surfaces it ships from M3/M4: search,
stats, organise library, shuffle and repeat, cross-device resume, recommendations, auto-update,
smart playlists from patterns, capability- and feature-gated automatic metadata enrichment (MusicBrainz with a Deezer/Wikipedia fallback), and the opt-in Soulseek Downloads page (search, queue, confirmation, cancel, retry).
The API contract in [`docs/api/openapi.yaml`](docs/api/openapi.yaml) is additive-only within
`/api/v1` ([`docs/api/API.md`](docs/api/API.md) §12). The macOS and Windows installers ship
unsigned — signing and notarisation stay owner-deferred exceptions — and what is and is not
verifiable on a development host is in [`docs/qa/TESTING.md`](docs/qa/TESTING.md).

## Desktop client

```bash
pnpm dev:api          # or the Compose stack
pnpm dev:desktop      # Electron + Vite
pnpm build:desktop    # production bundles
pnpm --filter @berrydisco/desktop package:linux
```

Tokens are generated from `design/tokens.json` with `pnpm tokens`; the CSS/JSON artefacts are
committed. The main process owns tokens, refresh single-flight, resumable uploads and the loopback
media proxy; the renderer never receives an access or refresh token.

## Deploy

```bash
git clone https://github.com/ToguDV/BerryDisco.git && cd BerryDisco
cp .env.example deploy/.env
cd deploy
# Generate POSTGRES_PASSWORD, JWT_SECRET and ADMIN_PASSWORD into .env (DEPLOYMENT.md §2 has the
# exact sed lines). The server refuses to boot with the template values.
mkdir -p data/library data/derived data/inbox
sudo chown -R 1000:1000 data
docker compose --env-file .env up -d --build   # from a checkout
docker compose --env-file .env up -d           # or pull a released image (BERRYDISCO_TAG)
curl -fsS http://127.0.0.1:8080/api/v1/health
```

Full instructions, TLS and backups: [`docs/ops/DEPLOYMENT.md`](docs/ops/DEPLOYMENT.md).
`GET /health` is the unauthenticated liveness probe; `GET /health/ready` requires a Bearer token.

## Develop

```bash
pnpm install
pnpm dev:desktop                 # DB + migrations + API + worker, then Electron + Vite
pnpm dev:stack                   # backend only, prints the local URL
pnpm dev:stop                    # stops the API and worker that dev:desktop started
pnpm verify                      # docs + contract (check + lint) + typecheck + lint + audit + tests, then the artefact diffs
pnpm build                       # bundles dist/{server,worker,cli}.js
```

The `dev:*` commands above are idempotent: they reuse a running Postgres, API or worker, apply
pending migrations, and leave the backend detached so closing the desktop client does not stop
imports. The granular commands stay available when you want watch mode in your own terminal:
`pnpm test:db`, `pnpm dev:api`, `pnpm dev:worker`, `pnpm dev:desktop:renderer`.

`pnpm verify` is the whole JS/TS gate: `docs:check`, `contract:check`, `contract:lint`, `typecheck`,
`lint`, `audit:test`, `test:security`, `test`, then `contract:types` and `tokens` followed by
`git diff --exit-code` over the committed outputs, so a stale generated file or a broken doc link
fails locally as well as in CI. It is not the whole of CI, though: the image, desktop packaging
and release jobs ([`docs/ops/CI_CD.md`](docs/ops/CI_CD.md) §4) run only on GitHub, and the desktop
journeys are outside `verify`: `pnpm test:e2e:desktop` builds the app and runs them, while
`pnpm smoke:desktop` checks the packaged artefact.

Useful commands:

```bash
pnpm cli reset-password --email owner@example.com
pnpm cli revoke-sessions --all
pnpm cli rescan --path .
pnpm cli gc
```

The API and worker read `.env` via `dotenv`; integration tests use `TEST_DATABASE_URL`.
Fixtures under `test/fixtures/` are synthetic tones generated with ffmpeg.

## License

AGPL-3.0-only, for the whole repository (server, desktop client, packages, design tokens and docs).
Copyright (C) 2026 BerryDisco contributors. Full text: [`LICENSE`](LICENSE); rationale and the
rejected alternatives: [`docs/adr/0013-license.md`](docs/adr/0013-license.md).

A hosted fork must offer its source to the users of that instance (AGPL §13). That is the point.
If you run a modified BerryDisco for others, the changes stay open; if you run it for yourself,
nothing changes.

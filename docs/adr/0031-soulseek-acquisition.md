# 0031 — Soulseek acquisition through an opt-in slskd companion

- **Status:** Accepted
- **Date:** 2026-12-31
- **Area:** Media
- **Affects:** `packages/soulseek`, `packages/config`, `packages/contracts`, `packages/db`, `apps/api`,
  `apps/worker`, `apps/desktop`, `deploy/`, `docs/api/openapi.yaml`
- **Amends:** [0003](0003-postgres-only-state.md) (adds an opt-in companion whose SQLite state is a
  disposable transfer cache, never product state) and [0025](0025-import-integrity-repair.md) (the
  download path reuses the same worker validation and adds an advisory suspected-lossy check before
  import).

## Context

The acquisition loop still starts outside the library: a track that is not owned and not present
in the library has to be found and downloaded elsewhere, then uploaded. The owner asked for a
server-side Soulseek integration: search from the desktop client, pick a result, and have the
server download it, validate it with the same integrity rules as an upload, and only then add it
to the library.

BerryDisco must not implement the Soulseek peer-to-peer protocol itself (login, distributed
network, NAT traversal, resumable peer transfers), and must not embed a desktop GUI client. The
server is a single-user, self-hosted Node/Fastify/worker stack whose only stateful service is
Postgres (ADR-0003); adding a peer-to-peer daemon is a new runtime and process boundary, so it
needs an ADR. Soulseek peers are untrusted: remote file names, sizes and metadata are attacker
input, and a lossless container can carry audio transcoded from a lossy source.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Opt-in slskd companion (bundled compose profile or external URL)** | Headless daemon with a REST API, Docker image and no GUI; can run download-only with no shares; the API maps search responses and enqueues transfers cleanly; external slskd reachable by URL | Adds a ~512 MB companion when enabled; needs a Soulseek account; its transfer database is a second persistence store (treated as disposable cache) |
| B. Nicotine+ with a community REST plugin | Uses an existing Nicotine+ session | No official API; requires a GTK app and a third-party plugin pinned to internal interfaces; fragile across releases |
| C. Implement the Soulseek protocol in Node | No companion process | Large protocol surface, P2P connectivity/NAT/listen port, distributed network and transfer resume; far outside solo-maintainer scope (D6) |
| D. Share the library back to peers | Fewer leecher bans | Exposes the owner's library to anonymous peers; contradicts single-user privacy and needs a new security boundary |

## Decision

**Run slskd as an optional companion, talk to its REST API from the API and worker, keep all
product state in Postgres, and share nothing back to the network.** `SOULSEEK_ENABLED=false` by
default: while off, `/server/info` omits the `soulseek` capability, every `/soulseek/*` route
answers 404 `not_found` with `details.reason: soulseek_disabled` before spending quota, and the
worker neither creates the `soulseek.download` queue nor starts its sweep. Enabled, the operator
points `SOULSEEK_BASE_URL` at the bundled `slskd` compose profile (pinned image, no published
ports, no shared directories, API key auth) or at an external slskd, with `SOULSEEK_API_KEY`
required and sent as `X-API-Key`. Soulseek credentials belong to slskd only and live in
`deploy/.env`; BerryDisco never reads or logs them.

Search is asynchronous: the API starts a search with the client-chosen UUID, stores nothing, and
polls slskd; results are normalised defensively (extension allow-list, `MAX_UPLOAD_MB`, sanitised
display names, deterministic id and ordering, capped at 200). A download request names
`(searchId, resultId)`, and the server resolves the remote path from the companion's stored
search again rather than trusting a client-supplied path. `soulseek_downloads` is durable product
state (queued → downloading → validating → [awaiting_confirmation] → importing → succeeded, or
failed/cancelled); slskd's own SQLite file is a disposable cache, like the transcode cache.

A completed download is moved into `data/soulseek/staged`, validated with the same worker stages
as an upload (`detectAudio`, `preflightTrackLimits`, `ensureImportableAudio` with FLAC repair,
size match, dedupe by sha256) and then handed to the existing import pipeline as a synthetic
upload (`uploads` row + `import.upload` job), so indexing, tags, covers, enrichment and analysis
need no second path. A validation failure leaves no track and surfaces a stable error code on the
download record. A lossless file whose spectrum suggests a lossy source is **held for
confirmation** with an advisory warning; this heuristic never excludes automatically, and the
user either adds it anyway or discards it. It runs only on downloaded files, not on client
uploads.

## Consequences

**Positive**
- The acquisition loop stays inside the product, with one search page and one durable queue.
- Reusing `import.upload` means validation, FLAC repair, dedupe, metadata and enrichment are not
  duplicated; a rejected download cannot leave a library row or file.
- Default installs are unchanged: no new container, port, capability or outbound integration
  unless the operator enables it.
- slskd never sees `data/library`: its downloads/incomplete directories are isolated under
  `data/soulseek` and the worker moves each completed file out before validation.

**Negative / accepted costs**
- Enabling it adds ~512 MB of RAM and a second process to the stack, plus a Soulseek account.
- slskd keeps its own transfer/config database in `data/soulseek/slskd`; ADR-0003's "Postgres
  only" rule is narrowed to product state, and that tree is excluded from backup/restore.
- The suspected-lossy detector is heuristic (a naturally dark master can trip it) and costs one
  short ffmpeg decode per lossless download; it is advisory by design.
- There is no CI access to the real Soulseek network: tests use an injected fake companion and the
  live network check remains an owner-run manual step (TESTING §11.1).

**Follow-up work**
- Live search + download verification against the real network on the owner's host (registered
  in PRODUCT_SPEC §6.1 / TESTING §11.1).
- Optional port mapping for incoming peer connections is documented, not published by default.

## Revisit if

slskd's API changes incompatibly or the project is abandoned, the companion's memory footprint
makes the supported 2 GB host envelope unviable, or a second acquisition provider makes the
`Soulseek` surface general enough to warrant a shared acquisition interface.

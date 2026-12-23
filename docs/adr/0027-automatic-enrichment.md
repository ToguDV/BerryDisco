# 0027 — Automatic background metadata enrichment

- **Status:** Accepted
- **Amended:** 2026-12-22 by [ADR-0028](0028-artist-metadata-and-photos.md) — the same automatic
  artist lookup also fetches a Wikipedia biography and Wikimedia photo (plus aliases, genres,
  members and safe links) and the contract gains those optional fields; no new job or queue;
  and 2026-12-22 by [ADR-0029](0029-fallback-enrichment-providers.md) — the automatic lookup falls
  back to Deezer and Wikipedia/Wikidata when MusicBrainz has no match or is unavailable, still
  through the same `enrichment.fetch` job, guard and attempt windows.
- **Date:** 2026-12-22
- **Area:** Domain/API
- **Affects:** `packages/enrichment`, `packages/db`, `packages/config`, `apps/api`, `apps/worker`,
  `apps/desktop`, `deploy/Dockerfile`, `docs/SECURITY.md`, `docs/api/openapi.yaml`,
  `docs/api/API.md`, `docs/ARCHITECTURE.md`, `docs/ops/DEPLOYMENT.md`,
  `docs/ops/OBSERVABILITY.md`, `docs/product/PRODUCT_SPEC.md`, `docs/product/ROADMAP.md`
- **Amends:** [ADR-0024](0024-metadata-enrichment.md) — the cached, display-only MusicBrainz
  lookup stands; it is no longer only an explicit per-entity action.
  [ADR-0026](0026-enrichment-default-on.md) — the default-on flag and project contact stand; the
  library no longer stays unenriched until the user clicks.
  [ADR-0006](0006-metadata-and-classification.md) — the "never automatic" clause is superseded:
  outbound lookups now run automatically in the background, still never during the import
  transaction and never modifying files or tags.

## Context

[ADR-0026](0026-enrichment-default-on.md) made enrichment on by default, but a fresh or existing
library still showed an empty Metadata panel until the owner clicked "Fetch from MusicBrainz" on
every artist, album and track. The owner asked for enrichment to be automatic: the background
worker fills the cache with no user action and no required configuration. The earlier
objections to automatic lookups (an outbound dependency in the import path, unbounded traffic,
silent disclosure) are addressed by keeping the strict outbound guard, the 1 req/s limiter, the
cache and the attempts table, while the import transaction stays offline.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. Keep explicit per-entity only | No outbound request without a click | Every entity needs manual clicks; the owner's new decision is the opposite |
| B. Fetch synchronously during import | Metadata available immediately | Import depends on MusicBrainz availability and its 1 req/s limit; one outbound call per file in the import transaction; contradicts ADR-0006's offline import |
| C. pg-boss background backfill sweep | Imports stay offline; idle work is rate-limited and cached; retries are durable; existing libraries backfill at worker boot and GC | Outbound lookups happen without an explicit click; one more queue and attempt table; per-process limiter is not shared with the API process |
| D. Timer inside each request handler | No queue | Outbound work on the request path, no durability, duplicates across processes |

## Decision

**Option C: the worker automatically backfills `metadata_enrichments` through the
`enrichment.fetch` pg-boss queue while `ENABLE_ENRICHMENT=true` (the default).**

1. **Always on by default, no configuration.** `ENABLE_ENRICHMENT` keeps its `true` default and
   `ENRICHMENT_CONTACT` keeps its `DEFAULT_ENRICHMENT_CONTACT` fallback, so a stock install
   needs no `.env` edit. With `ENABLE_ENRICHMENT=false`, `enrichment.fetch` is not created,
   registered, swept or enqueued; `/server/info` omits `enrichment.musicbrainz` and reports
   `features.externalEnrichment: false`.
2. **The guarded client is shared, not duplicated.** The outbound client, MusicBrainz mappers,
   Lucene escaping, rate limiter and repository helpers move to the workspace package
   `packages/enrichment`, used by both the API and the worker. Every request still travels
   through `createSafeEnrichmentHttpClient()` under [SECURITY](../SECURITY.md) §6.6: HTTPS only,
   exact host allow-list, public-IP DNS check on every hop, at most two revalidated redirects,
   5 s timeout, 10 MiB cap, per-process 1 request/second serialized limiter and
   `BerryDisco/<version> (<contact>)` User-Agent. Only stored names leave the server (artist
   name; album title and credited artist; track title and credited artist, no album title). No
   Cover Art Archive image is downloaded.
3. **Background job and sweep.** `QUEUES.enrichmentFetch = 'enrichment.fetch'` runs at
   `batchSize: 1` and is sent at priority `-1`. A job payload is
   `{ entityType: 'artist' | 'album' | 'track', entityId }`; the handler loads the stored source,
   performs the lookup and calls `storeEnrichmentIfEntityExists()` (entity row locked
   `FOR KEY SHARE`, no orphan write), then deletes any attempt row. A missing entity finishes
   quietly; a cached entity is skipped. The sweep `enqueueMissingEnrichments()` pages by id in
   deterministic `artist` → `album` → `track`, ascending-id order, bounded at 500 per page and
   10,000 per run, with an hour-long `singletonKey` throttle per entity so repeated sweeps do not
   pile duplicate jobs. It runs at worker boot, after every `import.upload` and `import.scan`
   finishes, after `library.gc`, and on a 15-minute retry timer (attempt windows make it a no-op when nothing is due).
4. **Failed lookups are persisted.** Additive migration `0011_metadata_enrichment_attempts.sql`
   creates `metadata_enrichment_attempts` keyed `(entity_type, entity_id)` with
   `outcome in ('not_found', 'unavailable')` and `attempted_at`. No match records `not_found`
   and completes (no pg-boss retry); an unavailable upstream records `unavailable` and throws so
   pg-boss retries with its backoff. The sweep skips an entity with a fresh attempt: 30 days for
   `not_found`, 15 minutes for `unavailable`; a success skips forever. Missed success attempts clear
   the row. API track/album deletes, rescan removals and `library.gc` clear both cache and
   attempt rows for deleted entities.
5. **API routes become explicit refresh.** `POST /artists/{artistId}/enrich`,
   `POST /albums/{albumId}/enrich` and `POST /tracks/{trackId}/enrich` keep their contract,
   shared 10/min per-account bucket, 404/503 mapping and manual semantics; they are now the
   manual refresh on an automatic system (and update attempts like the worker). Detail reads
   keep the nullable `enrichment` object; lists omit it. The cache stays display-only and never
   modifies files or tags.
6. **Desktop needs no action.** `EnrichmentPanel` no longer shows a "Fetch from MusicBrainz"
   button when facts are absent; it shows a compact loading state and keeps
   "Refresh from MusicBrainz" only when facts exist. Artist, Album and Track detail queries
   poll every 5 s while `enrichment` is null and `canEnrichMetadata(session?.serverInfo)` is
   true, for at most a 60 s window per detail view (reset on remount/entity change), stopping
   once facts arrive. Capability and `features.externalEnrichment` still gate the Metadata
   section.

The trade-off accepted: **automatic outbound lookups now happen without an explicit click.**
They remain strictly guarded (§6.6), serialized at 1 req/s per process, rate-limited on the API
routes, cached, display-only, never modifying files or tags, and never downloading Cover Art
Archive images. The per-process limiter means an API manual refresh and the worker can each
issue 1 req/s at the same moment (2 req/s combined in the worst case); this is accepted for the
supported single-API/single-worker compose topology (ADR-0003, ADR-0004), and a cross-process
limiter is a revisit condition below rather than a new stateful service.

## Consequences

**Positive**

- Existing libraries backfill at worker boot or GC and new files are enriched shortly after
  import, with no configuration and no clicks.
- One shared guard/mapper/repository package keeps API and worker from drifting.
- Attempt rows prevent repeated sweeps from hammering MusicBrainz for no-match or unavailable
  entities; imports stay offline.
- `ENABLE_ENRICHMENT=false` remains a complete kill switch.

**Negative / accepted costs**

- Stored library names are disclosed to MusicBrainz without an explicit user click.
- One more queue, one additive table and a sweep triggered on boot/import/scan/GC.
- The API and worker each serialize at 1 req/s but do not share one cross-process limiter; a
  manual refresh can overlap a worker lookup (≤2 req/s combined). Accepted for the single
  API/worker compose topology; multi-process deployments must add coordination first.
- A no-match entity's Metadata section shows its compact loading state for at most the 60 s
  poll window while the detail screen stays open because the client has no "no match" signal in
  the contract.

## Revisit if

MusicBrainz changes its API, rate limit or User-Agent policy; cross-process rate coordination is
required for a multi-process worker or multiple API replicas; or the product wants a visible "enriched
automatically" disclosure beyond the capability gate.

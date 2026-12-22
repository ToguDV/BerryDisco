# 0024 — External metadata enrichment with MusicBrainz

- **Status:** Accepted
- **Amended:** 2026-12-22 by [ADR-0026](0026-enrichment-default-on.md) — enrichment is enabled by
  default (`ENABLE_ENRICHMENT=true`) with `ENRICHMENT_CONTACT` falling back to the project URL;
  2026-12-22 by [ADR-0027](0027-automatic-enrichment.md) — lookups now also run automatically
  in the background worker; and 2026-12-22 by [ADR-0028](0028-artist-metadata-and-photos.md) —
  artist biographies, photos, aliases, genres, members and safe links, plus album/track genres
  and album links, through MusicBrainz relationships and English Wikipedia/Wikimedia; and
  2026-12-22 by [ADR-0029](0029-fallback-enrichment-providers.md) — when MusicBrainz has no match
  or is unavailable, Deezer supplies fallback facts, artist photos, album covers and popularity
  and Wikipedia/Wikidata (English and Spanish) supplies biographies. The three routes remain as
  manual refresh and the original decision below records the 2026-12-14 explicit-only default-off
  state.
- **Date:** 2026-12-14
- **Area:** Domain/API
- **Affects:** `docs/api/openapi.yaml`, `docs/api/API.md`, `packages/contracts`, `packages/db`,
  `packages/config`, `apps/api`, `apps/desktop`

## Context

[ADR-0006](0006-metadata-and-classification.md) makes the file's tags the authoritative metadata
for the library, with filename heuristics and `metadata_confidence` making missing or weak tags
visible in the "Needs review" collection. That decision does not fetch facts from the network:
external enrichment is opt-in, never automatic, and strictly outbound. [SECURITY](../SECURITY.md)
§6.6 already fixes the outbound controls and the default `ENABLE_ENRICHMENT=false`, but no server
advertises `enrichment.musicbrainz` and no table stores fetched facts.

The gap matters most for badly tagged files: a user can inspect an artist, album or track and
want to confirm its release year, type, area, ISRCs or tags without leaving the desktop app.
Doing that automatically during import would add a network dependency and MusicBrainz's
one-request-per-second limit to every upload, contradict ADR-0006, and send library metadata
without a user action. The feature therefore has to be an explicit, per-entity lookup whose
result is cached locally and whose absence is visible in the contract.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. Automatic enrichment during import | No user action; every row gets facts | Contradicts ADR-0006; the import path depends on MusicBrainz availability and its 1 req/s limit; sends library strings without an explicit action; failed lookups become import failures or noisy warnings |
| B. Third-party service as the source of truth | Canonical identifiers and metadata | Conflicts with the server-authoritative model and tag-first library; availability and rate limits decide whether a track can be displayed; merging external edits overwrites the user's own tags; privacy leak by default |
| C. Store enrichment only in audio tags | Portable with the file | Rewrites user files outside the tag-writeback action (ADR-0015); only MP3, FLAC and M4A can be tagged; loses the MusicBrainz id, payload and fetch time; corrupts or flattens tags in unsupported containers |
| D. Explicit per-entity MusicBrainz lookup, cached in Postgres, gated by a capability | User controls disclosure per entity; offline after first fetch; no import dependency; cached facts can be shown beside stored tags without being written to them | New table and endpoints; network and MusicBrainz availability affect the explicit action; cached facts can become stale until the user refreshes |

## Decision

**Option D: opt-in external metadata enrichment from MusicBrainz, off by default.** Enrichment
never runs during import and never runs on a timer. It is available only when the server runs
with `ENABLE_ENRICHMENT=true` and a non-empty `ENRICHMENT_CONTACT`; with the flag off
(`ENABLE_ENRICHMENT=false`, the default) the capability is absent, the required boolean
`features.externalEnrichment` is `false`, and the three enrich endpoints answer `404 not_found`
with `details.reason: enrichment_disabled`.

The rules that come with it:

1. **Explicit per-entity action.** Only a user action on one entity starts a lookup:
   `POST /artists/{artistId}/enrich`, `POST /albums/{albumId}/enrich` and
   `POST /tracks/{trackId}/enrich`. Each request sends only the already-stored names of the
   selected entity: an artist's stored name; an album's stored title and credited artist; a
   track's stored title and credited artist (no album title). No audio, file path, library id or
   listening history leaves the server. There is no request body.
2. **Only MusicBrainz ws/2 JSON lookups.** The API queries the MusicBrainz web service over
   HTTPS through a guarded client added in `apps/api/src/lib/enrichment.ts` (no existing HTTP
   client was present). Cover art download from Cover Art Archive is **not** part of this decision
   or its implementation; only MusicBrainz `ws/2` JSON lookups are made.
3. **Outbound controls.** Every outbound request follows [SECURITY](../SECURITY.md) §6.6:
   HTTPS only; exact host allow-list `musicbrainz.org` and `coverartarchive.org`; the resolved
   address must be global unicast public (IPv6 only `2000::/3`, excluding special-use ranges such
   as `2001::/23`, `2001:db8::/32`, `2002::/16` and `3fff::/20`, and rejecting NAT64, 6to4,
   Teredo, ULA, link-local, multicast and IPv4-mapped forms); at most two redirects, each hop
   revalidated; 5 s timeout; 10 MiB response cap; `User-Agent: BerryDisco/<version> (<contact>)`;
   and at most one request per second, serialized.
4. **Cached in `metadata_enrichments`.** A successful lookup upserts one row per entity in the
   new table `metadata_enrichments` with columns `entity_type` (`artist`, `album` or `track`),
   `entity_id`, `source` (`musicbrainz`), `musicbrainz_id`, `payload` (`jsonb`), `fetched_at`,
   and composite primary key `(entity_type, entity_id)`. The payload carries the normalised
   facts displayed by the client; a later lookup replaces the row. MusicBrainz identifiers are
   validated as UUIDs and a track's `lengthMs` is normalised to a non-negative safe integer or
   `null`; malformed upstream data fails as `service_unavailable` instead of being persisted.
   `fetched_at` is authoritative over the payload timestamp when decoding a cached row. A
   lookup that finishes after the entity row is deleted locks the entity with `FOR KEY SHARE` in
   a short transaction, answers 404 and writes no orphan cache row; API track/album deletion,
   rescan removal and `library.gc` clear matching cache rows. `GET /artists/{artistId}`,
   `GET /albums/{albumId}` and `GET /tracks/{trackId}` may include an optional `enrichment`
   object read from this cache, nullable when never fetched; list responses omit it.
   Enrichment is display-only: it never modifies stored tags or audio files.
5. **Capability gate and rate limit.** The server advertises `capabilities: enrichment.musicbrainz`
   and `features.externalEnrichment: true` only while `ENABLE_ENRICHMENT` is enabled; when
   disabled the capability is absent, the required boolean `features.externalEnrichment` is
   `false`, and the enrichers answer `404 not_found` (`details.reason: enrichment_disabled`). The
   flag is checked before the shared rate-limit bucket, so a disabled server spends no quota. The
   three enabled routes share one 10-request / 60 s per-account bucket; the 11th call answers `429
   rate_limited` with a positive integer `Retry-After` (1–60 s). A lookup with no MusicBrainz
   match also answers `404 not_found`; an upstream failure answers `503 service_unavailable`. A
   successful response is the cached enrichment object and the result is persisted before it is
   returned.
6. **Desktop disclosure without helper prose.** The desktop app shows fetched facts on the
   Artist, Album and Track detail screens only behind both the `enrichment.musicbrainz`
   capability and `features.externalEnrichment` (`canEnrichMetadata` requires both). The action is
   a button labelled "Fetch from MusicBrainz" when no cache row exists and "Refresh from
   MusicBrainz" after a fetch, so the external disclosure is visible in the control itself and
   needs no helper text (`design/DESIGN.md` R1).

The trade-off accepted: enabling the flag adds an outbound dependency and a new table, and a
lookup sends the selected entity's stored names to MusicBrainz, in exchange for opt-in facts
that stay local, cached and separate from the user's tags.

## Consequences

**Positive**

- Untagged or poorly tagged rows can be inspected with external facts without rewriting the
  library or slowing import; healthy imports stay network-free.
- Disclosure is explicit per entity and visible in the button label; the disabled server keeps
  the exact v1 behaviour with `404 not_found` and no capability.
- Cached rows keep the detail screens usable offline after a fetch, and the schema stores the
  MusicBrainz identifier and raw facts for future features.
- No new stateful service or dependency: Postgres stores the cache and the API adds a guarded
  HTTPS client in `apps/api/src/lib/enrichment.ts`; the migration is additive.

**Negative / accepted costs**

- When enabled, a lookup can fail or be slow because MusicBrainz is unavailable or rate-limited;
  the user sees `503 service_unavailable` and the cached row (if any) remains as it was.
- The names of the selected artist, album or track are disclosed to MusicBrainz on an explicit
  action; the contact address in `ENRICHMENT_CONTACT` is part of the required User-Agent.
- Cached facts do not refresh when the user edits tags; they become stale until the user presses
  "Refresh from MusicBrainz". Only artist, album and track detail screens show facts; lists stay
  unchanged.
- One more table, three routes and a capability increase the contract surface and require tests
  for the flag-off 404, rate limiting, SSRF guard and cache upsert.
- MusicBrainz data carries its own licensing and attribution terms; the cache is a local copy,
  not a redistribution promise.

**Follow-up work**

- ~~Add the `metadata_enrichments` migration, `schema-snapshot.json` update and `ARCHITECTURE.md`
  §6 table description.~~ **Done 2026-12-14** (`0010_metadata_enrichment.sql`; the merged snapshot
  holds 21 tables / 176 columns / 74 indexes together with the two `0010_audit_*` migrations; §6
  also records delete, scan and GC cleanup).
- ~~Implement the outbound client and SSRF/allow-list guard per [SECURITY](../SECURITY.md) §6.6,
  the three routes, the capability advertisement and the cache upsert.~~ **Done 2026-12-14**
  (guarded client in `apps/api/src/lib/enrichment.ts`, shared 10/min bucket, entity-row lock and
  cache cleanup shipped).
- ~~Add contract types and desktop detail actions; keep list responses free of `enrichment`.~~
  **Done 2026-12-14** (`openapi.yaml` and generated types; keyed `EnrichmentPanel` on Artist,
  Album and Track detail).
- ~~Cover flag-off `404`, no-match `404`, upstream `503`, rate limit, timeout/size/redirect limits
  and FLAC/track/album/artist payload shapes in tests.~~ **Done 2026-12-14** (unit, integration,
  security and desktop suites; includes 11-call disabled 404s, shared-bucket 429/`Retry-After`,
  an in-flight delete race and stale-response guards).

## Revisit if

MusicBrainz changes its API, rate limit or User-Agent policy; matching by stored strings proves
too ambiguous and fingerprinting (AcoustID) is proposed; Cover Art Archive downloads become a
product requirement (that is a new ADR and a new outbound surface); or operators ask for the
feature on by default (that needs a privacy review and a new default decision).

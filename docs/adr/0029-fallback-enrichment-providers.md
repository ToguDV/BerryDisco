# 0029 — Fallback enrichment providers: Deezer and Wikipedia

- **Status:** Accepted
- **Date:** 2026-12-22
- **Area:** Domain/API
- **Affects:** `packages/enrichment`, `packages/db`, `packages/contracts`, `apps/api`, `apps/worker`,
  `apps/desktop`, `docs/api/openapi.yaml`, `docs/api/API.md`, `docs/SECURITY.md`,
  `docs/ARCHITECTURE.md`, `docs/ops/OBSERVABILITY.md`, `docs/product/PRODUCT_SPEC.md`,
  `docs/product/ROADMAP.md`, `docs/GLOSSARY.md`, `README.md`, `CHANGELOG.md`, `design/DESIGN.md`,
  `design/DESIGN_SYSTEM.md`, `docs/qa/TESTING.md`
- **Amends:** [ADR-0024](0024-metadata-enrichment.md), [ADR-0027](0027-automatic-enrichment.md),
  [ADR-0028](0028-artist-metadata-and-photos.md) — when MusicBrainz has no match or is unavailable,
  enrichment falls back to Deezer for facts, artist photos, album covers and popularity, and to
  Wikipedia/Wikidata (English and Spanish) for biographies. No new job, queue or user configuration
  is added.

## Context

[ADR-0024](0024-metadata-enrichment.md) made MusicBrainz the single external source,
[ADR-0027](0027-automatic-enrichment.md) made its lookup automatic in the background worker, and
[ADR-0028](0028-artist-metadata-and-photos.md) added artist photos and biographies through
MusicBrainz relationships and the English Wikipedia REST summary. A MusicBrainz outage (it answers
`503` from public load balancers for minutes) or a missing release-group/recording match therefore
leaves the entity with no cached facts, no photo and no biography until the 15-minute retry or the
30-day `not_found` window expires.

The owner asked for a fallback chain that still needs no API key or user configuration. The
candidate services differ in what they provide and in how they may be used:

| Service | Credentials | What it adds | Why accepted or rejected |
| --- | --- | --- | --- |
| Deezer public API | None | Artist photo (`picture_xl`), fans/album counters, album cover (`cover_xl`), album/track search facts | Accepted as the fallback provider; no key, exact public JSON API, images on one CDN host |
| iTunes Search API | None | Artwork, release date, track count, genre | Rejected: artwork rotates across variable `isN-ssl.mzstatic.com` hosts, which does not fit the exact host allow-list, and it adds no biography |
| TheAudioDB | Public demo key `3` | Fanart, genre, formation year, country | Rejected: the shared key can change without notice; not a zero-configuration contract |
| Last.fm | API key | Biography, tags, similar artists | Rejected: requires configuration; images are unreliable |
| Spotify Web API | Client credentials | Photo, genres, popularity, albums | Rejected: requires configuration and restricts metadata/image caching |
| ListenBrainz metadata lookup | Token | MBID resolution | Rejected: answers 401 without a token |
| Cover Art Archive | None | Album covers | Rejected: image redirects leave the exact host allow-list (ADR-0028) |
| Wikipedia / Wikidata (more languages) | None | Biography and photo in Spanish and other languages | Accepted for biographies; extends the existing Wikipedia/Wikidata path rather than adding a new provider |

A fallback matched by name can select a homonym, so a result is accepted only when the provider's
normalised name (case-folded, diacritics stripped, punctuation collapsed) equals the stored name;
no fuzzy or first-result match is accepted. Every stored fact still has to say which provider
supplied it.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. MusicBrainz only, retry harder | One provider, one contract, no new hosts | An outage or missing MB entry still yields nothing; no artist photo when Wikipedia has no article, no album cover, no popularity |
| B. Deezer fallback on MusicBrainz failure plus best-effort Deezer photo/popularity/cover, Wikipedia/Wikidata biography fallback in English and Spanish | Zero configuration; fills photos, covers, popularity and biographies when MB fails; exact-name matching limits homonyms; source recorded per data class | Three more exact hosts in the outbound allow-list; stored names are disclosed to Deezer and Wikipedia search; a second provider can disagree with MusicBrainz |
| C. Require Last.fm or Spotify | Richer artist payloads | Requires credentials, contradicting the zero-configuration requirement; cache/redistribution restrictions |
| D. Cache only MusicBrainz identifiers and use ListenBrainz/Cover Art Archive for the rest | Canonical MBIDs | ListenBrainz needs a token and Cover Art Archive redirects leave the exact allow-list |

## Decision

**Option B: keep MusicBrainz primary and add a guarded Deezer + Wikipedia/Wikidata fallback
chain, with per-data provenance.**

1. **Chain and matching.** Each lookup still tries MusicBrainz first with its existing request
   shape and `inc` clauses. On `EnrichmentNotFoundError` or `EnrichmentUnavailableError`, the
   enricher queries Deezer:
   - an artist searches `https://api.deezer.com/search/artist`, an album searches
     `/search/album` with `artist:"…" album:"…"`, a track searches `/search/track` with
     `artist:"…" track:"…"`, each `limit=25`;
   - the first result whose normalised name/title equals the stored one (and, for album/track,
     whose credited artist also matches) is accepted; if none matches, the provider reports
     `not_found`; malformed JSON, an upstream `error` object, non-2xx or transport failures are
     `unavailable`;
   - a MusicBrainz success is augmented best-effort by Deezer: an exact-name artist match adds
     its photo (preferred over the Wikimedia thumbnail), its `popularity` counters and its
     `deezerId`; an exact album match adds its cover and `deezerId`. A Deezer failure never
     discards a successful MusicBrainz result;
   - a failure is reported to the caller only when no source succeeded: `not_found` when both
     MusicBrainz and Deezer reported no match; `unavailable` when either source failed and no
     source produced facts. The existing attempt policy (30 days `not_found`, 15 minutes
     `unavailable`) is unchanged.
2. **Deezer facts.** An artist fallback carries `source: 'deezer'`, `musicbrainzId: null`, the
   Deezer id, name, `https://www.deezer.com/artist/<id>` link, fans/albums counts
   (`popularity: {fans, albums, source: 'deezer'}`) and the downloaded photo. An album fallback
   carries `source: 'deezer'`, the id, title, credited artist, `record_type` mapped to title case,
   release date and genres when its `/album/<id>` detail answers (best-effort), and the cover
   (`cover: {contentType, sha256, source: 'deezer'}`). A track fallback carries `source: 'deezer'`,
   the id, title, credited artist, duration (`lengthMs`), the ISRC when present and no tags or
   genres. MusicBrainz rows gain optional `deezerId`/`popularity`/`cover` when the Deezer
   augmentation matches, while `source` remains `musicbrainz`. Writers set the new fields
   explicitly (`null` when absent); readers treat them as optional so rows cached before this ADR
   still decode.
3. **Wikipedia/Wikidata biography fallback.** Supported Wikipedia languages are English and
   Spanish (`en.wikipedia.org`, `es.wikipedia.org`). When MusicBrainz supplies a Wikipedia
   `url-rel` or a Wikidata `url-rel`, the enricher uses it as before, now preferring English and
   falling back to Spanish; the Wikidata query requests `enwiki|eswiki` sitelinks and `en|es`
   descriptions. When the fallback provider is Deezer (or MusicBrainz supplied neither relation),
   the enricher searches `https://en.wikipedia.org/w/api.php` and
   `https://es.wikipedia.org/w/api.php` (`list=search`, namespace 0), accepts the first article
   whose normalised title equals the stored artist name, and fetches its REST summary
   (`/api/rest_v1/page/summary/<title>`). The biography is sanitised as before (plain text, HTML
   and control characters stripped, ≤1200 characters). `descriptionSource` records `wikipedia`
   when the extract came from a REST summary and `wikidata` when only the Wikidata description
   was available. A search, summary or image failure logs a stable warning and keeps the rest of
   the enrichment.
4. **Outbound allow-list and guard.** `ENRICHMENT_ALLOWED_HOSTS` adds exact hosts
   `api.deezer.com`, `cdn-images.dzcdn.net` and `es.wikipedia.org`. Every request still goes
   through `createSafeEnrichmentHttpClient()` under [SECURITY](../SECURITY.md) §6.6: HTTPS only,
   no credentials, port 443, public-IP DNS on every hop, at most two revalidated redirects, 5 s
   timeout, 10 MiB JSON / 2 MiB image caps, up to four attempts for transient 429/5xx with
   `Retry-After`, the per-process 1 req/s serialized limiter and the
   `BerryDisco/<version> (<contact>)` User-Agent. Deezer image URLs are re-checked against
   `cdn-images.dzcdn.net` and Wikimedia image URLs against `upload.wikimedia.org` /
   `thumb.wikimedia.org`; declared content type must be `image/jpeg`, `image/png` or `image/webp`
   and match the magic bytes, as for artist photos. The server never fetches a stored external
   link and never downloads audio previews.
5. **Image cache and GC.** Artist images keep `derived/enrichment/artist/<sha256>.<ext>`; album
   covers live at `derived/enrichment/album/<sha256>.<ext>`. Both are written atomically
   (temporary file + rename) and `library.gc` prunes unreferenced files in both directories under
   the existing one-hour grace (`GcResult.orphanEnrichmentImages`). The payload stores only
   `contentType`, `sha256` and `source`.
6. **Album cover route and desktop.** `GET /albums/{albumId}/cover` (Bearer auth,
   `operationId: getAlbumCover`) serves the cached cover with its stored `Content-Type`, a weak
   ETag from the SHA-256, `If-None-Match` → 304, `Cache-Control: private, max-age=86400` and 404
   `no_cover` when absent, sharing the cover-art 600/min per-account bucket. The album detail
   header keeps the embedded cover when present and uses the external cover through the existing
   loopback media proxy (`album-cover/<albumId>`) otherwise, falling back to the monogram. Every
   album, track and aggregate payload carries a `hasExternalCover` presence bit (implemented
   2026-12-31), so list responses, which omit `enrichment`, render the external cover in cards and
   thumbnails too; the desktop resolves a track's artwork embedded → album external → monogram.
   Artist detail shows the artist photo as before (Deezer photo preferred, Wikimedia fallback).
   The Metadata panel shows `Fans` and `Albums` from `popularity` when present and labels the
   refresh action generically (`Refresh metadata`) since either provider may answer.
7. **Schema and contract.** Additive migration `0012_enrichment_fallback_sources.sql` widens the
   `metadata_enrichments.source` check to `('musicbrainz', 'deezer')` and drops `NOT NULL` from
   `musicbrainz_id`; the Deezer id lives in the payload. `ArtistEnrichment.source`,
   `AlbumEnrichment.source` and `TrackEnrichment.source` accept `deezer`, `musicbrainzId` becomes
   nullable, and optional `deezerId`, `descriptionSource`, `popularity`, `image.source` and
   `AlbumEnrichment.cover` fields are added to the OpenAPI document and generated types. The
   `enrichment.musicbrainz` capability name and `features.externalEnrichment` keep their meaning:
   the flag still enables or disables every outbound enrichment request.

The trade-off accepted: **stored artist, album and track names are now also sent to Deezer, and
artist names to Wikipedia search, without an explicit click.** They remain bounded by the same
cache, attempt, limiter and guard; `ENABLE_ENRICHMENT=false` remains a complete kill switch.

## Consequences

**Positive**

- A MusicBrainz outage or missing entry no longer leaves artists, albums and tracks blank: Deezer
  supplies core facts, artist photos, album covers and popularity, and Wikipedia/Wikidata supplies
  a biography where an exact article exists.
- Artist photos and album covers are cached locally and never exposed to the renderer as external
  URLs; every source in the chain is recorded alongside the data it produced.
- The existing guard, sweep, attempts and GC are reused; no new job, queue, table or credential.

**Negative / accepted costs**

- Three more exact hosts are allowed outbound (`api.deezer.com`, `cdn-images.dzcdn.net`,
  `es.wikipedia.org`); stored names are disclosed to Deezer and artist names to Wikipedia search
  when enrichment is enabled.
- Deezer results are matched by normalised name, so a homonym with the exact same name can still
  be chosen; the strict match rejects partial and fuzzy matches.
- Deezer has no MusicBrainz identifiers, so its rows have `musicbrainzId: null`; a later
  successful MusicBrainz refresh replaces them and records the Deezer id beside it.
- Album cover fallback adds one more media route and an external cover directory to GC. Album
  and track payloads carry `hasExternalCover`, and one extra `metadata_enrichments` lookup per
  list row, so cards and thumbnails can ask for the external cover.

## Revisit if

Deezer changes its public API, rate limits or image CDN; MusicBrainz becomes reliably available
enough to drop the fallback; or the owner wants non-English biographies beyond Spanish.

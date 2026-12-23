# 0028 — Artist biographies, photos and open artist metadata

- **Status:** Accepted
- **Amended:** 2026-12-22 by [ADR-0029](0029-fallback-enrichment-providers.md) — the artist
  photo may also come from Deezer, album covers may come from Deezer, and the biography may come
  from Spanish Wikipedia or Wikidata; the English-only limitation is superseded by that fallback
  chain.
- **Date:** 2026-12-22
- **Area:** Domain/API
- **Affects:** `packages/enrichment`, `packages/contracts`, `apps/worker`, `apps/api`,
  `apps/desktop`, `docs/api/openapi.yaml`, `docs/api/API.md`, `docs/SECURITY.md`,
  `docs/ARCHITECTURE.md`, `docs/ops/DEPLOYMENT.md`, `docs/ops/OBSERVABILITY.md`,
  `docs/product/PRODUCT_SPEC.md`, `docs/product/ROADMAP.md`, `docs/GLOSSARY.md`, `README.md`,
  `CHANGELOG.md`, `design/DESIGN.md`, `design/DESIGN_SYSTEM.md`, `docs/qa/TESTING.md`
- **Amends:** [ADR-0006](0006-metadata-and-classification.md), [ADR-0024](0024-metadata-enrichment.md),
  [ADR-0027](0027-automatic-enrichment.md) — automatic
  enrichment now also adds artist biographies, photos, aliases, genres, members and safe external
  links, plus album/track genres and album links, with no new job and no user configuration.

## Context

[ADR-0024](0024-metadata-enrichment.md), [ADR-0026](0026-enrichment-default-on.md) and
[ADR-0027](0027-automatic-enrichment.md) fill `metadata_enrichments` automatically with
MusicBrainz tags, types, dates and identifiers. The owner asked for artist enrichment that feels
like a music streaming service: a photo, a short biography, aliases, genres, band members and
links to the artist's other public pages. It must stay automatic and require zero configuration.

The obvious source is the Spotify Web API, but using it would add a second credential the owner
must obtain and would restrict how long the fetched facts and images may be cached or
redistributed. The alternative is the open data already reachable from MusicBrainz: its artist
relationships include Wikipedia and Wikidata links, and the English Wikipedia REST summary and
Wikimedia thumbnail are public, no-auth endpoints. Cover Art Archive images stay out of scope:
its image redirects leave the exact host allow-list (they redirect to `upload.wikimedia.org` or
other hosts), and adding redirect exceptions would weaken the guard for no requirement.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. Spotify Web API | Familiar artist payload (photo, bio, genres, links) | Requires client credentials, which is user configuration; its terms restrict caching and redistribution of metadata and images; contradicts the zero-configuration requirement |
| B. MusicBrainz relationships + English Wikipedia REST summary + Wikimedia thumbnail | No key or account; public and attributable (Wikipedia CC BY-SA); reuses the existing guarded client, allow-list, 1 req/s limiter and cache; only the resolved article title and image URL leave the server | Wikipedia is best-effort and can be missing; English-only summary; requires two more exact hosts in the outbound allow-list; artist photos are cached locally (2 MiB cap) |
| C. Cover Art Archive images | Same source as covers | Its image endpoints redirect to other hosts, so the exact allow-list would have to grow or redirects would have to be trusted; the existing decision deliberately excludes it |
| D. Wikidata/Wikipedia only without MusicBrainz relationships | Fewer MusicBrainz fields | Cannot resolve the stored artist name to an article or image reliably without a search step, and loses aliases/genres/members/links |

## Decision

**Option B: extend the existing automatic enrichment with MusicBrainz relationships, the
English Wikipedia REST summary and a Wikimedia thumbnail, through the same guarded client and
job.** No new job, table, migration, queue or configuration variable is added.

1. **Additive contract fields, normalised by mappers.** `ArtistEnrichment` gains optional
   `description` (`string | null`, plain text capped at 1200 characters, control characters and
   HTML stripped, whitespace collapsed), `wikipediaUrl` (`string | null`, canonical
   `https://en.wikipedia.org/wiki/...`), `aliases` (≤20), `genres` (≤20), `members` (≤20 names
   from MusicBrainz `member of band` artist relationships), `links` (`Array<{type, url}>`, ≤10)
   and `image` (`{contentType: 'image/jpeg' | 'image/png' | 'image/webp'; sha256} | null`).
   `AlbumEnrichment` gains optional `genres` (≤20) and `links` (release-group `url-rels`, ≤10);
   `TrackEnrichment` gains optional `genres` (≤20). The new fields are optional in the response
   schemas so rows cached before this ADR still decode, and the mappers always normalise them to
   `null`/`[]`/`[]`. The MusicBrainz lookup `inc` adds `genres`, `aliases`, `url-rels` and
   `artist-rels` for artists, `genres` and `url-rels` for release groups, and `genres` for
   recordings.
2. **Links are stored, never fetched.** `links` are mapped from MusicBrainz `url-rels` through a
   closed type map (`official homepage`, `wikipedia`, `wikidata`, `discogs`, `spotify`, `youtube`,
   `instagram`, `bandcamp`) plus host-normalised `free streaming` / `streaming` / `social network`
   relations (Spotify, Apple Music, Deezer, Tidal, SoundCloud, YouTube, Instagram, Facebook,
   X/Twitter, TikTok, Bandcamp) to absolute `http:`/`https:` URLs with no credentials,
   deduplicated, prioritised (Wikipedia, Wikidata, homepage, Discogs, Spotify first) and capped at
   10. The server never fetches a link target. The desktop opens links through the existing
   preload/main external-link path; main accepts only the configured server origin plus the
   curated external-link hosts (matching those streaming/social hosts plus Wikipedia, Wikidata,
   Discogs, Bandcamp, MusicBrainz), and the Metadata panel renders only links main will open. A
   homepage on an arbitrary host is stored as data but not rendered as a link, which keeps E7's
   "no arbitrary site launcher" property.
3. **Wikipedia and Wikimedia fetch are best-effort inside the artist lookup.** When the MusicBrainz
   artist lookup has an English Wikipedia `url-rel` pointing at
   `https://en.wikipedia.org/wiki/<title>`, that title is used directly. Otherwise, when it has a
   Wikidata `url-rel` (`https://www.wikidata.org/wiki/Q…`), the enricher queries
   `https://www.wikidata.org/w/api.php` for the `enwiki` sitelink title (and English description
   as fallback), then fetches
   `https://en.wikipedia.org/api/rest_v1/page/summary/<encoded title>`, maps `extract` into
   `description`, prefers `thumbnail.source` over `originalimage.source`, and downloads the image
   bytes from `upload.wikimedia.org` or `thumb.wikimedia.org` through the same guarded client
   with a 2 MiB cap. The declared `Content-Type` must be exactly `image/jpeg`, `image/png` or
   `image/webp`, and the magic bytes must match; SVG, GIF, HTML and mismatches are rejected. Any
   Wikipedia or image failure logs a warning with stable identifiers only (`entityType`, `stage`,
   `reason` — never the URL, article title, query or upstream body) and still stores the
   MusicBrainz facts without description/image. When neither relation resolves, the
   summary/image step is skipped. No link target is fetched.
4. **Outbound allow-list and client.** `ENRICHMENT_ALLOWED_HOSTS` adds exact hosts
   `en.wikipedia.org`, `upload.wikimedia.org`, `thumb.wikimedia.org` and `www.wikidata.org`
   (keeping `coverartarchive.org` in the list even though no download uses it). Every rule of
   [SECURITY](../SECURITY.md) §6.6 still applies: HTTPS only, 443 only, no credentials, public-IP
   DNS on every hop, at most two revalidated redirects, 5 s timeout, per-process 1 req/s
   serialized limiter and the `BerryDisco/<version> (<contact>)` User-Agent (Wikipedia requires a
   descriptive User-Agent). MusicBrainz intermittently answers 503 from public load balancers, so
   transient `429/500/502/503/504` responses are retried up to 4 attempts total with exponential
   backoff (1 s, 2 s, 4 s) increased to `Retry-After` when present, each attempt through the same
   limiter; persistent failures still map to `http_error` without exposing the upstream body. `fetchBytes(url, { maxBytes })` adds a per-request binary path: JSON keeps the
   10 MiB cap and images use the 2 MiB cap.
5. **Content-addressed image cache and GC.** Image bytes are written atomically (temp file +
   rename) under `derived/enrichment/artist/<sha256>.<ext>` (`jpg`, `png`, `webp`); the payload
   stores only `contentType` and `sha256`. `library.gc` prunes unreferenced files in that
   directory with the same one-hour grace as covers (`GcResult.orphanEnrichmentImages`), after
   orphan `metadata_enrichments` rows are removed, so a deleted artist's image cannot outlive its
   cache row.
6. **Authenticated image route.** `GET /artists/{artistId}/image` (Bearer auth,
   `operationId: getArtistImage`) serves the cached bytes with the stored `Content-Type`, a weak
   `ETag` derived from the sha256, `If-None-Match` → 304, `Cache-Control: private, max-age=86400`
   and 404 `not_found` with `details.reason: no_image` when the artist, metadata, type, digest or
   file is missing. It shares the existing cover-art 600/min per-account bucket, never redirects
   and never logs the request path. The desktop loads it through the existing loopback media proxy
   (`artist-image/<artistId>`), which keeps the bearer token in main, and falls back to a
   monogram when the image is absent or fails to load.
7. **Desktop Metadata facts.** Artist detail shows the photo when `enrichment.image` exists and
   renders description, aliases, genres, members and links in the Metadata facts list (the
   Wikipedia link is the CC BY-SA attribution, visible as a link, not helper prose). Album and
   track Metadata panels show the new genres and album links when present. No new visual tokens
   are introduced; the panel keeps the ADR-0027 bounded automatic polling (5 s interval, at most a 60 s window per detail view).

The trade-off accepted: **automatic enrichment now also sends the resolved Wikipedia article
title and image URL to `en.wikipedia.org` / `upload.wikimedia.org` / `thumb.wikimedia.org`, and
the Wikidata entity id to `www.wikidata.org`** when MusicBrainz supplies those relations, and
caches a small artist image locally. It stays bounded by the existing cache
and attempt policy, the 1 req/s limiter and the guarded allow-list; `ENABLE_ENRICHMENT=false`
still disables every outbound request.

## Consequences

**Positive**

- Artists gain a photo, biography, aliases, genres, members and links with zero configuration,
  using open no-auth sources.
- The guarded client, cache and automatic sweep are reused; old cached rows keep decoding because
  the new fields are optional.
- Image bytes are content-addressed and pruned by GC, and the desktop never sees an external URL
  for an image.

**Negative / accepted costs**

- Four more exact hosts are allowed outbound (`en.wikipedia.org`, `upload.wikimedia.org`,
  `thumb.wikimedia.org`, `www.wikidata.org`); the resolved article title, entity id and image URL
  are disclosed to them when MusicBrainz supplies the relations.
- Wikipedia summaries are English-only and best-effort; a failure leaves `description`/`image`
  null while MusicBrainz facts still persist.
- Official-homepage links on arbitrary hosts are not rendered by the desktop launcher, which
  keeps the E7 allow-list closed.

## Revisit if

Wikipedia or Wikimedia changes its API, licensing/attribution requirements or User-Agent policy;
the product needs non-English biographies; or the desktop should open arbitrary artist homepages
(which needs a new external-link trust decision).

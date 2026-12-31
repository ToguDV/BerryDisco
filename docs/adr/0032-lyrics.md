# 0032 — Song lyrics from public keyless providers, cached on demand and shown in Now Playing

- **Status:** Accepted
- **Date:** 2026-12-31
- **Area:** Domain/API/Clients
- **Affects:** `packages/lyrics`, `packages/enrichment`, `packages/db`, `packages/config`, `packages/contracts`,
  `apps/api`, `apps/worker`, `apps/desktop`, `docs/api/openapi.yaml`, `docs/api/API.md`,
  `docs/SECURITY.md`, `docs/ARCHITECTURE.md`, `docs/GLOSSARY.md`, `design/DESIGN.md`,
  `design/DESIGN_SYSTEM.md`, `docs/product/PRODUCT_SPEC.md`, `docs/product/ROADMAP.md`,
  `docs/qa/TESTING.md`, `docs/ops/DEPLOYMENT.md`, `README.md`, `CHANGELOG.md`, `.env.example`

## Context

Lyrics were deferred everywhere: `docs/api/API.md` §13 recorded "No `lyrics` column, no endpoint
and no `features.lyrics` key in v1", `design/DESIGN.md` §11 item 5 said "Static first,
time-synced later; nothing may promise sync until `lyrics` lands", and `docs/ARCHITECTURE.md` §6
ended with "Deferred but designed for: `lyrics`. Adding it is an additive migration."

The owner asked for song lyrics fetched from a public API with fallback providers, cached so the
same track is not downloaded repeatedly, and shown as animated (Spotify-style) lyrics in the Now
Playing dropdown, with a legible placement for the live line. Three constraints shape the answer:

- **No account, no key, no cloud dependency** (`PRODUCT_SPEC.md` §8, ADR-0003, ADR-0026): the
  providers must be public, keyless and HTTPS.
- **The outbound guard is not optional** ([SECURITY §6.6](../SECURITY.md)): exact host allow-list,
  public-IP DNS on every hop, 5 s timeout, capped responses, serialized rate limiter and the
  `BerryDisco/<version> (<contact>)` User-Agent.
- **The library stays the user's** (P1): lyrics are display-only cache rows, never written to
  tags or files, and deleting a track removes its row.

| Provider | Credentials | What it returns | Why accepted or rejected |
| --- | --- | --- | --- |
| LRCLIB (`lrclib.net`) | None | Synced LRC + plain text; `/api/get` exact lookup (±2 s duration), `/api/search` up to 20 records | Accepted as the primary provider: keyless, documented JSON API, synced lyrics, asks for a descriptive User-Agent and a modest request rate |
| lyrics.ovh (`api.lyrics.ovh`) | None | Plain text (`GET /v1/{artist}/{title}` → `{lyrics}`; 404 `{error}`) | Accepted as the fallback for plain lyrics on LRCLIB misses |
| NetEase Cloud Music | None | Synced LRC and word-level `yrc` through unofficial endpoints | Rejected: undocumented internal endpoints, region-dependent, unclear terms for third-party clients |
| Genius | API token | Plain lyric text through the API, or HTML pages | Rejected: requires a credential or scraping; contradicts the zero-configuration rule |
| Musixmatch | API key / partner agreement | Synced lyrics | Rejected: requires a key and restricts caching/display |
| Deezer | None (host already allow-listed) | No documented public lyrics field | Rejected: the public API exposes none; private endpoints are not a contract |
| ChartLyrics | None | Plain text over SOAP/XML | Rejected: XML SOAP, unreliable matching, no HTTPS contract to rely on |
| Embedded `USLT`/`SYLT` tags or `.lrc` sidecars | None | Exact, offline | Deferred: the tag parser returns only plain `lyrics` today, an `.lrc` sidecar would widen the library-path surface (SECURITY §6.1) and a rescan would have to invalidate the cache; revisit if owners ask for offline-first lyrics |

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. LRCLIB only | One provider, one contract | A track LRCLIB has not indexed gets no lyrics at all |
| B. LRCLIB → lyrics.ovh fallback; on-demand fetch cached in Postgres; full lyric mode + one-line subtitle in the Now Playing overlay | Zero configuration; synced lyrics when LRCLIB has them, plain lyrics otherwise; only tracks the owner actually plays or opens are requested (no 50k-track backfill against free services); cache lives in Postgres like every other state | Two more exact hosts in the outbound allow-list; track title, credited artist and duration leave the server on a fetch; plain-only fallback answers cannot be time-synced |
| C. Whole-library background backfill (like enrichment) | Every track is ready before it plays | At 1 req/s a 2 000-track library takes ≈35 min and 50 000 tracks ≈14 h of continuous requests to free, keyless providers for tracks the owner may never view; the disclosure of every stored title/artist is unconditional |
| D. Local sidecar/embedded lyrics only | No network, exact timing | Most libraries carry no lyrics files; parsing `SYLT` and reading sidecars adds file-path surface and rescan invalidation for a partial answer |

## Decision

**Option B.**

1. **Provider chain and matching.** The primary provider is LRCLIB. A lookup calls
   `GET https://lrclib.net/api/get?track_name=…&artist_name=…&duration=<seconds>` (duration rounded
   to whole seconds and only sent inside LRCLIB's accepted 1–3600 s range). A record is accepted
   only when its normalised `trackName` and `artistName` equal the stored title and credited artist
   (`matchNames`, the same strict rule ADR-0029 uses for Deezer) and its duration is within ±2 s
   of the stored duration. A 404, a name mismatch or a duration mismatch falls through to
   `GET https://lrclib.net/api/search?track_name=…&artist_name=…`: candidates are filtered by the
   same strict name match and duration tolerance, synced candidates win over plain ones, then the
   closest duration, then the lowest LRCLIB id. An `instrumental: true` record is a valid answer
   with no lyric text. When LRCLIB has no match — or fails — the fallback asks lyrics.ovh
   `GET https://api.lyrics.ovh/v1/{artist}/{title}` (segments URL-encoded) for plain text; a 404 or
   an empty `lyrics` field is a miss. A provider failure is reported only when no provider produced
   lyrics: `LyricsNotFoundError` when every provider answered no match, `LyricsUnavailableError`
   when at least one failed and none succeeded. Only the track's stored title, credited artist
   (album-artist fallback, the same identity `Track.artists` exposes) and duration leave the
   server; no album title, ISRC, path, library id or listening history is sent.
2. **Outbound guard and text limits.** `lrclib.net` and `api.lyrics.ovh` join the exact
   `ENRICHMENT_ALLOWED_HOSTS` allow-list; every request goes through the shared
   `createSafeEnrichmentHttpClient()` (HTTPS only, exact host, port 443, no credentials, public-IP
   DNS per hop, at most 2 revalidated redirects, 5 s timeout, 10 MiB response cap, up to 4
   attempts for transient 429/500/502/503/504 with exponential backoff and `Retry-After`) and the
   same `BerryDisco/<version> (<contact>)` User-Agent (`ENRICHMENT_CONTACT`). Lyrics keep their own
   process-wide 1 req/s serialized limiter so a lyrics lookup never queues behind the enrichment
   backfill. `EnrichmentUnavailableError` now carries the final `statusCode` on a non-2xx answer so
   a `404` is a normal miss, not a provider failure. Provider text is untrusted: BOM stripped, CRLF
   folded, C0/C1 control characters (except newline and tab) dropped, trailing blanks trimmed, plain
   text capped at 20 000 characters, synced LRC at 40 000 characters, lines capped at 1 500 and
   400 characters each. Malformed JSON records are `invalid_response` and nothing is persisted.
3. **Cache and attempts.** Additive migration `0014_track_lyrics.sql` adds `track_lyrics` (one row
   per track: `source` in `lrclib`/`lyricsovh`, nullable `provider_id`, `instrumental`,
   `plain_lyrics`, raw `synced_lyrics` LRC, `fetched_at`, and a check that the row carries text or
   the instrumental flag) and `track_lyrics_attempts` (`track_id`, `outcome` in
   `not_found`/`unavailable`, `attempted_at`). Both reference `tracks(id)` with `ON DELETE CASCADE`,
   so deleting or rescanning a track removes its cache and attempt rows with no orphan sweep; both
   writes lock the track row `FOR KEY SHARE` in a short transaction so a concurrent delete leaves
   no orphan. The retry policy mirrors enrichment: `not_found` suppresses a new fetch for 30 days,
   `unavailable` for 15 minutes; a success clears the attempt. The LRC text is parsed on read into
   `lines: [{timeMs, text}]` (pure, deterministic: multiple timestamps per line expand, ID tags
   ignored, `[offset:…]` applied, `<mm:ss.xx>` word tags stripped, sorted, deduplicated, capped).
4. **On-demand fetch, not a backfill.** There is no library-wide sweep. `GET /tracks/{trackId}/lyrics`
   is a cache read only and never performs an outbound call: a hit answers 200 with the parsed
   payload; a miss for a live track enqueues one deduplicated `lyrics.fetch` job
   (`singletonKey: lyrics:<trackId>`, worked at `batchSize: 1`) and answers 404 `not_found` with
   `details.reason: lyrics_pending`; a fresh attempt answers 404 with `lyrics_not_found` or
   `lyrics_unavailable` without enqueuing. `POST /tracks/{trackId}/lyrics/refresh` is the manual
   refresh: it looks up synchronously, stores the row, clears or records the attempt and answers
   200 / 404 `lyrics_not_found` / 503 `service_unavailable`, sharing a 10-request / 60-second
   per-account bucket. `ENABLE_LYRICS` defaults to `true`; the server advertises the `lyrics`
   capability and requires `features.lyrics`, and with `ENABLE_LYRICS=false` the capability is
   absent, `features.lyrics` is false, both routes answer 404 `lyrics_disabled` before spending
   quota and the worker neither creates nor works `lyrics.fetch`. The flag is independent of
   `ENABLE_ENRICHMENT`.
5. **Contract.** Additive OpenAPI schemas `TrackLyrics` (`trackId`, `source`, `instrumental`,
   `synced`, `plain`, `lines`, `fetchedAt`) and `LyricsLine` (`timeMs`, `text`), operations
   `getTrackLyrics` and `refreshTrackLyrics` under a new `Lyrics` tag, `ServerFeatures.lyrics`
   (`required`) and the `lyrics` capability string. Generated types and the desktop route table are
   regenerated, never hand-edited (ADR-0014).
6. **Desktop.** Now Playing gains a full lyric mode toggled from the `Lyrics` button in the
   secondary controls: it replaces the title block and the queue with a large scrolling lyric view
   (the transport, waveform and secondary row stay pinned) and the active synced line is bright
   with a berry accent rule while its neighbours dim. The active line is tracked by a
   `requestAnimationFrame` reader over the `<audio>` element while playing (the store's `currentMs`
   only ticks on `timeupdate`, ≈4 Hz) and re-renders only when the line changes; paused it follows
   the store's `currentMs`, so a seek updates it immediately. The scroll area centres the active
   line with `scrollTo` (`smooth`, or `auto` under reduced motion; the rAF loop is skipped under
   reduced motion). A one-line live subtitle under the artist/album meta shows the current synced
   line, truncated, and opens the lyric view on click; it renders nothing before the first line and
   for plain-only or instrumental answers. Plain-only lyrics render as static lines; an
   instrumental track shows `Instrumental`; states are `Loading lyrics` (1.5 s polling bounded to
   30 s per track while `lyrics_pending`), `No lyrics`, `Could not load lyrics` + `Retry`, and a
   `Refresh lyrics` control that calls the refresh route. The query prefetches on play. Every
   colour, type, spacing and motion value comes from existing tokens; no token was added. The whole
   surface is gated on `lyrics` + `features.lyrics`; without them no control renders and no lyrics
   request is made.

The trade-off accepted: **track title, credited artist and duration are sent to LRCLIB and
lyrics.ovh when the owner plays a track with lyrics enabled**, without an explicit click.
`ENABLE_LYRICS=false` is the kill switch.

## Consequences

**Positive**

- A track the owner plays gets synced lyrics when LRCLIB has them and plain lyrics when only
  lyrics.ovh does, without configuring a provider or paying for a key.
- The cache is permanent for a cached row, attempts are bounded (30 days / 15 minutes), and no
  request runs on the API path, so playback and browse latency are unaffected.
- Deleting a track or rescanning removes its cache and attempt rows through the foreign key; no
  GC sweep or orphan cleanup was added.
- The outbound guard, allow-list, limiter, User-Agent, contract pipeline and Now Playing overlay
  are reused; the additions are one package, one migration, two routes, one queue and one overlay
  mode.

**Negative / accepted costs**

- Two more exact hosts are allowed outbound (`lrclib.net`, `api.lyrics.ovh`); stored title, artist
  and duration are disclosed to them when lyrics are enabled.
- Lyrics are not available offline or when both providers miss; plain-only lyrics cannot be
  time-synced, so no subtitle or highlight is shown for them.
- LRCLIB's coverage is crowd-sourced: a track with no LRCLIB entry and no lyrics.ovh match stays
  `lyrics_not_found` until the 30-day attempt window expires or the owner refreshes.
- The worker fetches at 1 req/s: a burst of skipped tracks queues jobs and a track's lyrics may
  take a few seconds to appear after the first play.

## Revisit if

LRCLIB or lyrics.ovh change their public API, rate limits or terms; owners ask for a third
provider or a second synced source; embedded/`.lrc` local lyrics become a requested offline path;
or a coordinated cross-process limiter lands (ADR-0027 revisit condition), at which point the two
process limiters can share one budget.

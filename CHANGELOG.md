# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning:
[Semantic Versioning](https://semver.org/spec/v2.0.0.html), with `0.x` versions treated as
unstable snapshots until the M2 exit criteria in [`docs/product/ROADMAP.md`](docs/product/ROADMAP.md)
are met (first `1.0.0`).

## [Unreleased]

Nothing yet.

## [1.1.0] - 2027-01-01

First minor release after `1.0.0`: metadata enrichment is on by default with
automatic background backfill, Deezer/Wikipedia fallback, artist biographies and photos; imports
validate audio and repair damaged FLAC silently (ADR-0025); the desktop adopts the Afterglow
visual language (ADR-0030), shows cached lyrics in Now Playing (ADR-0032), related artists, smart
playlists from patterns, thumbnail play buttons and hardware media keys; opt-in Soulseek
acquisition lands behind ADR-0031. `/api/v1` gains additive routes only; every schema change is
a forward-only migration (`0010`–`0014`).

### Added

- **Related artists on the artist page.** Additive contract operation `getRelatedArtists`
  (`GET /artists/{artistId}/related?limit=`, default 8, maximum 50) with the `RelatedArtistList`
  schema (`items`, `total`), validated by `relatedArtistQuerySchema`. Relevance is computed from
  stored library metadata only, with no external call and no new table: 2 points per genre shared
  with the seed's top eight genres and 1 point per album on which both artists are credited (album
  artist or track artist); only artists with a positive score and at least one album or credited
  track are returned, ordered by score descending, display name ascending, then id ascending, and
  the seed never appears. An artist the library does not hold answers 404; a library without
  shared genres or credits answers an empty list rather than an alphabetical fallback. The
  desktop artist page's `More artists` row now reads this route (limit 4) instead of the first
  page of `GET /artists?sort=title`, and hides the row when no artist scores. Covered by
  `apps/api/test/integration/related-artists.test.ts`, the contract and protected-route sweeps,
  and `apps/desktop/src/renderer/src/pages/ArtistPage.test.tsx`.

- **Song lyrics from public keyless providers, cached on demand and shown in Now Playing
  (ADR-0032).** `ENABLE_LYRICS` (default `true`, independent of `ENABLE_ENRICHMENT`) advertises
  the `lyrics` capability and `features.lyrics`, registers the `lyrics.fetch` queue when enabled
  and adds two additive contract operations, `getTrackLyrics` (`GET /tracks/{trackId}/lyrics`)
  and `refreshTrackLyrics` (`POST /tracks/{trackId}/lyrics/refresh`), with `TrackLyrics` and
  `LyricsLine` schemas. New workspace package `@berrydisco/lyrics` holds the guarded provider
  chain — LRCLIB primary (`/api/get` exact lookup with a ±2 s duration tolerance and a strict
  normalized-name `/api/search` fallback, synced LRC + plain text) and lyrics.ovh fallback
  (plain text) — with a dedicated 1 req/s limiter, text sanitisation/caps and the LRC parser;
  `lrclib.net` and `api.lyrics.ovh` join the exact outbound allow-list and
  `EnrichmentUnavailableError` now carries the upstream `statusCode` so a 404 is a miss, not a
  failure. Additive migration `0014_track_lyrics.sql` adds `track_lyrics` and
  `track_lyrics_attempts` (both `ON DELETE CASCADE`; 30-day `not_found` / 15-minute
  `unavailable` windows; schema snapshot regenerated). `GET` is a cache read only: a miss
  enqueues one deduplicated `lyrics.fetch` job and answers 404 `details.reason: lyrics_pending`
  (`lyrics_not_found` / `lyrics_unavailable` on a fresh attempt); `POST .../refresh` is the
  synchronous manual refresh sharing the 10/min per-account bucket. With `ENABLE_LYRICS=false`
  both routes answer 404 `details.reason: lyrics_disabled` before quota and the worker neither
  creates nor works the queue. Desktop: the Now Playing overlay gains a full lyric mode (active
  synced line bright with a berry accent rule, neighbours dimmed, auto-centred via `scrollTo`,
  `requestAnimationFrame` following the audio element while playing, reduced motion respected)
  toggled from a `Lyrics` control, plus a one-line live subtitle under the track meta that opens
  it; plain-only lyrics render statically, instrumental/no-lyrics/loading/error states are
  covered, and the surface is capability-gated. Covered by `packages/lyrics/src/*.test.ts`,
  `apps/api/test/integration/lyrics.test.ts`, `apps/worker/test/integration/lyrics.test.ts`,
  `apps/api/test/security/{enrichment-ssrf,protected-routes}.test.ts`, `packages/config` and
  `packages/contracts`, and the desktop `lib/lyrics`, `NowPlayingLyrics` and `NowPlaying` suites.

- **Opt-in Soulseek acquisition through a slskd companion (ADR-0031, amending ADR-0003 and
  ADR-0025).** `SOULSEEK_ENABLED=true` (default false, requiring `SOULSEEK_BASE_URL` and a
  16–255 character `SOULSEEK_API_KEY`) advertises the `soulseek` capability and
  `features.soulseek`, registers the `soulseek.download` queue and starts a two-second worker
  sweep; with the flag off every `/soulseek/*` route answers 404 `not_found` with
  `details.reason: soulseek_disabled` before spending quota. New additive contract operations
  `POST /soulseek/searches`, `GET /soulseek/searches/{searchId}`, `GET/POST /soulseek/downloads`,
  `GET /soulseek/downloads/{downloadId}` and
  `POST /soulseek/downloads/{downloadId}/confirm|cancel|retry` (tag `Soulseek`), Zod request
  schemas in `packages/contracts`, and migration `0013_soulseek_downloads.sql` (`soulseek_downloads`
  durable record; schema snapshot regenerated). New workspace package `@berrydisco/soulseek` holds
  the slskd REST client (API key header, no redirects, 15 s timeout, 8 MiB cap, safe error
  messages), defensive search normalisation (extension allow-list, `MAX_UPLOAD_MB` cap, sanitised
  display names, deterministic id/order, 200-result cap) and the shared download repository.
  Completed downloads are staged under `data/soulseek/staged/<downloadId>` and validated with the
  existing worker pipeline (`detectAudio`, `preflightTrackLimits`, `ensureImportableAudio` with
  FLAC repair, size check, sha256 dedupe); valid files become a synthetic upload + `import.upload`
  job, so indexing, cover extraction, enrichment and analysis are unchanged. A lossless file whose
  spectrum suggests a lossy source (`apps/worker/src/lossy-detector.ts`, advisory heuristic) is
  held in `awaiting_confirmation` with a warning; `confirm` imports it, `cancel` discards it, and
  unanswered records expire after 48 h. Failures leave no track and surface stable error codes on
  the record; an existing digest succeeds with `alreadyInLibrary: true` and the existing track.
  Rate limits: 30/min search and 60/min download create per account, ten active downloads per
  account, existing free-space check. Deployment: opt-in `slskd` compose profile (pinned
  `slskd/slskd:0.26.2`, no published ports, no shares, non-root/read-only/no-new-privileges,
  internal network, disposable `data/soulseek` tree excluded from backups, `SLSKD_SLSK_USERNAME`
  and `SLSKD_SLSK_PASSWORD` for the account, shared `SOULSEEK_API_KEY`) and documented external
  slskd support. Desktop: capability-gated Downloads page (`/downloads`, nav under Acquire) with
  async search polling, result table, durable queue with progress, suspected-lossy confirmation,
  cancel and retry, plus a desktop test suite. Covered by `packages/soulseek/src/{client,normalize}.test.ts`,
  `packages/config/src/config.test.ts`, `apps/worker/src/lossy-detector.test.ts`,
  `apps/api/test/integration/soulseek.test.ts`, `apps/worker/test/integration/soulseek.test.ts`,
  `apps/api/test/security/{rate-limits,deploy-artifacts}.test.ts`,
  `apps/desktop/src/renderer/src/{pages/DownloadsPage,lib/soulseek,lib/capabilities}.test.tsx?`.
  Two defects a live slskd run exposed are fixed in the same change: the client sends
  `searchTimeout` in milliseconds (slskd 0.26.2 forwards it to Soulseek.NET as-is, so the 15
  expired every search in ~17 ms) and an enqueue `409 duplicate` is accepted instead of failing
  the record before the companion's transfer rows are visible. Live Soulseek network
  verification beyond that dev-host run remains an owner-only step.

- **Play/pause button on queue thumbnails.** Every row in the Now Playing "Up next" queue
  carries the same thumbnail overlay as the track table: revealed on row hover/focus-within, it
  plays that queue entry (or toggles pause/resume on the current entry without leaving the queue),
  shows `Pause <title>` while playing, and ignores the second click of a double-click while the
  button's double-click plays the row. Covered by `NowPlaying.test.tsx` (15→17 cases).

- **Play/pause button on playlist track thumbnails.** The playlist detail tracklist now carries the
  same thumbnail play/pause overlay as the library track table: revealed on row hover or
  focus-within (and always on touch layouts), it plays the row without opening details, shows
  `Pause <title>` on the current playing row to toggle pause/resume without restarting the queue,
  and ignores the second click of a double-click while the button's double-click plays the row.
  The row keeps its Enter and double-click play paths and its roving tab stop. Tests:
  `pages/PlaylistPage.test.tsx` (1→3 cases).

- **Fallback metadata enrichment from Deezer and Wikipedia/Wikidata (ADR-0029, amending ADR-0024,
  ADR-0027 and ADR-0028).** When MusicBrainz has no match or is unavailable, the enricher falls
  back to the public Deezer API for artist, album and track facts, artist photos (`picture_xl`),
  album covers (`cover_xl`) and popularity (`nb_fan`/`nb_album`), and to English/Spanish
  Wikipedia search plus Wikidata for biographies; a successful MusicBrainz row is augmented
  best-effort with the Deezer photo, popularity, id and album cover. Fallback results require an
  exact normalised name/title match (homonyms and fuzzy matches rejected) and record their
  provenance (`source: musicbrainz | deezer`, nullable `musicbrainzId`, optional `deezerId`,
  `descriptionSource`, `popularity`, `image.source`, `AlbumEnrichment.cover`). Additive migration
  `0012_enrichment_fallback_sources.sql` widens the source check and makes `musicbrainz_id`
  nullable. `ENRICHMENT_ALLOWED_HOSTS` adds exact hosts `api.deezer.com`,
  `cdn-images.dzcdn.net` and `es.wikipedia.org` under the same guard and 1 req/s limiter. Album
  covers are stored content-addressed under `derived/enrichment/album/`, pruned by `library.gc`
  (`orphanEnrichmentImages`), and served by the new authenticated `GET /albums/{albumId}/cover`
  (`getAlbumCover`, 304/404 `no_cover`, shared 600/min bucket); the desktop album detail uses it
  when no embedded cover exists. `ArtistEnrichment`, `AlbumEnrichment` and `TrackEnrichment`
  accept `deezer` as `source`; the Metadata panel shows `Fans`/`Albums` and uses the generic
  `Refresh metadata` action and `No metadata match was found.` / `Metadata provider did not
  answer.` error lines. iTunes Search, TheAudioDB, Last.fm, Spotify and Cover Art Archive were
  rejected (variable artwork hosts, unstable public key, required credentials/caching limits or
  redirects outside the allow-list). Tests: `packages/enrichment/src/deezer.test.ts`,
  `packages/enrichment/src/fallback.test.ts`,
  `apps/api/test/integration/album-cover.test.ts`,
  `apps/worker/test/integration/enrichment.test.ts`,
  `apps/api/test/security/enrichment-ssrf.test.ts`,
  `apps/desktop/src/renderer/src/components/EnrichmentPanel.test.tsx`,
  `apps/desktop/src/renderer/src/components/Artwork.test.tsx` and
  `apps/desktop/src/main/stream-proxy.test.ts`.

- **Artist biographies, photos and open artist metadata (ADR-0028, amending ADR-0006, ADR-0024 and
  ADR-0027).** The existing automatic artist enrichment lookup now also requests MusicBrainz
  `genres`, `aliases`, `url-rels` and `artist-rels` and, when an English Wikipedia link is present,
  fetches the English Wikipedia REST summary (`description`, sanitised plain text capped at 1200
  chars; `wikipediaUrl`) and a Wikimedia thumbnail (preferred over the original) through the same
  guarded client. `ArtistEnrichment` gains optional `description`, `wikipediaUrl`, `aliases`,
  `genres`, `members`, `links` (closed MusicBrainz type map, absolute `http:`/`https:` URLs without
  credentials, ≤10, never fetched) and `image` (`contentType` + `sha256`); `AlbumEnrichment` gains
  optional `genres` and release-group `links`, `TrackEnrichment` gains optional `genres`. New fields
  are optional so pre-ADR-0028 rows still decode. `ENRICHMENT_ALLOWED_HOSTS` adds exact hosts
  `en.wikipedia.org` and `upload.wikimedia.org` (keeping `coverartarchive.org` listed; no Cover Art
  Archive image is downloaded because its redirects leave the exact allow-list). The client gains
  `fetchBytes(url, { maxBytes })` (2 MiB image cap); images must be exact
  `image/jpeg`/`image/png`/`image/webp` matching magic bytes, are stored atomically under
  `derived/enrichment/artist/<sha256>.<ext>`, and `library.gc` prunes unreferenced files
  (`GcResult.orphanEnrichmentImages`). Wikipedia failures are best-effort and log only stable
  identifiers (`entityType`, `stage`, `reason`); extract sanitising strips Unicode control and
  format characters and bounds raw input, stored payloads are re-sanitised on read, image links
  reject non-default ports, and GC also prunes stale `.part-` image files. New authenticated route
  `GET /artists/{artistId}/image` (`getArtistImage`) serves cached bytes with `ETag`,
  `If-None-Match` → 304, `Cache-Control: private, max-age=86400` and 404 `details.reason: no_image`,
  sharing the cover-art 600/min per-account bucket. The desktop loads the photo through the
  loopback media proxy with a monogram fallback and shows description, aliases, genres, members and
  safe links in the Metadata facts (links open through the preload/main external-link path, whose
  allow-list adds the curated enrichment hosts). Spotify Web API was rejected (credentials are user
  configuration; terms restrict caching/redistribution). Tests: `packages/enrichment/src/image.test.ts`,
  `packages/enrichment/src/musicbrainz.test.ts`, `apps/worker/test/integration/enrichment.test.ts`,
  `apps/api/test/integration/artist-image.test.ts`,
  `apps/api/test/security/enrichment-ssrf.test.ts`,
  `apps/desktop/src/renderer/src/components/EnrichmentPanel.test.tsx`,
  `apps/desktop/src/renderer/src/components/Artwork.test.tsx` and
  `apps/desktop/src/shared/external-links.test.ts`.

- **Automatic background metadata enrichment (ADR-0027, amending ADR-0024, ADR-0026 and
  ADR-0006).** The worker now backfills `metadata_enrichments` with no user action and no required
  configuration while `ENABLE_ENRICHMENT=true` (default): new low-priority pg-boss queue
  `enrichment.fetch` (`batchSize: 1`, priority -1), swept at worker boot, after every
  `import.upload` and `import.scan`, after `library.gc` and on a 15-minute retry timer; only stored names are sent through
  the shared guarded MusicBrainz client, cached in `metadata_enrichments`, display-only, never
  modifying files/tags and never downloading Cover Art Archive images. The shared client,
  mappers, rate limiter and repository helpers moved to the new workspace package
  `packages/enrichment` (used by both API and worker; deployed in the image). Additive migration
  `0011_metadata_enrichment_attempts.sql` adds `metadata_enrichment_attempts` (`not_found`
  suppressed for 30 days, `unavailable` for 15 minutes; cleared on success/deletion/rescan/GC; the
  worker records `unavailable` and throws for pg-boss retry, records `not_found` and completes).
  `ENABLE_ENRICHMENT=false` registers/sweeps/enqueues nothing. The three `POST
  /artists|albums|tracks/{id}/enrich` routes remain as manual refresh; the desktop Metadata
  section no longer requires a fetch click (compact empty state, `Refresh from MusicBrainz` only
  when facts exist) and detail queries poll every 5 s while `enrichment` is null under the
  capability/feature gate, for at most a 60 s window per detail view. Rate limiting is per
  process: API manual refresh and worker each serialize at 1 req/s (≤2 req/s combined worst
  case), an accepted limitation of the single-API/single-worker compose topology (revisit for
  multi-process deployments). Stored enrichment payloads are re-sanitised on read (unknown keys
  and wrong-typed fields dropped) and failed-lookup attempts lock the entity row so a
  concurrent delete cannot leave orphan attempt rows.

- **Opt-in MusicBrainz metadata enrichment (ADR-0024).** The server gains an explicit per-entity
  enrichment action, off by default: `ENABLE_ENRICHMENT=false` omits the `enrichment.musicbrainz`
  capability, reports the required boolean `features.externalEnrichment: false`, and the three
  routes answer 404 `not_found` with `details.reason: enrichment_disabled`; the flag is checked
  before the shared rate-limit bucket, so a disabled server spends no quota. Enabling requires a
  non-empty, non-placeholder, single-line printable-ASCII `ENRICHMENT_CONTACT` of at most 200
  characters after trim. `POST /artists/{artistId}/enrich`, `POST /albums/{albumId}/enrich` and
  `POST /tracks/{trackId}/enrich` look up only the selected entity's stored names on MusicBrainz
  `ws/2` (artist name; album title and credited artist; track title and credited artist, no album
  title) and cache the normalised facts in `metadata_enrichments` (migration
  `0010_metadata_enrichment.sql`, composite key `(entity_type, entity_id)`); MBIDs are validated
  as UUIDs, track `lengthMs` is normalised to a non-negative safe integer or `null`, and detail
  reads include an optional `enrichment` object while list responses omit it. Outbound requests
  follow SECURITY §6.6 (HTTPS only, exact host allow-list, public DNS/IP on every hop — IPv6
  global unicast `2000::/3` only, rejecting NAT64/6to4/Teredo/benchmarking/ORCHID/`3fff::/20`/
  `5f00::/16` and other special-use ranges — max 2 revalidated redirects, 5 s timeout, 10 MiB
  cap, 1 req/s, required User-Agent). The enabled routes share one 10 requests/60 s per-account
  bucket (11th call `429 rate_limited` with integer `Retry-After` 1–60 s); API track/album deletes,
  rescan removals and `library.gc` clear cache rows (`GcResult.orphanEnrichments`), and an
  in-flight lookup locks its entity row `FOR KEY SHARE` so a concurrent delete answers 404 and
  stores no orphan row. `decodeStoredEnrichment` treats the `fetched_at` column as authoritative.
  Nothing runs at import and no Cover Art Archive image is downloaded. The desktop shows the
  Metadata panel only when both `enrichment.musicbrainz` and `features.externalEnrichment` are
  present, keyed by entity id, resetting facts/errors and ignoring stale prior-entity responses.
  Tests: `apps/api/src/lib/enrichment.test.ts` (23), `apps/api/src/repositories/enrichment.test.ts`
  (2), `apps/api/test/integration/enrichment.test.ts` (13),
  `apps/api/test/security/enrichment-ssrf.test.ts` (12), `packages/config/src/config.test.ts` (13),
  `components/EnrichmentPanel.test.tsx` (12), `pages/ArtistPage.test.tsx` (7) and
  `lib/capabilities.test.ts` (5).

- **Upload integrity validation and silent FLAC repair (ADR-0025).** Every assembled upload runs
  `preflightTrackLimits` (duration, sample rate, channels; over-limit values fail before ffmpeg as
  non-retryable `import_failed` — `track_too_long`, `sample_rate_too_high`,
  `channels_unsupported`; unparseable metadata continues to validation and `parse_timeout` stays
  retryable) and then decode-validates with the hardened `ffmpeg` spawn (`-xerror`,
  `-protocol_whitelist file`, demuxer from our own detection, decoder `-threads <MEDIA_THREADS>`
  and `-t <maxTrackDurationSec>` before `-i`; `parseTrack` uses the configured duration limit). A
  damaged FLAC is losslessly repaired with the same caps (encoder `-threads` after `-c:a flac`)
  into a temporary file beside the staged upload in `data/inbox/<uploadId>/`, re-validated, then
  moved into the library with its new `sha256`/size and tags/cover/duration preserved; re-uploading
  the pre-repair bytes repairs again to the same digest and dedupes against the existing track
  (same `trackId`, one row and one file). Unrecoverable or non-FLAC corrupt files fail with
  non-retryable `file_damaged` and the upload row shows `Damaged` with the one-line message `This
  file is damaged and could not be repaired.` and no Retry. Infrastructure failures (spawn error
  or missing binary, validation/repair/recheck timeout `ETIMEDOUT`, external signal kill including
  `SIGKILL`, `ENOSPC`/`EACCES`/`EROFS`/`EIO`/`ENOMEM`/`EMFILE` stderr, non-`ENOENT` stat/hash
  errors) throw `IntegrityUnavailableError` → retryable `import_failed`, never `file_damaged`, and
  no repair runs after a validation timeout or signal kill; `timedOut` is set only by our own
  timer. Library rescan remains read-only and now clears removed track/album cache rows. Tests:
  `apps/worker/src/audio-integrity.test.ts` (32),
  `apps/worker/test/integration/import-integrity.test.ts` (11),
  `apps/worker/test/integration/import-analyze.test.ts` (2),
  `components/UploadRowItem.test.tsx` (1), `lib/errors.test.ts` (39) and
  `lib/upload-summary.test.ts` (5).

- **Smart playlists from patterns in the desktop.** The Playlists page offers `From pattern`
  (by artist, genre, decade, format, recently added, most played): the dialog builds a smart
  playlist's rules with the existing closed vocabulary (`validateRules`), suggests a name bounded
  to 200 characters (`PLAYLIST_NAME_MAX`; long single artist falls back to `By artist: 1 artist`,
  long genres to `By genre: N genre(s)`), validates the trimmed name with `playlistCreateSchema`
  and shows inline field errors (`A playlist needs a name.`, `Playlist names are at most 200
  characters.`), `aria-invalid` and `maxLength={200}`. One submit lock allows one in-flight POST;
  one idempotency key is reused for retries of the same payload and changed when name/rules
  change; inputs disable while busy while Cancel/Close/Escape stay enabled and closing/unmounting
  drops the response, toast, invalidation, `onSaved` and error updates. Posts to the existing
  `POST /playlists`; no new endpoint or rule field. Tests:
  `apps/desktop/src/renderer/src/lib/pattern-playlist.test.ts` (15),
  `components/PatternPlaylistDialog.test.tsx` (4) and `pages/PlaylistsPage.test.tsx` (3).

- **Play/pause button on track thumbnails.** The track table shows a play/pause button over the
  40 px thumbnail on row hover or focus-within (scrim `color.scrim.player`); it plays the row
  without selecting it or opening details, and on the current playing row it swaps to the Pause
  glyph with `aria-label` `Pause <title>`, pausing or resuming without restarting the queue (other
  rows stay Play and switch the queue). A second click of a double-click (`detail > 1`) is ignored
  and the button's double-click plays the row, so double-clicking the thumbnail never leaves an
  idle row current-but-paused. Additive to the existing Enter and double-click play paths.
  Covered by `TrackTable.test.tsx` (6 cases) and the `play` E2E journey.

- **Global Space shortcut and hardware media keys.** `Space` toggles play/pause while a button,
  link, row or the document body has focus (the old handler ignored any target inside a button or
  link), never from a text input, textarea, select or contentEditable element, ignoring
  Alt/Meta/Ctrl/Shift, repeats and IME composition, and `preventDefault` stops a focused control
  from being activated. MediaSession handlers registered once in the player bar (`play`,
  `pause`, `stop`, `previoustrack`, `nexttrack`, `seekto`) plus `MediaMetadata` are the
  authoritative hardware/OS media path when `navigator.mediaSession` exists; DOM `Media*` keydown
  is ignored there (no double invocation) and remains the fallback only without MediaSession,
  working even while a text field or modal scrim has focus. `previous()` uses the registered
  `<audio>` element so button, shortcut and MediaSession `previoustrack` all reset `currentTime`
  to 0 past 3 s (and at queue start) while keeping the current track. `Q`/`U` obey the same
  text-input, modifier, repeat and composition guards. Tests: `App.test.tsx` (4),
  `components/PlayerBar.test.tsx` (2), `lib/keyboard.test.ts` (11), `store/player.test.ts` (15)
  and the `play` E2E journey.

- **Telemetry queue test suite.** `apps/desktop/src/main/telemetry.test.ts` (6 cases) pins the
  existing main-process queue: 10-event / 30 s batching as `POST recordPlaybackEvent` with
  `deviceId` and `source: desktop`, deferred 429/5xx/network retries without dropping the batch,
  clearing on `SignedOut`, and the 200-event cap dropping the oldest.

### Changed

- **Restyled the Now Playing lyrics view with a Spotify-like centred lyric column and
  playback-driven fill.** The lyrics head now shows a compact track identity (40 px artwork
  thumbnail, title, artist) beside the provider and `Refresh lyrics` control. Synced lines are
  centred in a size/colour ladder (`display-md` active `text.primary`, `title-lg` `text.secondary`
  near, `title-sm` / `body-md` `text.tertiary` further out) over generous block padding and a
  vertical edge fade mask, with the active line settling in via transform and an `aria-hidden`
  duplicate layer revealed left-to-right (`clip-path` driven by a `--lyric-progress` custom
  property in the existing rAF loop) as each line is sung; paused seeks update both the line and
  the fill, and reduced motion drops the rAF loop and fill layer for a static active line and
  instant scroll. Plain-only lyrics, instrumental/empty/loading/error states share the centred
  language; added the additive `gradient.lyric-fade` mask token (`design/tokens.json`, regenerated
  design-tokens dist).

- **Afterglow visual language v2.0.0 (ADR-0030).** Accepted
  [ADR-0030](docs/adr/0030-afterglow-visual-language.md): replaces `design/DESIGN.md` §1.1 R3/R4
  flat restraint with the Afterglow depth-and-motion policy and restores tokenised gradients,
  glass, glow and ambient colour ([design/tokens.json](design/tokens.json) v2.0.0, amending
  ADR-0009). The deep ink palette, artwork-derived ambient colour, `gradient.*`, `color.glass.*` /
  `glass.*`, `shadow.glow-berry|glow-iris|pop`, display/UI/mono font roles, five motion durations
  (120/200/320/520/880 ms) with out/spring/in-out/snap easings and radii 6–34/pill are normative
  in [design/DESIGN_SYSTEM.md](design/DESIGN_SYSTEM.md); glass is limited to floating layers over
  a scrim with an opaque fallback, and ambient motion pauses with playback or reduced motion.
  Updated [design/DESIGN.md](design/DESIGN.md) §1.1, §3.1 (Home at `/`, `/tracks` addressable,
  Now Playing overlay, command palette `⌘K`/`Ctrl+K`, importer drawer), §4 inventory, §8.1
  computed contrast evidence, §9 density and §10 anti-patterns; [AGENTS.md](AGENTS.md) §2.5/§3;
  the ADR index and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §8.2/§13. `design/mockup.html`
  is replaced by a copy of the curated `design/redesign-v2.html` prototype (kept as the proposal
  artifact), and the README/docs links describe it as the Afterglow interactive prototype. Also
  adds the 2026-12-23 visual-baseline note in `docs/qa/TESTING.md` §7.3 that the four committed
  captures remain pre-Afterglow. No backend, OpenAPI, schema, route or playback-state change.

- **Metadata panel presentation on Album, Artist and Track detail.** The enrichment facts no
  longer reuse the plain stats list (`.stat-list` / `.stat-row`): they sit in a `.metadata-card`
  (`surface.default`, hairline border, `radius.md`) with a responsive fact grid whose terms are
  `label-xs` labels over `body-sm` values, numeric facts in `numeric-md`, list facts (tags,
  genres, aliases, members, ISRCs) as wrapped neutral chips, safe external links as
  `.metadata-link` pills with an `aria-hidden` `ExternalLink` glyph, and the artist biography as
  a `body-sm` paragraph above the grid. Fact content, gates, error lines and refresh behaviour
  are unchanged; no token was added (`design/DESIGN_SYSTEM.md` §7.17).

- **MusicBrainz metadata enrichment is enabled by default (ADR-0026, amending ADR-0024 and
  ADR-0006).** `ENABLE_ENRICHMENT` now defaults to `true`: a stock server advertises
  `enrichment.musicbrainz`, reports `features.externalEnrichment: true`, serves the three
  `POST /artists/{artistId}/enrich`, `POST /albums/{albumId}/enrich` and
  `POST /tracks/{trackId}/enrich` routes, and the desktop detail screens show the Metadata panel.
  `ENRICHMENT_CONTACT` defaults to the project URL `https://github.com/ToguDV/BerryDisco`
  (`DEFAULT_ENRICHMENT_CONTACT`) when unset, empty or blank; an explicit contact is still validated
  (non-placeholder, single-line printable ASCII, ≤200 characters after trim).
  `ENABLE_ENRICHMENT=false` restores the disabled server (capability absent,
  `features.externalEnrichment: false`, routes 404 `not_found` with
  `details.reason: enrichment_disabled` before spending quota). Every other ADR-0024 rule is
  superseded by ADR-0027: stored names only, guarded outbound client (§6.6), cached in
  `metadata_enrichments`, no lookup in the import transaction, shared 10/min per-account bucket.

- **Player dock waveform seek, scratchable vinyl, picker and focus polish.** The dock seek is now
  the compact waveform from Now Playing (56 deterministic bars from the track id, `gradient.warm`
  played bars, `color.glass.bg-active` unplayed, an always-visible playhead thumb); the real
  `input[type=range]` (`aria-label="Seek"`, `aria-valuetext`) stays underneath as an invisible
  layer so pointer, keyboard and Playwright seeking keep working. While the seek is dragged the
  `<audio>` element is muted, `onTimeUpdate` does not overwrite the preview, and the target is
  committed once on release (a track change mid-drag restores the output). The Now Playing vinyl
  is drawn as a real record (fine groove bands, wider track gaps, lacquer sheen that turns with
  the disc, a 38 % printed label and spindle) and is a vertical `role="slider"` scratch control
  (`Scratch record`): dragging up/down or holding `↑`/`↓` bends `playbackRate` across 0.5–1.75×
  with `preservesPitch=false` and turns the disc with the gesture; release restores 1× and the
  CSS spin resumes from the same angle, and a track change or unmount restores the transport.
  Native `<select>` pickers paint an Afterglow popup through `appearance: base-select` /
  `::picker(select)` inside `@supports (appearance: base-select)` (no Chromium blue menu) with a
  token chevron, `surface.overlay`, `surface.selected` hover/checked rows and a `berry.400`
  checkmark, falling back to the existing option rules without base-select. Input-like controls
  (fields, search bars, pickers) dropped the exaggerated 2 px outline + halo on focus and use the
  1 px `component.input.border-focus` + `component.input.bg-focus` state only; the 2 px
  `:focus-visible` ring stays for buttons, links, rows, toggles and sliders. Tests:
  `components/NowPlaying.test.tsx` 12→15, `components/PlayerBar.test.tsx` 7→9, new
  `lib/scratch.test.ts` (3) and `lib/waveform.test.ts` (2); docs `design/DESIGN.md` §4/§6.2,
  `design/DESIGN_SYSTEM.md` §7.2/§7.8/§7.16/§7.19, `docs/qa/TESTING.md`. No token added.

- **Genre and Format filters restyled and aligned.** The Tracks page selects use the shared
  token-only `Select` wrapper: native `<select>` with the input skin and a token-coloured
  `ChevronDown`, options on `surface.overlay`; heights align with the other filter controls. No
  token was added to `tokens.json`. Documented in `design/DESIGN_SYSTEM.md` §7.16. The collapsed
  sidebar toast offset now uses `space.6` matching DESIGN_SYSTEM §7.10.

- **Sidebar server box removed.** The library badge at the bottom of the sidebar (server name,
  version, online dot, track count) is gone; server identity (name, address, version), limits,
  capabilities, codecs and storage live on Settings → Server from `/server/info` and
  `/server/stats` (cached info comes from the session snapshot and a failed fetch shows the
  query's error banner with Retry; there is no explicit online/offline status or last-checked
  timestamp). `design/DESIGN.md`, `design/DESIGN_SYSTEM.md`, `design/mockup.html` annotations,
  `CHANGELOG.md` and §7.3 of `docs/qa/TESTING.md` are corrected, and `offline.spec.ts` no longer
  asserts a sidebar online/offline badge.

- **Contract, schema, docs and ADR sync.** `docs/api/openapi.yaml` and its generated types/route
  table gain the three enrich operations (with `enrichTrack` narrowed to stored title and credited
  artist), the enrichment schemas, `enrichment` on detail reads and `file_damaged` in
  `ImportError.code`; `docs/api/API.md` documents both plus the shared 10/min enrich bucket;
  migration `0010_metadata_enrichment.sql` and `packages/db/src/schema-snapshot.json` add
  `metadata_enrichments` (snapshot now 21 tables / 176 columns / 74 indexes, including the two
  `0010_audit_*` migrations' album-year indexes and `track_features` CHECKs); the additive
  `file_damaged` enum widening is waived finding-by-finding in `scripts/oasdiff-err-ignore.txt`
  alongside `method_not_allowed`. ADR-0024 and ADR-0025
  are recorded and indexed with completed follow-ups struck; ADR-0004 records the enrich bucket
  amendment; ADR-0021 and `docs/ops/DEPLOYMENT.md`/`OBSERVABILITY.md`/`.env.example` describe
  import decode validation/repair CPU and `MEDIA_THREADS` caps (pre-ADR-0025 per-700 MB estimates
  marked for re-measurement). SECURITY §3.1/§5.3/§6.5/§6.6/§10/§11/R10, ARCHITECTURE §2 D5/§5/§6/
  §7/§8/§13, PRODUCT_SPEC §6/§6.1/§7.3/§7.11/§11, ROADMAP M3, TESTING (all counts from
  `npx vitest list`: 117 files / 1046 cases, 73 unit + 17 security + 27 integration; jsdom census
  corrected to 12 jsdom files, keyboard included; 9 listed no-DOM files; desktop line-floor slack
  ~441; coverage re-measured 2026-12-21 at global 70.11/56.83/63.18/67.54 and desktop
  52.27/42.60/45.37/50.61), DESIGN.md/DESIGN_SYSTEM.md and DEPLOYMENT env vars are synced.

### Security

- **`semver` 7.x overridden to 7.8.6 for GHSA-rfgr-cjwv-66j6.** The advisory (ReDoS in range
  parsing, moderate, published 2026-12-21) covers `semver >=7.0.0 <7.8.6`; the desktop's
  `electron-updater` and `electron-builder` trees carried 7.7.4. `pnpm-workspace.yaml` overrides
  `semver@^7.0.0` to `^7.8.6`; the 5.x/6.x copies in `electron-builder`'s tree are outside the
  range and keep their major. `pnpm audit:check`: 0 findings.

### Fixed

- **First lyrics load showed "Could not load lyrics" until Retry.** The API's structured error
  `details` (the `lyrics_pending` reason on the 404 from `GET /tracks/{id}/lyrics`) was dropped
  at the main-process IPC boundary and on `QueryError`, so the renderer saw only the `not_found`
  code and never entered its 1.5 s poll window. `IpcFailure` now carries an optional `details`,
  `fromApi()` forwards it, and `QueryError` exposes it; `lyricsStatus()` and `useLyrics` read
  `details.reason` first and fall back to the message. The view now transitions from "Loading
  lyrics" to the lyrics on the first play without a Retry click. Covered by the structured-reason
  cases in `lib/lyrics.test.ts`, the pending-poll test in `NowPlaying.test.tsx` and the
  `details`-forwarding assertion in `main/ipc.test.ts`.

- **Track thumbnails and album cards showed monograms for albums with only an enrichment
  cover.** `Album`, `Track`, `AlbumStat` and `TrackStat` gain a required boolean presence flag,
  `hasExternalCover`, derived from the cached enrichment payload the way `GET /albums/{albumId}/cover`
  reads it (list reads join `metadata_enrichments` for it, since they omit `enrichment`), so a
  downloaded file with no embedded artwork still renders its album's cached cover. A new
  `TrackArtwork` component resolves a track's thumbnail embedded first, then the album's external
  cover, then the monogram, and every track surface uses it (`TrackTable`, Now Playing, the
  player dock, the vinyl, track detail, playlists, Home, For You, Needs review, stats and the
  picker); `AlbumArtwork` reads the flag instead of `enrichment.cover`, so album cards on the
  Artists, Albums, Home, Search and Stats screens show the external cover, and the Album page
  hero and the Artist/Genre/Home ambient backgrounds follow the same order. Guarded by
  `apps/desktop/src/renderer/src/components/Artwork.test.tsx` and
  `apps/api/test/integration/album-cover.test.ts`.

- **Rankings and artist lists showed monograms instead of artwork.** `Artist` (list and detail
  reads), `TrackStat`, `AlbumStat` and `ArtistStat` gain a required boolean presence flag —
  `hasImage` on `Artist`/`ArtistStat`, `hasCover` on `TrackStat`/`AlbumStat` — derived from the same
  rows that `GET /artists/{artistId}/image`, `GET /tracks/{trackId}/cover` and the album cover flag
  read, so a client requests the media route only when it can answer 200. The desktop Stats
  rankings (top tracks, albums, artists), the artists grid, search artists, the Home artist rows
  and the Artist page's related-artist cards now pass the flag and load the real cover or photo
  through the media proxy, keeping the monogram fallback only when the flag is false or the image
  fails. The fallback itself was misaligned: `.av` never centred its glyph (only `.art` did) and
  used `2.25em` of whatever font size the row inherited, so the letter sat at the top of the
  circle, clipped; `.art, .art-cover, .av` now share `display: grid; place-items: center` and
  thumb/row tiles pin the monogram to `typography.title.sm`/`typography.title.md`. Tests:
  `apps/desktop/src/renderer/src/pages/StatsPage.artwork.test.tsx`,
  `apps/api/test/integration/stats-resume.test.ts`,
  `apps/api/test/integration/library.test.ts`.

- **Dock seek showed no playback position.** The old `.seek` range painted its fill from a
  `--seek-fill` custom property nothing ever set, so the berry fill stayed at 0 % and only a
  hover-only thumb hinted at the playhead. The dock seek is now the compact waveform above with
  played bars and an always-visible thumb, and dragging it mutes the stream until release instead
  of seeking audibly mid-drag.

- **Enrichment gate, cache lifecycle and outbound guard.** The disabled check now precedes quota
  consumption (every disabled call answers 404 `enrichment_disabled`), the three enabled routes
  share one 10/min per-account bucket with a tested 429/`Retry-After` contract, `ENRICHMENT_CONTACT`
  rejects CR/LF, control and non-printable bytes at boot, IPv6 outbound validation rejects NAT64,
  6to4, Teredo, benchmarking, ORCHID and other special-use ranges, MusicBrainz MBIDs are UUIDs and
  `lengthMs` is normalised, `fetched_at` column wins over payload timestamp, and track/album
  deletion, rescan and GC clear cache rows while an in-flight lookup racing a delete returns 404
  without writing an orphan. Tests listed in Added above.

- **Import integrity classification and limits.** Validation/repair timeouts, external signal
  kills, infrastructure stderr markers and failed stat/hash reads are retryable `import_failed`
  instead of non-retryable `file_damaged`, never trigger a repair after a validation kill/timeout,
  and both ffmpeg passes now carry `MEDIA_THREADS`/`maxTrackDurationSec` caps while preflight
  limits reject over-limit uploads before decoding. Tests listed in Added above.

- **Desktop media keys, Previous, shortcuts, thumbnails and stale panels.** MediaSession is the
  single authoritative transport path (DOM fallback suppressed to avoid double invocation), the
  Previous command resets the real audio element past 3 s, Space/q/u refuse modifiers, repeats
  and IME composition while DOM media-key fallback still works through an open modal, thumbnail
  double-click plays instead of toggling off, `EnrichmentPanel` is keyed and ignores stale entity
  responses, and the collapsed-sidebar toast offset matches `space.6`. Tests listed in Added.

- **`Space` now works as play/pause when a button or link has focus.** The shell keyboard handler
  used to return early for any target inside `button, a`, so a focused player, nav or toolbar
  control swallowed the shortcut; the extracted `lib/keyboard.ts` decision gives `Space` to the
  transport except on text fields and prevents the focused control from being activated. See the
  Added entry above for the media keys.

- **2026-12-20 persistence, documentation and architecture audit (17 findings, 1 refuted).** Six
  finder agents across three axes reported 18 findings; each faced three adversarial refuters
  (evidence, materiality, prior art) and 17 survived. Every surviving finding now has a guard test
  that failed on `48ac86b` and passes on the fix; the evidence, reproduction commands and
  resolutions are in [`docs/qa/AUDIT_2026_12_20.md`](docs/qa/AUDIT_2026_12_20.md). Code and data:
  `withIdempotency` takes a Postgres session advisory lock on the Idempotency-Key and runs the
  handler on the reserved connection, so two overlapping deliveries of one key leave one row and
  one `import.upload` job (PERSIST-1); the chunk `PUT` commits `upload_chunks` only after the file
  is renamed into place, inside one transaction (PERSIST-2); `markUploadCompleted` +
  `createImportJob` are one transaction and a failed enqueue is compensated instead of leaving a
  permanently `queued` job (PERSIST-3); `GET /uploads/{id}`, chunk `PUT` and `POST /complete`
  answer the documented `404` for an expired or cancelled session every time, not only once
  (ARCH-1); album lists sorted by year get the two `0010_audit_albums_index.sql` indexes, and
  `track_features` gets the documented `done`/`failed` row CHECKs (PERSIST-4, PERSIST-5, 73
  indexes in the snapshot); `ErrorCode` derives from the generated OpenAPI types instead of a
  hand-written union missing `method_not_allowed` (ARCH-2); `genrePatchSchema` is bounded at 120
  like the document (ARCH-3); `headersTimeout` 10 s, `requestTimeout` 30 s, `keepAliveTimeout`
  72 s and `pluginTimeout` 10 s are installed instead of Node's defaults, and SECURITY §7.5 states
  the installed `requestTimeout` because Node cannot raise it per route (ARCH-4); the desktop API
  paths guard now resolves every renderer path literal against the generated route table
  (ARCH-5); the fifteen OBSERVABILITY §3 log events are a closed `LOG_EVENTS` enum in
  `packages/contracts` and are emitted with their documented levels and fields (DOC-1);
  `GET /health/ready` is documented as the authenticated, per-account route it is (DOC-2); the dead
  `LOG_RETENTION_DAYS` and `FFPROBE_PATH` knobs are gone and SECURITY §10 states the real json-file
  rotation instead of a 14-day promise (DOC-3); PRODUCT_SPEC AC-06 names `401 invalid_grant` and
  no `refresh_reuse_detected` (DOC-4); DESIGN §3.1 lists the router's real 16 routes and drops
  the stale ADR-0007 gap (DOC-5); API §11, SECURITY §5.3 and TESTING §4.2 list every enforced rate
  limit, with 429 tests for organise plan/apply, search and the tracks delete (DOC-6). Suite: 102
  files / 879 cases green.

- **`pnpm dev:desktop` no longer shares the installed client's Electron profile.** A packaged
  build and `electron-vite dev` both resolve `app.getName()` to `@berrydisco/desktop` (package.json
  `name`, no `productName` in the packaged asar), so both defaulted to
  `~/.config/@berrydisco/desktop`: the dev launch inherited the release client's server URL
  (`config.json`), refresh token (`refresh.bin`) and device id, restored that session, and signed
  in to whatever server the installed app last used instead of the local stack — the dev-only
  server prefill never applied because `GateScreen` skips the connect step when a `serverUrl` is
  stored. `scripts/dev-stack.sh` now exports `BERRYDISCO_USER_DATA_DIR=/tmp/berrydisco-dev/userdata`
  (the E2E seam from ADR-0020, overridable with `BERRYDISCO_DEV_STATE`), so the dev profile is
  throwaway and the release profile is untouched ([`CONTRIBUTING.md`](CONTRIBUTING.md),
  [`docs/ops/DEPLOYMENT.md`](docs/ops/DEPLOYMENT.md) §2).

- **Enrichment survives transient MusicBrainz 503s (ADR-0027/0028 follow-up).** MusicBrainz
  intermittently answers `503` ("web server is busy") from its public load balancers; the guarded
  client now retries transient `429/500/502/503/504` responses up to 4 attempts with exponential
  backoff (1 s, 2 s, 4 s) increased to `Retry-After` when present, each through the same
  per-process 1 req/s limiter, and still maps a persistent failure to `http_error` without
  leaking the body. A 15-minute worker sweep timer retries `unavailable` lookups after a
  15-minute attempt window instead of waiting for the six-hourly GC. The `Refresh from MusicBrainz` button and the worker backfill therefore stop
  failing on a single bad response.

- **Artist biographies and photos resolve when MusicBrainz has only a Wikidata link.** Daft Punk
  and similar artists carry `wikidata` and `free streaming` relations but no `wikipedia` relation;
  the artist lookup now resolves the enwiki sitelink through `www.wikidata.org` and falls back to
  its English description, accepts Wikipedia thumbnails from `thumb.wikimedia.org` as well as
  `upload.wikimedia.org`, and maps `free streaming`/`streaming`/`social network` relations to
  curated host types (Spotify, Apple Music, Deezer, Tidal, SoundCloud, X/Twitter, Facebook,
  TikTok, etc.). The Metadata panel only renders links the desktop allow-list will open, so a
  homepage on an arbitrary host is no longer a dead click. Tests updated for retries, Wikidata
  fallback, new hosts and link filtering.

- **Sidebar navigation broke in the dev client (ADR-0028 follow-up).** The external-link preload
  interceptor also caught `http://` anchors; because the Vite dev renderer serves from
  `http://localhost:…`, every internal React Router `<Link>` resolved to an `http://` URL, was
  passed to the external-link allow-list and cancelled, so no sidebar item navigated. The
  interceptor now leaves links on the app's own origin to the router and only forwards external
  `http`/`https` links (`apps/desktop/src/preload/links.ts`, regression test in
  `apps/desktop/src/preload/links.test.ts`).

- **`pnpm dev:desktop` failed when the dev Postgres container was stopped.** `scripts/dev-stack.sh`
  looked for Postgres only among running containers, so a `berrydisco-dev-db` left over from a
  previous run (`Exited`) was invisible to it and `docker run --name berrydisco-dev-db` aborted on
  the name conflict. The script now restarts the existing container in place (keeping its data)
  and only creates one when none exists; the header comment says so.

- **Fix: thumbnail play button was hidden behind real cover art.** `.track-play` had
  `z-index: auto` while `.art img` is `z-index: 1`, so on tracks with a cover image the scrim and
  Play/Pause glyph painted underneath it and only appeared on rows without artwork. The button
  now sits at `z-index: 2`, above the cover, in both the library track table and the playlist
  tracklist.

### Upgrading

- **Back up first.** Dump the database before pulling: migrations are forward-only, so a rollback
  across a schema change needs the pre-upgrade dump (`docs/ops/DEPLOYMENT.md` §8.1, §8.3).
- **Upgrade the `api` before the `worker`.** The API applies migrations `0010`–`0014` at boot
  inside `pg_advisory_lock` (`metadata_enrichments`, `metadata_enrichment_attempts`, the
  enrichment fallback columns, `soulseek_downloads`, `track_lyrics`); the worker refuses to
  start when the schema is ahead of its binary. Bring `api` up, wait for `healthy`, then bring
  `worker` and `caddy` up (`docs/ops/DEPLOYMENT.md` §8.2).
- **Pin `BERRYDISCO_TAG=1.1.0`** in `.env`: `latest` is published, but consuming it means an
  unattended `pull` can migrate the database.
- **Two outbound features are on by default now.** `ENABLE_ENRICHMENT=true` sends stored
  artist/album/track names over HTTPS to MusicBrainz, Deezer, Wikipedia/Wikidata and Wikimedia
  (`ENRICHMENT_CONTACT` defaults to the project URL), and `ENABLE_LYRICS=true` sends the track
  title, artist and duration to lrclib.net and api.lyrics.ovh. Set either to `false` for an
  offline-only server; both then drop their capability, routes and queue.
- **Soulseek stays off** (`SOULSEEK_ENABLED=false`). Enabling it needs a slskd companion
  (`SOULSEEK_BASE_URL`, a 16–255 character `SOULSEEK_API_KEY`) as described in
  `docs/ops/DEPLOYMENT.md`.
- **Import CPU caps.** `MEDIA_THREADS` (default 1) and `MAX_TRACK_DURATION_SEC` bound decode
  validation, FLAC repair and the transcode cache; keep 1 on a Pi 5.
- **Dead knobs removed.** `LOG_RETENTION_DAYS` and `FFPROBE_PATH` are gone from
  `.env.example`; leftovers in an existing `.env` are ignored.

### Known issues

- **Every desktop build is unsigned.** There is no macOS Developer ID or Windows code-signing
  certificate, so macOS takes the manual-approval path and the updater shows its unsigned-build
  dialog before an update installs (`docs/product/PRODUCT_SPEC.md` §6.1).
- **No Android client and no APK.** The React Native client is removed
  ([ADR-0023](docs/adr/0023-desktop-only-client.md)); releases ship the Linux `.deb` and AppImage,
  the Windows `.exe` and the macOS `.dmg`, all unsigned.
- **Optional features stay off by default:** the transcode cache needs `TRANSCODE_ENABLED`,
  Prometheus metrics need `METRICS_ENABLED` plus `METRICS_TOKEN`, and Soulseek needs
  `SOULSEEK_ENABLED` plus a slskd companion. TOTP is not shipped, and the upload bandwidth cap
  is deferred by the owner (`docs/product/PRODUCT_SPEC.md` §6.1).
- **Live Soulseek network verification is owner-only (A29):** CI exercises search, download and
  import against an injected fake companion; one real search plus a completed download through
  the `soulseek` compose profile with the owner's account is unverified until that run.
- **The `visual` E2E baselines are stale (A8, owner-only):** the four committed screenshots were
  taken before the bundled type faces and the Afterglow visual language, so
  `pnpm test:e2e:visual` is expected to diff until they are re-taken in a visible window.
- **The capped analysis sweep (A2) is still open**, and `docs/product/PRODUCT_SPEC.md` §6.1 lists
  the remaining owner-only observations (Pi 5 numbers, clean-VPS first play, a real-install
  rollback, a restore against the owner's backup target, the upgrade against a copy of the
  dogfood database).

## [1.0.0] - 2026-12-15

First stable release, tagged at M2 exit ([`docs/product/ROADMAP.md`](docs/product/ROADMAP.md)
M2): the desktop client connects, logs in, uploads, browses, plays, edits and organises a
library against the server end to end. The 30-day M2 dogfood is complete and was satisfactory
(owner, 2026-12-10). macOS/Windows signing and notarisation remains an **owner-deferred
exception** ([`docs/qa/TESTING.md`](docs/qa/TESTING.md) §12.1) and nothing in this section claims
a build is signed. The Android client is removed (see Removed below): BerryDisco ships one
client, the Electron desktop app ([ADR-0023](docs/adr/0023-desktop-only-client.md)).

### Added

- **One redaction implementation shared by the API and the desktop drift guard (2026-12-14 audit, ARCH-3).** `@berrydisco/redact` (`packages/redact`, no workspace dependency) holds `redactUrl`/`redactText`/`redactRequest`/`redactError`; `apps/desktop/src/main/logger.test.ts` imports the package instead of `apps/api/src/lib/redact.ts`, and `packages/test-utils/src/layering.test.ts` now resolves relative specifiers so an up-and-over path cannot cross an application boundary again. The same file gains the "no SQL in routes" guard (ARCH-7); `packages/db/src/sort-indexes.test.ts` and `scripts/docs-truth.test.ts` add the list-sort index guards (PERSIST-1) and the document-vs-tree guards (DOC-1…DOC-8, ARCH-2).
- **Register re-stated after the second-pass sweeps (2026-12-12).** TESTING §12.1 now carries
  one row per A-number in one unambiguous state (Closed with date, evidence and command;
  Owner-only, registered once in PRODUCT_SPEC §6.1; or Open with the exact missing step).
  One bullet per concern follows; no sweep-rejected claim below is labelled closed.
- **A2 (analysis) — open.** The 2 000-track capped sweep was not run (≈2 h at the measured
  16.27 tracks/min; the 20 000-track stress figure would be ≈20 h); registered Open, not
  owner-only, in PRODUCT_SPEC §6.1/ROADMAP M4 exit 1.
  Its quality half stays closed at the stated 12-track sample (TESTING §6.1). The final
  debt-fix commit on this branch does not close it and claims no closed register.
- **A15 (audit findings) — closed 2026-12-12.** All five upgrade groups landed (tar/glob/
  minimatch overrides, Vitest 4, css-what override, Zod 4) and `pnpm audit:check` reports
  root 0 / mobile 0 findings; the 41 exceptions were deleted (TESTING §12.1).
- **A14 (CI job table) — closed 2026-12-12.** TESTING §9 gained the missing `publish-image`
  row, verified against `ci.yml`'s job list.
- **A20 (perf gate) — closed 2026-12-12.** `LOADTEST_FAIL_ON_MISS=1` is scoped to the run
  step (the seed step split out, no flag) and `perf-report.json` is uploaded on failure;
  deliberate-miss re-recorded on the fixed shape exits 1 (TESTING §12.1).
- **A21 (compose smoke) — closed (local half) 2026-12-12.** The nightly `compose-smoke`
  sequence ran locally against a locally built image on the shipped compose file: ready with
  the login token, the three fixtures seeded, `Range` answered 206. Pulling the published
  image and observing the hosted job stay owner-only (O9/O12, TESTING §12.1).
- **A22 (docs rendering) — closed locally 2026-12-12.** `node scripts/check-mermaid.mjs --render`:
  8 blocks rendered with `@mermaid-js/mermaid-cli@11.12.0`, exit 0. Hosted observation stays O12.
- **A23 (schemathesis) — closed (local half) 2026-12-12, re-earned on two seeds.** Fresh
  compose stacks from a HEAD-built image, pinned schemathesis 4.35.3: seed 101 exit 0
  (86,728 cases passed) and seed 202 exit 0 (84,604 passed), 55/55 operations, four warnings
  on both runs (TESTING §5/§12.1). The earlier single-seed green claim did not reproduce
  independently (ST302 on DELETE /playlists) and is superseded by these two runs; the 404 is
  documented behaviour with a per-operation allowance. Hosted observation stays owner-only O12.
- **A24 (Trivy) — owner-only.** Trivy runs in the `image` job and on the pushed digest before
  signing; the local baseline (55 fixable HIGH/CRITICAL worked to 0 on the rebuilt image,
  2026-12-11, SECURITY §9) is local evidence only — the missing thing is one observed hosted
  `image` run and one `publish-image` run, registered as O12 (TESTING §12.1).
- **A26 (image upgrade) — closed (local half + nightly job) 2026-12-12.**
  `bash scripts/upgrade-smoke.sh --image 0.1.0 0.1.1` ran locally green (ids unchanged,
  migrations 5 → 11 stable across an api restart, Range 206); the nightly `upgrade-smoke`
  job runs the same command across the latest two tags from its own checkout (the exact job
  body re-run on this host, exit 0). ROADMAP M2 exit 5 is met except the dogfood-database
  copy; that and the O3 real-install rollback are owner-only (DEPLOYMENT §12.8).
- **A6/A7 (contract examples) — closed 2026-12-12.** The readiness-503 example matches the
  shipped nested body and `ReadinessStatus` now describes both check states (database down
  carries `detail`, no `latencyMs`; `detail` declared on jobs too); the cursor `q` gate
  recomputes the 16-hex `queryFingerprint` (TESTING §12.1).
- **A16 (ANALYZE proof) — closed 2026-12-12, browse-p95 re-run blocked.** The integration
  case runs a real `import.scan` through a recording client (exactly one `ANALYZE` per bulk
  table, none on a no-op rescan); a capped-stack `bench:load` re-run was not taken in this
  pass and is recorded blocked, not claimed (TESTING §12.1).
- **A28 (load-test overlay trap) — closed 2026-12-12.** DEPLOYMENT §11 names
  `deploy/loadtest/docker-compose.load.yml`; LOAD_TEST §7.3 points back.
- **A8/A9/A13 (desktop visual/axe/reduced-motion) — A9/A13 closed 2026-12-12, A8 owner-only.**
  A full `pnpm test:e2e:desktop` recorded run is 19/19 green (hidden window, accessibility-
  manual included). A8 steps (2)–(3) stay owner-only: both faces are bundled and the guard
  probes the bundled Bricolage, but the four baselines (taken while the stack resolved to
  Inter) need re-taking on the bundled faces — until then `pnpm test:e2e:visual` is expected
  to diff (TESTING §12.1).
- **A10/A11 (mobile accessibility/coverage) — closed 2026-12-12.** A10: the per-screen
  `assertTargetsAndContrast` pass in the design gate scans all 22 rendered screens (23
  passed) beside the component-level Jest negative controls, and caught the album-card
  `PlayButton` at 44 dp (now 48 dp). A11: `apps/mobile` carries `test:coverage` and the CI
  `mobile` job runs it (TESTING §12.1).
- **A17/A25/A27 — owner-only, not attempted in the sweeps.** Registered once in PRODUCT_SPEC
  §6.1 with the exact missing thing: on-device foreground-service pass (A17), PUID/PGID +
  matched-uid run on the production data directory (A25), restic `sftp:` restore against the
  owner's target (A27). The 2026-12-11 local/scratch evidence in DEPLOYMENT §12.3/§12.5 and
  TESTING §8.2 is the local half only and is no longer labelled closed for these three.
- **Behaviour changes from the schemathesis triage (2026-12-12).** Undeclared methods answer
  405 `method_not_allowed` with an `Allow` header (the code is in the contract's `Error.code`
  enum and in API.md §5, with a desktop UI line); `OPTIONS` answers 200 + `Allow`
  automatically before authentication. Two operations gained documented 409 responses and
  others documented 400s; a non-multipart body on a multipart endpoint answers 415;
  Postgres 22021 maps to 422 `validation_failed` (documented on `GET /search`); `startedAt`
  accepts RFC 3339 offsets. Boundary limits: request headers capped at 64 KiB (431 beyond
  it, SECURITY §7.5) and path-parameter length at 2048, so over-long ids answer the
  documented 400 instead of a router 414. Tooling: Zod 4 and Vitest 4 in both workspaces
  (A15 upgrade groups; behaviour unchanged beyond these lines).

- **`domain/rules.ts` reaches the ADR-0010 100 % branch floor.**
  `apps/api/src/domain/rules.test.ts` (38 cases) drives every field, operator, artist branch
  and compiler fallback through `rulesCondition`, asserting the rendered SQL and the bound
  values separately; the unreachable `artist` case in `expression()` was removed (`expression`
  now takes the field excluding `artist`). Measured twice on 2026-12-10 (`pnpm coverage`,
  isolated `berrydisco_cov_gates` database): `rules.ts` 100 % on every axis (102 lines /
  69 branches), so the `domain/**` floor rises 82/71/100/82 → 100/100/100/100 and the global
  floors rise to the lower of the two runs (57.19 % lines, 76.19 % branches, 80.84 % functions
  → 57/76/80/57 on that branch alone; combined with the desktop renderer suites below the global floors are 59/76/80/59 (combined-tree measurement, rounded down).
- **Desktop renderer component tests, and a coverage floor for `apps/desktop/**`.**
  `@testing-library/react` and `jsdom` are root devDependencies (test-only, so neither reaches
  the production bundle or the packaged app), used through a per-file
  `// @vitest-environment jsdom` docblock so the node-environment suites are unchanged.
  `DeleteTracksDialog.test.tsx` (6 cases) proves the dialog names the track or the count, the
  file deletion is explicit and gated on typing `DELETE`, unchecking it renames the action, and
  cancel closes without calling the mutation; `TrackTable.test.tsx` (3 cases) proves the
  selection bar counts (singular and plural), clears, and opens that dialog through `Remove…`.
  Two consecutive coverage runs measured `apps/desktop` at 33.74% lines (3173/9405), 74.40–74.52%
  branches (927/1246 to 930/1248 across several runs; the branch denominator jitters) and 67.45%
  functions (259/384), against 28.36/73.87/67.24 before; `vitest.config.ts` now gates
  `apps/desktop/**` at 33/74/67/33 (the 74 branch floor sits 0.40 pp under the lowest observed
  run), so `pnpm coverage` goes red on a regression of about 70 desktop lines (one deleted
  renderer suite). The same change raised the global measurement over 158 files / 19 051 lines
  from 57.07% lines / 75.57% branches / 80.84% functions before the suites to 59.73% / 75.71% /
  80.38% after them, so the global floors in `vitest.config.ts` are raised in the same change
  to 59/75/80/59 on that branch alone (59/76/80/59 combined); functions fell because the suites pull 36 more functions into the v8 map
  while covering 25 of them, and the functions floor stays at 80 with that recorded. The desktop
  unit count in `TESTING.md` §2 is now twenty-three files /
  204 cases. No production renderer code changed.
- **Structural schema snapshot, closing the snapshot-equality gap** (`TESTING.md` §3.3, §12.1):
  `packages/db/src/schema-snapshot.test.ts` builds the schema — tables, columns with types,
  nullability and defaults, indexes and primary-key/unique constraints — from the live migrated
  database through `information_schema`/`pg_catalog` (not `pg_dump`, which would pin the Postgres
  version) and compares it against the committed `packages/db/src/schema-snapshot.json` inside
  `pnpm test`, failing with a structural diff when a migration changed a table, column, index or
  primary-key/unique constraint without regenerating the file (views, sequences, triggers, foreign
  keys, check constraints and enum/domain definitions are outside the snapshot). `pnpm schema:snapshot` rewrites the file; the generator measured 20 tables, 170
  columns and 61 indexes on 2026-12-10 (counted from the committed snapshot; the suite passes under `pnpm test`).
- **A desktop packaging smoke of its own, and the first cold-start measurement.**
  `pnpm smoke:desktop` (`scripts/smoke-desktop-package.mjs`) builds the unpacked app, asserts the
  asar carries the main, preload and renderer entries the main process loads and the version in
  `apps/desktop/package.json`, then launches the binary hidden for a 5 s hold and fails on an
  early exit, a missing `desktop.ready`, a visible window (`windowVisible:true`), a renderer
  load that never finishes, or a boot/uncaught failure in its output. With
  `--cold-start=5` it times spawn→first harness IPC per launch and prints the median: **475 ms** on the
  maintainer workstation (2026-12-10, five runs, 456–604 ms; method and host caveat in
  `docs/qa/TESTING.md` §7.4, §6 row updated from "not measured"). It needs a display
  (`xvfb-run -a` headless; that form is unexercised on this host, and only Linux/x64 has been
  run), forces `BERRYDISCO_E2E_WINDOW=hidden`, and stays out of
  `pnpm verify`; the `desktop-package` matrix remains the installer/feed gate.
- **The weekly dependency audit is a real gate, with the findings recorded rather than hidden.**
  `audit-exceptions.json` (repo root) now lists every accepted advisory — GHSA and npm id,
  package, severity, workspace, vulnerable/patched ranges, a one-line reason, an owner and a
  review date staggered across Jan–Mar 2027 (the 22 root `tar` advisories individually, every three days from 2027-01-14) — and
  `pnpm audit:check` (`scripts/check-audit-exceptions.mjs`, logic tested by `pnpm audit:test`,
  which also runs in `pnpm verify`)
  runs `pnpm audit --json` for the root workspace and for `apps/mobile` (its own lockfile,
  ADR-0018) and fails on an unlisted finding, a package/severity/dev-flag or version-range mismatch, a stale entry or an
  expired review date. The `audit` workflow drops `continue-on-error`. Measured 2026-12-10 (`pnpm audit:check`):
  41 findings, all listed — root 32 (8 moderate, 22 high, 2 critical), mobile 9 (8 moderate,
  1 high). Two were instead fixed by upgrading: `drizzle-orm` to `^0.45.2` and `sharp` to
  `^0.35.5` took the root count from 36 (2026-12-10) to 32. The rest stay excepted honestly:
  their patched releases are majors the pinning tools do not declare — `tar` 8, `glob` 14,
  `minimatch` 11, `tinypool` 2, `css-what` 8, `vitest`/`@vitest/mocker` 4, Zod 4 —

- **Track-seeded radio ranks on the stored embedding (ADR-0012 signal 1, closing the recorded
  remaining work).** `similar_to` for a track seed now orders the metadata candidates by cosine
  similarity over `track_features.embedding`, computed by a LATERAL join bounded to that
  candidate set (no pgvector), comparing only rows from the same analysis window and falling
  back to the metadata ordering when the seed track has no comparable `done` row; album/artist
  seeds, the response shape and every `reason` are unchanged. Asserted in
  `apps/api/test/integration/recommendations.test.ts` (cosine order, different-window unscored,
  no-done-seed fallback); ADR-0012, ARCHITECTURE §6, PRODUCT_SPEC §6.1, ROADMAP M4 and API.md
  §15 record the closure.

- **An offline held-out bench for the shipped recency-weighted ranking (M4 exit criterion 4).**
  `scripts/bench-recommendations.ts` (`pnpm bench:recommendations [--week=8]`) builds a seeded
  240-track catalogue and a deterministic synthetic 63-day play history, calls the shipped
  `mostPlayedTrackIds` directly (shared score, decay constant and tie-break; not a copy) as of
  the week-8 (day-56) boundary over training plays only, and prints the completed-only share of
  those 20 played in the following held-out week (any-play alongside; ADR-0012 skips are not
  plays). Measured 2026-12-10 (seed 20261210, week 8): **70.0 % completed-only (14/20; any-play
  also 14/20) against the 30 % target — met at fixture scale on synthetic history**, 21.3 %
  completed baseline (23.8 % any-play), completed-only 45.0-65.0 % across seeds 1, 7, 42, 123 and
  20261211; two runs produce byte-identical JSON. `docs/qa/TESTING.md` §6.2 records the method,
  the choosable `--week` window and the caveat that no real `play_events` history was split;
  `ROADMAP.md` M4 exit 4 and TESTING §12.1 carry the same fixture-scale closure, with the
  real-history run as recorded follow-up. Generator, split, parsing and scoring maths are
  asserted by `apps/api/test/integration/recommendation-bench.test.ts`, which also asserts the
  exact 14/20 and the 30 % floor on the frozen seed.

- **Search latency closed on the capped stack (M3 exit criterion 1, first half).** `GET /search`
  now bounds tracks-group candidate generation per branch (exact branch ranked by `ts_rank` inside
  a lowest-id margin, trigram branches capped by `<->` distance through migration
  `0008_search_gist_indexes.sql`, margins tie-completed by id, final order `score DESC, id ASC`),
  so scoring runs over at most the capped candidate set instead of every `search_doc @@ tsq` /
  `%` match. Re-measured 2026-12-10 on the capped stack (LOAD_TEST §8 steps 1–6, then
  `pnpm exec tsx scripts/load-test.ts --run --browse-under-import`): **search p95 63.7 ms over
  229 requests (worst query kind 68.6 ms), 0 empty results, 0 top-3 misses**, against the 200 ms
  target; the pre-fix run5 measurement was 990.9 ms. The same combined run re-measured browse
  while 200 files imported at p95 25.0 ms over 801 requests (200/200 imported). Full numbers,
  the disclosed recall decision (rows outside every branch cap cannot appear) and the ranking
  assertions are in `docs/qa/LOAD_TEST.md` §7.5/§7.7.

- **A browse-under-import phase for the load generator, and the M3 exit criterion 1 half it
  closes.** `scripts/load-test.ts` gains an opt-in phase (`--browse-under-import`,
  `--browse-under-import-only`, or `LOADTEST_BROWSE_UNDER_IMPORT=1`; off by default, so existing
  runs do not change) that queues 200 real files through the upload endpoint at a paced enqueue
  rate (2/s, at most 8 pending, so the shared 600/min `auth-read` window cannot refuse browse
  reads) while a browse client keeps its 250 ms cadence. Measured 2026-12-10 on the capped
  stack (1 CPU / 1 GB for api, worker and postgres) against the 20k catalogue: **browse p95
  23.5 ms over 798 requests (0 errors, 0 × 429) while 200/200 files imported in 199.7 s
  (60.1/min)** — the 250 ms half of M3 exit criterion 1 is met on this fixture, with no
  browse-visible head-of-line blocking. The imported files are the small committed fixtures and
  the enqueues are paced; both caveats and the full numbers are in `docs/qa/LOAD_TEST.md` §7.7,
  and `ROADMAP.md`'s M3 exit criterion 1 annotation is updated to match.

- **Windowed audio analysis behind `ANALYSIS_WINDOW_SECONDS` (default 20), and the ADR-0012
  budget corrected with the measured cost.** Decode + essentia + embedding over a whole 180 s
  track costs 10.28 s/track steady-state on the measuring host (28.9 s through the 1 CPU-capped
  pipeline in the earlier measurement, 2.1 tracks/min; 24.99 s/track in the capped bench),
  not the 1–3 s ADR-0012 budgeted — that budget was never met for whole-file analysis at
  44.1 kHz and the amendment replaces it with measured per-window costs rather than claiming
  compliance. The analyser now summarises the loudest window of the decoded signal
  (`selectAnalysisWindow`, 1 s candidate steps, decode cap unchanged at 300 s). On the
  6-track fixture bench (`pnpm bench:analysis`) the capped rates are: window 300
  2.40 tracks/min, window 60 6.56, window 30 12.00, window 20 (default) 16.26. Stored rows
  carry a `+window<N>s` suffix in `analyzer_version`; pre-window rows are whole-decode
  semantics and are not comparable with windowed ones; rows are comparable only within the
  same `+window<N>s` suffix, and changing `ANALYSIS_WINDOW_SECONDS` re-analyses the library
  on the next sweep (mismatched `done` rows are re-enqueued and recomputed). The 22 050 Hz
  candidate was rejected: the probe read 74.9 BPM against 112.0 BPM at 44.1 kHz.
  ROADMAP M4 exit criterion 1 (≥95 % of 20k in 24 h, needing 13.19 tracks/min under the cap)
  was re-run on the capped stack at fixture scale: 40/40 real 180 s files analysed through
  the pipeline at 16.27 tracks/min steady-state (≈23 400 in 24 h), so the criterion is met on
  this fixture — the full 20 000-track capped sweep was not run and content-dependent cost
  on music is unmeasured (TESTING.md §6.1, ADR-0012 amendment). Feature quality is
  unmeasured for every window length; the 20 s default rests on the criterion's rate.
- **A terminally failed re-analysis no longer keeps the previous window's features.** When
  `features.analyze` exhausts its attempts on a track whose `done` row was summarised under a
  different `ANALYSIS_WINDOW_SECONDS`, the `failed` upsert now clears `bpm`, `key`, `scale`,
  `energy`, `valence`, `loudness`, `danceability` and `embedding` and writes
  `source = 'none'` / `analyzer_version = 'none'`, instead of leaving the old essentia (or
  fallback) numbers and source on a `failed` row. Asserted in
  `apps/worker/src/features/features.test.ts` (unit, recording fake `sql`) and
  `apps/worker/test/integration/features.test.ts` («clears the previous features and source
  when a re-analysis exhausts», real database).
- **Radio from an album or artist seed, and a year-in-review section in both clients.** Both
  clients already started radio from a track; the contract's `album` and `artist` seeds
  (`GET /recommendations/radio?seedType=`) had no entry point. Desktop: `Play radio` on the album
  and artist pages, beside the existing track-panel action, behind the `recommendations`
  capability. Android: `Start radio` on album and artist detail beside the track action, behind
  the same capability resolved by the route. `GET /server/stats/year-in-review` now has a
  consumer: a section on the desktop Stats page and on the Android Stats screen (year totals,
  the year's monthly rows (months with plays, titled by month name) and the year's top tracks; the
  server's current calendar year only — no year selector is shipped, so last year's review is
  not reachable; on Android the section shares the thirty-play floor with the rankings and
  otherwise says `Not enough plays yet`, on desktop it is absent for a year with no plays; its
  failure independent of the ranking sections). No contract change: both surfaces were already
  in `openapi.yaml` and the API integration tests already covered them. The desktop artist
  radio path is covered end to end (an artist-seed Playwright journey asserting the queued
  track, the artist context and the queue reasons, hidden window) and in Vitest
  (`ArtistPage` and `useRadio` rendered under jsdom; scoped coverage 87.01 % and 100 % lines).

- **Every desktop error code pinned to its one UI line, and the merged coverage floors
  recorded.** `apps/desktop/src/renderer/src/lib/errors.test.ts` (37 cases) asserts the exact
  line for every server error code in `errorMessage`, the default line for a missing or unknown
  code, and the `failureCode`/`failureMessage` shape handling. The merge that landed the
  search caps, analysis window, radio/year-in-review surfaces and recommendation bench on the
  second-pass tree took the per-axis higher coverage floor (global 59/76/81/59; the desktop
  branch floor at 74 % needed the new suite: without it the merged `apps/desktop/**` branches
  measured 73.19 %, with it 75.64 % on the verifying run — full measurement in `TESTING.md` §3.1).

- **The two test gaps `TESTING.md` §3.3 and §12.1 kept naming are closed, and one of them was a
  documentation error.** `packages/db/src/migrate.test.ts` already covered the idempotent
  double-run and the advisory-lock race (the docs claimed it did not exist); it now also proves the
  worker's boot window — it waits through a migration another process applies, and refuses to boot
  after the window naming every pending file, with the clock injected so the failure path costs
  milliseconds. `assertSchemaCurrent` grew optional `attempts`/`delayMs` (defaults unchanged:
  30 × 2 s). The `503` from `/health/ready` that §3.3 used to require is not a behaviour to test:
  the API migrates before it listens, and the worker is the process that waits. The `search_doc`
  writers are now asserted on the stored lexemes by
  `apps/api/test/integration/search-doc.test.ts`, which uploads a new accented fixture
  (`08-accented.mp3`, `Jóga / Björk / Homogenic`) through the real pipeline and then `PATCH`es the
  row; both writers store `joga`/`bjork`/`agaetis` and never the accented form. Snapshot equality
  remained absent at that point, with the reason recorded: no `drizzle-kit` check in CI, and a
  `pg_dump` snapshot would pin the Postgres version rather than the schema (closed by the
  structural snapshot entry above).

- **A real-file fixture and an organise bench, and the two exit criteria they measured.**
  `scripts/seed-real-library.ts` (`pnpm seed:real`) hard-links one 180 s MP3 20 000 times and
  inserts rows with real `file_path`s — the fixture the organiser and the analyser need, because
  `load-test --seed` opens the catalogue with rows whose paths do not exist.
  `scripts/bench-organise.ts` (`pnpm bench:organise`) times the dry-run plan and the apply while a
  browse loop and a 64 KB Range stream run. Measured 2026-12-10 under 1 CPU / 1 GB: plan 341 ms for
  20 000 moves with 0 collisions and 0 blocked, apply 42.8 s (2.1 ms/track), browse p95 247 ms,
  stream p95 254 ms — **M3 exit 5 met** on throughput and responsiveness, with the
  case-insensitive half left to the unit suite (the host's ext4 is case-sensitive). The same
  fixture measured **M4 exit 1 as missed**: the analyser runs at **2.1 tracks/min** (28.9 s per
  180 s track with the worker saturated at its cap), so a 24 h backfill covers ≈14.5 % of 20 000
  against the 95 % the criterion asks. `essentia.js` costs 10–12 s per 180 s track even uncapped,
  against ADR-0012's 1–3 s budget; `ROADMAP.md` and `TESTING.md` §6.1 record the numbers and the
  two engineering candidates (an analysis window, or a 22 050 Hz analysis rate) without pretending
  either is chosen.

- **Search, stats, resume, offline queue, organise and metrics (M3) are implemented on the
  server and in both clients.** The slices landed as separate branches and are integrated into
  one tree with both sides' behaviour kept (the merged `en.json` carries twelve namespaces, 189
  leaves; generated contract types are regenerated from the merged `openapi.yaml`). Per area:
  - *Search.* `GET /search` ships ranked (`tsvector` over title/album/artist, accent-folded with
    `unaccent`, plus `pg_trgm` for misspellings — no external engine), grouped by entity with
    one opaque cursor per group (`nextCursors`; a cursor is valid only with a single `types`
    value). Migration `0006_search_tuning.sql` adds the trigram indexes and backfills
    `search_doc`; import and tag-edit writers apply `unaccent` too. `/server/info` advertises
    the `search` capability. Both clients gate on it: desktop route and Android tab, silent
    under two characters, an older server degrades by absence. Acceptance (expected track in
    the top 3 for 50 hand-written queries) is asserted in
    `apps/api/test/integration/search.test.ts` over a 60-track catalogue — not the 20k fixture.
    The load test now has a `/search` phase, and its 2026-12-10 run measured p95 990.9 ms against
    the 200 ms target (re-measured 2026-12-11 at p95 791.9 ms, still missed): the p95 half of the
    M3 exit criterion is **missed** (TESTING §12.1).
  - *Stats and multi-device resume.* Capabilities `stats.detail` and `playback.resume`
    (`features.statsDetail` / `features.multiDeviceResume: true`). `GET /server/stats/tracks`,
    `/albums` and `/artists` rank aggregates derived from `play_events` at read time over an
    optional `[from, to)` window; `/year-in-review` returns one UTC year's totals and monthly
    buckets. Artist identity is the credited performer with the album-artist fallback.
    `GET /server/playback` returns the latest event per `(deviceId, trackId)`; clients report
    the additive `positionMs` (migration `0006`); older events resume at `msPlayed`. Both
    clients render the stats surfaces (Android behind the thirty-play threshold,
    `Not enough plays yet`; desktop capability-gated) and offer another device's position as
    one non-blocking action.
  - *Offline playlist queue.* Server: `POST /playlists/mutations` applies 1–100 queued edits
    in one transaction under one required `Idempotency-Key` — a duplicate delivery returns the
    stored response with `Idempotent-Replay: true`, a failure rolls the batch back, and a
    create may carry a `clientId` later operations reference (capability
    `playlists.mutations.replay`). Android sends the four void writes (reorder, add, remove,
    delete) from its SQLite `playlist_mutations` table, one stored batch key, replay at launch
    and on foreground, rows discarded only on a 200; a create and a rename stay online-only.
    Settings → Diagnostics shows `Pending edits` while non-empty. **A replay from a physical
    Android device is deferred by the owner (2026-12-10) and is not claimed as tested.**
  - *Organise library.* `GET /library/organise/plan` returns the dry-run rename diff into the
    canonical `{AlbumArtist}/{Album}/{NN} {Title}.{ext}` tree, case-insensitively, with
    `collision`/`blocked` reporting; `POST /library/organise/apply` requires
    `{"confirm": true}`, answers `202` and enqueues `library.organise`, so the worker renames
    and updates `tracks.file_path` (destination reserved by exclusive create; import shares the
    one canonical-path definition in `packages/fs/src/organise.ts`). Desktop exposes it in
    Settings → Library and the mobile client in Settings, both behind a typed `ORGANISE`
    confirmation and gated on `library.organise` (A19, closed 2026-12-11).
    Covered on a 300-track fixture; the 20k wall clock is not measured.
  - *Metrics.* Prometheus `/metrics`, off by default and never anonymous: while
    `METRICS_ENABLED` is off the route is not registered; on, `METRICS_TOKEN` (≥ 32 bytes) is
    mandatory or the server refuses to boot. Templated-route request count/duration/bytes,
    stream Range/byte counters, `import_jobs` counts, queue depth, library size, inbox bytes,
    pool connections and the readiness gauge. An ops surface, not part of the JSON contract.

- **Offline downloads (Android, M3).** Explicit `Keep offline` on an album drives the
  `queued|downloading|ready|failed` machine (ADR-0007): one serial attempt at a time, a
  recorded failure with retry, least-recently-used eviction with the playing track pinned, a
  `download_tracks` SQLite table, and a player resolver that prefers a `ready` local file over
  the stream — a downloaded album plays with the server stopped, metadata marked stale, no
  track the server never had. Jest covers the machine, eviction, projection and
  server-stopped playback over in-memory ports; the real `expo-sqlite` driver and
  document-directory writes are **unproven** (owner-deferred device pass, TESTING §8.2/§8.4).

- **Shuffle, repeat and cross-device resume in both players.** Android: a play order over
  queue indexes (identity, or seeded Fisher-Yates with the playing row pinned first);
  Previous after a shuffle plays what was actually heard, removals remap instead of
  reshuffling; repeat `off|all|one` (`one` replays without reloading). Desktop: the same
  semantics in the renderer store, with queue mutations remapping the permutation. Both report
  `positionMs` per telemetry segment; the resume offer is one button/toast, never a modal
  (Android ignores its own device and finished listens; desktop offers once per session under
  `playback.resume`). No bandwidth cap shipped — no server setting backs it.

- **Recommendations (M4) in the API and both clients.** `GET /recommendations/radio`
  (seed required; unknown seed → `404`), `/forgotten` and `/discovery` rank stored metadata
  and play history in bounded SQL with no new table and no model; every row carries its
  `reason` (`similar_to`, `because_you_play`, `rediscover`) and the order is deterministic.
  `/server/info` advertises the `recommendations` capability. Desktop `/for-you` plus track
  radio; Android `For you` chip and track-detail radio; every row shows its reason. Cold
  start degrades honestly (Forgotten favourites is empty with no history; in an empty
  library Forgotten favourites and Discovery answer `200 {items: []}`, radio `404`).
  `similar_to` currently means metadata resemblance: **no surface ranks on `track_features`
  yet** (next bullet).

- **Audio feature extraction (M4).** Migration `0006_track_features.sql` adds one row per
  analysed track (bpm, key/scale, energy, valence, loudness, danceability, a 512-dim
  embedding as `double precision[]` with a cardinality check — the shipped Postgres images
  carry no pgvector). The low-priority `features.analyze` queue decodes with ffmpeg and runs
  essentia.js (WASM); where it cannot run, deterministic signal estimators produce the row
  recorded as `signal-fallback`, never as essentia. Valence is BerryDisco's heuristic in both
  paths. The backfill is resumable (only terminal rows stored; a restart recomputes none),
  the sweep pages to a 10,000-job bound per run, and progress is in `GET /server/stats`
  (`features*Count`; a retryable `failed` row counts as pending, terminal only at
  `attempts >= 3`). The runtime image ships ffmpeg.

- **Transcode cache (M4): ALAC, APE, WMA and DSD play when `TRANSCODE_ENABLED` is on.** The
  `media.derivative` queue (one job in flight, ffmpeg) writes
  `derived/transcode/{sha256}/aac-160.m4a`; `GET /tracks/{id}/stream` serves it with the usual
  Range/ETag machinery plus `X-Berry-Audio-Source`/`X-Berry-Transcode-Profile`, enqueues the
  job (singleton key) when missing so a play never waits for an encoder, and falls back to the
  original bytes. `/download` always returns the original. Capped by `TRANSCODE_CACHE_MAX_MB`
  (default 4096, LRU by mtime); `library.gc` reaps orphan derivatives (ADR-0021). Derivative
  playback on a physical Android device is **not** verified (owner-deferred); the client
  pickers offer `.wma`/`.ape`/`.dsf`/`.m4a` (ALAC) only when the server advertises them
  in `limits.allowedCodecs`, i.e. with the cache enabled (A18, closed 2026-12-11).

- **Desktop auto-update consumes its feed (ADR-0022).** `electron-updater` with
  `autoDownload` on and `autoInstallOnAppQuit` on only for a signed build, a check at launch
  and every 6 h, `allowPrerelease` only for `-rc.` builds, the resolved feed URL logged on
  every check. Builds are still unsigned (macOS/Windows signing deferred by the owner,
  2026-12-10), so install-on-quit is never armed in an unsigned build and a downloaded update
  installs only after an explicit unsigned-build dialog — the flag is also disarmed before the
  dialog opens, and declining leaves it off. Settings → Updates shows the
  phase main pushes over `berry:auto-update:changed`. Scheduling, prerelease gating, feed
  logging and dialog policy are unit-tested against a fake updater (22 cases); no real-install
  execution is claimed and the rollback procedure (RUNBOOK §15) is documented but unexecuted
  until signing exists.

- **Both clients can delete tracks, and the delete deletes the audio file (ADR-0019).**
  `POST /tracks/delete` carries up to 200 ids with `{trackIds, deleteFiles}` in and
  `{deleted, missing, deleteFiles}` out, idempotent by key, unknown ids in `missing` instead
  of a 404. Desktop: row action, track-detail button, `Ctrl/Cmd+click` selection and `Delete`,
  behind one confirm dialog (`deleteFiles` defaults to `true` and requires typing `DELETE`).
  Android: track-detail action and long-press sheet. Player queues drop deleted tracks on
  both clients. AC-30 covers the client path end to end.

- **QA gates that now run.** `parseRange` lives in `apps/api/src/lib/ranges.ts` at 100 %
  coverage on every axis (the ADR-0010 floor; `domain/` branches at 64.81 % remain the one
  documented deviation, global floors re-measured to 48/71/74/48). `pnpm contract:lint`
  (Redocly, `redocly.yaml`) runs inside `pnpm verify` — eight steps, matching `package.json` —
  and a `contract-breaking` CI job checks oasdiff against the PR base (pinned, checksum-
  verified 1.42.0; exercised 2026-12-10 with a deliberate breaking change). A weekly `audit`
  workflow runs `pnpm audit` over both workspaces, non-blocking while findings are non-zero
  (36 measured 2026-12-10). The desktop journeys fail on axe regressions (nineteen scanned
  states across ten spec files; critical/serious fail, moderate are `axe:advisory`
  annotations, TESTING §10), the IPC surface has a contract test (18 channels, untrusted
  sender refused, unknown path refused), and four visual baselines are opt-in via
  `pnpm test:e2e:visual` (host-bound: the renderer ships no fonts, TESTING §7.3). Measured
  after the integration merge: `pnpm test` 72 files / 599 cases, desktop unit subset 21
  files / 195 cases, desktop journeys 16/16. Schemathesis and a Trivy CI step stay deferred,
  reasons in TESTING §5 and CI_CD §4.1/§7.

- **The axe scan now covers the settings, albums, artists, genres and needs-review routes.**
  Five `expectAccessible` calls folded into journeys that already reach those screens —
  settings in the organise journey, albums list in tag-edit, artists and genres lists through
  the sidebar in the login journey, needs-review in the delete kept-file journey on the
  re-indexed untagged track (the rescan-restored untagged track, not the empty state). Nineteen
  scanned states across the ten spec files; measured 2026-12-10, `pnpm test:e2e:desktop`
  is 16/16 green in 4.0 min with no `axe:advisory` annotation on the new screens
  (TESTING §7.3, §10, §12.1). Three tests still reach no scan (the delete selection case and
  two hardening cases).

### Changed

- **Contract, security and storage surfaces now do what the documents say (2026-12-14 audit).** `assertSchemaCurrent()` refuses to boot when the database is ahead of the worker's migrations (ARCH-1); `If-Range` is honoured on `/stream` and `/download`, so a conditional range with a weak validator answers `200` with the whole file instead of a spliced `206` (ARCH-4); `Vary: Authorization` is emitted on every response and appended to `@fastify/cors`'s `Origin` (ARCH-5); CORS allows `range`/`if-range` and exposes `accept-ranges`; `POST /auth/refresh` is limited at 60/h per token family as SECURITY §5.3 and API §11 state, with a per-IP bucket of the same budget for a token that matches no row (ARCH-6); the boot and readiness storage checks write and unlink `DATA_DIR/.probe-<pid>` instead of `access(W_OK)` (DOC-4); the multipart and chunk-completion duplicate lookups consult `track_content_hashes` through `findTrackIdByContentHash()`, so a pre-tag-edit copy answers the documented `409 duplicate_track` at completion (ARCH-7); SQL moved out of `routes/` into `repositories/`.

- **Every stated target now carries the 2 000-track reference scale the documents define.** The
  acceptance library was lowered from 20 000 to 2 000 tracks on 2026-12-12 (LOAD_TEST §1), but
  the scale survived where a document states a target rather than records a run: the SLO table
  and the `EXPLAIN` note in OBSERVABILITY §7.4/§9, ROADMAP M4 exit 1's missing-sweep artefact
  (`SEED_COUNT=20000`, ≈20 h) against PRODUCT_SPEC §6.1's 2 000-track scale (≈2 h), TESTING §6,
  §6.1 and the A2 row, PRODUCT_SPEC §6's scope table, the `ANALYSIS_WINDOW_SECONDS`
  comment in `packages/config`, and three script headers. `scripts/load-test.ts` now prints its
  target lines from `LOADTEST_INFLATE_TO` instead of a literal `20k`, so a report cannot claim a
  scale it did not measure. The 20 000-track *measurements* stay exactly as recorded and are
  labelled the stress case they were; no measured number and no verdict was restated, and A2
  stays Open until the 2 000-track capped sweep has a record. `pnpm docs:check` is the gate.
- **The register is re-counted and its mixed rows split after the salvage merges.** TESTING
  §12.1 rows that mixed states now name who can do each step: the visual-snapshot row splits
  an Owner-only visible-window run on a host without Bricolage Grotesque (new register row in
  PRODUCT_SPEC §6.1) from the engineering step that follows it, the §6 perf row splits the
  Owner-only Pi 5 run from hosted-`perf` observation (index row O12), and the axe row's
  advisory half is recorded as standing policy with no advisory produced by the 2026-12-10
  runs. Counts the merges made stale are re-measured on 2026-12-11 and corrected everywhere
  they appear: `npx vitest list` / `pnpm test` **92 files / 783 cases, all green** (was
  89/777 in §1 and 83/692 in §3.1) and mobile Jest **75 suites / 986 cases**
  (`pnpm exec jest --ci --runInBand` in `apps/mobile`, 986 passed; was 72/974 in §8/§12.1).
  ROADMAP M2 exit 4 is reworded from "open, and deferred" to the single Owner-only state its
  PRODUCT_SPEC §6.1 register row already carried. No target was restated; `pnpm docs:check`
  is the gate.
- **The gap register ends every row in one unambiguous state, and the owner-only items have one
  register.** `docs/qa/TESTING.md` §12.1 rows are now each Closed (dated, with evidence and the
  reproducing command), Owner-only (cross-linked to the single register in
  `docs/product/PRODUCT_SPEC.md` §6.1, which gained the first-paint timing, Pi 5 measurement and
  real-history recommendation rows and marks its owner rows **Owner-only**), or Open (exact
  missing step named: three unscanned axe journeys, bundled-font visual snapshots, the two
  schemathesis contract defects plus its nightly job, the full 20k analysis sweep and feature-
  quality evaluation). Mixed rows were split rather than averaged. `ROADMAP.md` exit criteria
  the work moved (M1-8, M2-3, M3-1–5, M4-1–3) now carry the command behind each measured number;
  no target was restated to fit a measurement. The security count in TESTING §2/§4 is corrected
  to 118 cases (`npx vitest run apps/api/test/security`, re-run green 2026-12-11). Docs only;
  `pnpm docs:check` is the gate.
- **`GET /search` tracks-group scoring is bounded per branch, and misspelling ranking can change
  at the cap.** Each candidate branch now keeps its best 500 rows (exact by `ts_rank`; title
  and album trigrams by `<->` distance through the GiST indexes of migration
  `0008_search_gist_indexes.sql`; the artist branch keeps up to 1 000), and album/artist similarity is computed only for candidate
  rows instead of through a correlated `LATERAL` per candidate track. Scores for retained rows are
  unchanged; rows outside every branch cap cannot appear, so a misspelt query can lose a row
  that would previously have won on its album/artist components, and deep cursor paging ends
  when the capped set is exhausted. The exact branch's cap is also score-blind where `ts_rank`
  ties (a query matching the whole catalogue keeps the 500 lowest ids), and the artist branch
  keeps the 500 lowest track ids per matched artist, then the 1 000 lowest across them.
  Locally (uncapped Postgres, synthetic 20 000-row catalogue,
  `EXPLAIN (ANALYZE, BUFFERS)` of the tracks-group query through its `page` CTE for
  `Bench Track 12345`, three runs each) total cost fell from 6697.70 to 4541.47 and
  execution from 316.0–324.4 ms to 39.6–40.7 ms; through the real `searchLibrary` the
  medians still grow with catalogue size (20k → 60k tracks: `Bench Track 12345`
  43.4 → 66.7 ms, `Bench Artist` 99.6 → 259.5 ms) because candidate generation, unlike
  scoring, is not bounded by the caps. That local measurement is not the capped-stack
  p95, and on it alone M3 exit criterion 1 was not claimed met; it was claimed only
  after the capped-stack rerun recorded in the search-latency entry above — see
  `docs/qa/LOAD_TEST.md` §7.5.

- **`GET /search` branch retention is now deterministic and margin-bounded in every branch.**
  Two review findings on the entry above are closed. The exact branch no longer ranks its
  whole `tsquery` match set: it takes the 2 000 lowest-id matches and keeps the best 500 by
  `ts_rank` (ties on id) inside that margin — identical retention for match sets up to the
  margin, and beyond it a high-`ts_rank` row with a high id can be cut before scoring. On a
  synthetic 23 000-row catalogue the `Bench Artist` exact branch fell from 72.162 ms
  (parallel sequential scan plus top-N heapsort over 20 000 matches) to 12.689 ms
  (primary-key scan stopping at the margin), `EXPLAIN (ANALYZE, BUFFERS)` on uncapped local
  Postgres. The trigram branches complete their margin's boundary tie by id (the cap
  lowest-id rows at the boundary distance, fetched only when a tie straddles the margin
  cut), so membership honours API.md's "ties break on id" under any plan; with 3 000
  identical `title_key`s the retained 500 previously differed between the GiST and
  sequential-scan plans and now agree. Through `searchLibrary` on the same catalogue
  (medians of five calls): `Bench Artist` 105 → 62 ms, `Bench Track 12345` 47 → 60 ms,
  `Bench Album 42` 47 → 48 ms. Still not the capped-stack p95; M3 exit criterion 1 was
  unclaimed until the capped rerun (run7, 2026-12-10, recorded in the search-latency
  entry above) — see `docs/qa/LOAD_TEST.md` §7.5.

- **The load test measures `GET /search` and radio, and search misses its target.** Two new phases
  in `scripts/load-test.ts` answer ROADMAP M3 exit criterion 1 and M4 exit criterion 2 against the
  seeded 20k catalogue. Measured 2026-12-10 under 1 CPU / 1 GB per container: radio p95 37.8 ms
  with 20 items, a `reason` on every row and the seed excluded on 100/100 requests (target
  300 ms); search p95 990.9 ms with 0 empty results and 0 top-3 misses across five benchmark
  queries — **5.0× over the 200 ms target**, Postgres at 102 % of its core, caused by a trigram
  candidate branch that matches 19 980 of 20 000 rows plus a per-candidate artist `LATERAL`. The
  numbers are recorded in `LOAD_TEST.md` §4.5/§7.5 and the criterion is marked missed in
  `ROADMAP.md`; fixing it needs a query redesign, not a document edit. **Re-measured 2026-12-11**
  on the capped stack (`LOADTEST_DURATION_MS=120000 LOADTEST_OUT=/tmp/berrydisco-load/run.json
  pnpm exec tsx scripts/load-test.ts --run` — devices phase bounded to 120 s, 120 s search phase
  unchanged): search **p95 791.9 ms over 161 requests** (worst query kind 818.0 ms), 0 empty
  results, 0 top-3 misses, 0 errors, 0 × `429` — **still NOT MET, 4.0× the 200 ms target**. No
  search query change landed in this tree (the `feat/search-latency` branch remains unmerged), so
  the difference from 990.9 ms is run-to-run variance, not a fix. **Superseded in this tree:**
  the per-branch caps above did land here, and the capped-stack rerun after them (run7,
  2026-12-10) measured search p95 63.7 ms over 229 requests — met. See the search-latency entry
  under Added and `docs/qa/LOAD_TEST.md` §7.5; the 791.9 ms figure describes the tree without
  the fix.

- **M3's upload polish is recorded as it shipped, and the bandwidth cap is deferred.**
  `ROADMAP.md` M3 listed "parallel chunk tuning, per-file retry, and a bandwidth cap"; two of the
  three exist (two files in flight, three attempts per network step, and a chunk size the server
  decides at session creation, so no client tuning), and the cap needs a specified setting before
  there is anything to implement. `ROADMAP.md` and `PRODUCT_SPEC.md` §6.1 now say which half
  shipped, which half is deferred and why, so the deliverable line stops claiming work nobody
  scheduled. The same section records the owner deferrals of 2026-12-10 that outlive this slice:
  verification on a physical Android device (the 30-day dogfood was completed and reported
  satisfactory; Android on hardware was not part of it) and macOS/Windows codesigning, which is
  procurement, not engineering. Nothing is claimed as tested on a device or as signed.
- **Desktop auto-update is cited as [ADR-0022](docs/adr/0022-desktop-auto-update.md) where it is
  wired**, not ADR-0021, which is the transcode cache: `main/auto-update.ts`, `main/index.ts`, its
  unit test, `SECURITY.md` E13, `CI_CD.md` §8.2 and `RUNBOOK.md` §15 all named the wrong number in
  prose while linking at the right file. Genuine transcode-cache references to ADR-0021 are
  untouched.

- **The transcode cache is off by default, so v1 behaviour does not move.** With
  `TRANSCODE_ENABLED=false` (the default) AC-21's `unsupported_codec` rejection stands and
  `/server/info` advertises neither `transcode.cache` nor the extra extensions; turning it on
  adds `wma`, `ape`, `dsf` to `limits.allowedCodecs`, and the rejection message names the
  switch. The runtime image installs ffmpeg; `.env.example` and DEPLOYMENT §3 document it.
- **The desktop E2E suite runs hidden by default** (`BERRYDISCO_E2E_WINDOW=hidden`; main skips
  `show()` and disables background throttling; `=visible` restores a window; CI keeps
  `xvfb-run -a`, ADR-0020).
- **`DESIGN.md` §6.4 and §7 now describe file-deleting removal** behind a typed confirmation
  instead of index-only removal deferred to M3; PRODUCT_SPEC gains AC-30.
- **Migration filenames from the merged branches keep the names an applied database already
  knows** (`0006_playback_position.sql`, `0006_search_tuning.sql`,
  `0006_track_features.sql`): `schema_migrations` keys rows by filename, so renumbering would
  re-run migrations under new names.
- **Migration `0007_play_events_indexes.sql` replaces the unused `play_events` index and adds
  the one the stats windows need.** `play_events_device_started_idx` (0006) could not serve
  `GET /server/playback`'s `DISTINCT ON (device_id, track_id)` — its prefix lacked `track_id` —
  so the reduction was a sequential scan plus an external merge sort on disk (98 ms at 50k
  events); the composite `(device_id, track_id, started_at DESC, received_at DESC, id DESC)`
  turns it into an index scan (37 ms, no disk sort) and the old index is dropped. Every stats
  endpoint filters `started_at`, which no index led with (26 ms for a seven-day window and
  8 ms for `max(started_at)`); `play_events_started_idx` brings those to 0.9 ms and 0.05 ms.
  Both additive; `schema.ts` mirrors them.

### Removed

- **The stale `packages/db/src/schema.ts` mirror and the `drizzle-orm` dependency are removed (2026-12-14 audit, ARCH-2).** The migrations are hand-written SQL and the snapshot is built from the migrated database; `schema.ts` was imported by no query and declared an index no migration had. `packages/db/migrations/0009_list_sort_indexes.sql` adds the seven list-sort indexes the documented sorts need (PERSIST-1) and `schema-snapshot.json` is regenerated (20 tables / 170 columns / 71 indexes).
- **The Android client (`apps/mobile`) is removed; BerryDisco ships one client.** The Electron
  desktop app in `apps/desktop` is the only client: no React Native, no Expo, no Gradle, no APK and
  no emulator path ([ADR-0023](docs/adr/0023-desktop-only-client.md)). 320 tracked files leave the
  tree; the phone-only behaviours (offline downloads, the offline playlist mutation queue, the
  mobile navigation and the 390 × 844 design gate) are removed, not ported, and their history stays
  in git and in this changelog.
- **The second pnpm workspace and its lockfile are gone.** `apps/api`, `apps/desktop`, `apps/worker`
  and `packages/*` are the whole workspace, installed once by the root `pnpm install`; the audit
  gate audits one workspace instead of two (ADR-0023).
- **Five CI jobs are removed:** `mobile`, `manifest`, `apk`, `apk-release` and `android-package`.
  The Gradle cache, the JDK setup and the merged-manifest assertion go with them (ADR-0023).
- **Releases no longer publish a `.apk`, and no workflow needs the `ANDROID_KEYSTORE_*` secrets.**
  A release ships the Linux `.deb` and AppImage, the Windows `.exe` and the macOS `.dmg`, all
  unsigned; the keystore-presence check and the `apksigner` verification are deleted with the asset.
- **The React Native design and contract outputs are removed:** the mobile token output
  (`apps/mobile/src/design/tokens.g.ts`) and the mobile OpenAPI schema
  (`apps/mobile/src/api/schema.g.ts`). `pnpm tokens` now regenerates `packages/design-tokens/dist`,
  and `pnpm contract:types` regenerates `packages/contracts/src/generated/openapi.d.ts` and the
  desktop route table.
- **The Android-only documents and physical-device deferrals are retired.** The mobile test
  sections of `docs/qa/TESTING.md`, the Android sections of `docs/ops/CI_CD.md` and
  `docs/ops/DEPLOYMENT.md`, and the register rows for the foreground service, media notification,
  background cut-off and `expo-sqlite` round-trip are deleted rather than left unproven; ADR-0023
  is the record that they were never observed on hardware, and no entry here claims the removal
  was tested on a device.
- **`android` remains a legal wire enum value.** `platform` and `source` still accept it because
  stored play events and refresh-token rows carry it; examples and descriptions name the desktop
  client, and removing the value would need a data migration and a breaking contract change.

### Fixed

- **Documents corrected where they contradicted the tree (2026-12-14 audit).** ARCHITECTURE §6 erDiagram (no `devices` table; real `uploads`/`import_jobs` columns, DOC-1), §5 layout (no `plugins/` directory, no `fastify-type-provider-zod`) and §10 migrations row (DOC/ARCH-2), §13 ADR amendments (DOC-8); RUNBOOK recovery SQL (`devices`, `refresh_tokens.last_used_at`, DOC-2) and hung-import checks (`done`/`updated_at`, DOC-3); DESIGN_SYSTEM's stylelint claim (DOC-5); SECURITY §3.2 STRIDE paths and limits (DOC-6), §7.1 `onRequest` hook, §7.2 headers, §7.4 `If-Range` and the unimplemented concurrency guard; OBSERVABILITY §5 readiness auth and response shape; CI_CD §4 job count and A21 status (DOC-7); TESTING.md counts refreshed (96 files / 821 cases, 2026-12-14).
- **The `apk`/`apk-release` pair no longer serialises ~39 min of CI wall clock (2026-12-12).**
  Investigation of a job that looked stuck on the PR #30 run: `apk-release` was never hung, it is
  green and simply slow — 20m11s, of which 20m09s is `assembleRelease` (48 CMake tasks compiling
  six native modules for four ABIs, plus 97 s of R8). Chained after `apk` (17m50s, the same six
  modules in debug), the two cost ~39 min per PR touching the client. They are independent build
  types and neither consumes the other's artefact, so `apk-release` now needs `mobile` and runs
  concurrently; an unchanged client still skips both, because a skipped need skips its dependent.
  The 4-ABI build is deliberate: narrowing `-PreactNativeArchitectures` would be ~4x faster and
  stop gating 32-bit ARM and x86 breakage, which then only the tag-only `android-package` would
  catch (CI_CD §4 table, TESTING §2/§9). CI_CD §6's list of producible check names also gains the
  missing `apk`.
- **PR #30's three red CI checks resolved (2026-12-12).** (1) `contract-breaking`: the
  `method_not_allowed` response-enum widening is waived finding-by-finding in
  `scripts/oasdiff-err-ignore.txt` (260 findings, rationale in its header; a new enum value
  still fails the job — re-verified with a deliberate `brand_new_code`), and mobile now maps
  the code explicitly in `apiFailure.ts` instead of falling back to a null code, matching
  desktop. (2) `docs`: `scripts/check-mermaid.mjs --render` passes puppeteer
  `--no-sandbox` via a config file, so the mermaid diagrams render on CI runners
  (8/8 locally); the diagrams themselves were never invalid. (3) `verify` coverage: the
  floors set under coverage-v8 3.2.x counting do not reproduce under 4.1.12 with the same
  suite, so they are re-set just under the 4.x measurement (global 64/49/55/61, desktop
  42/32/35/40, stream.ts 91/82/82/90), with the counter change documented in
  `vitest.config.ts` and TESTING §2/§3.1; cover-art 304/missing/invalid-digest tests were
  added to `library.test.ts` in the same pass.
- **Mobile organise apply now requires typing `ORGANISE`** (salvage review F5), matching the
  desktop gate in DESIGN.md §6; the Settings dialog previously moved files on one tap. The DSD
  picker mapping is also keyed on the server-advertised `dsf` container id (F6), so `.dsf` files
  are selectable when the transcode cache advertises them.
- **A starved browse-under-import phase is a miss, not inconclusive (review findings F1–F4).**
  `browseUnderImportPass` returned `null` whenever fewer files were attempted than requested,
  so with the default 200 files and a dead worker — where the pending cap of 8 is never drained
  and only 8 files are ever attempted — `LOADTEST_FAIL_ON_MISS=1` exited 0 while TESTING.md
  claimed "a run in which no file imports is a miss, never a pass". An incomplete attempt (or a
  zero import window) now returns `false`; `null` is reserved for a run in which no browse
  request ran, and `scripts/load-test.test.ts` pins the 8-of-200 starvation case. The browse
  loop now also excludes samples issued after the last terminal import, as its docstring and
  LOAD_TEST §2 claimed. LOAD_TEST §7.7, ROADMAP M3 exit 1 and TESTING §6 now state that the
  250 ms browse-under-import number was taken sequentially after the burst (opt-in phase, single
  browse client at 250 ms pace), not concurrent with the 8 rps burst. Coverage figures in
  TESTING.md §2/§3.1 and `vitest.config.ts` were re-measured 2026-12-11 (158 files / 19 136
  lines; lines 57.26 %, branches 75.53–75.56 %, functions 80.86 %; floors unchanged at 56/74/80).

- **The browse-under-import phase's `headOfLine` evidence is now scoped to its own window.**
  It mixed the phase-local pending peak with the sampler's run-wide maxima, so in a combined
  `--run --browse-under-import` run the devices/search/radio phases' CPU and queue peaks were
  reported as the import window's. The sampler's sample counts are now snapshotted at the phase
  boundary (and again immediately after it, before the probe), the queue/import samplers keep
  per-sample histories, and the fields are renamed `windowPeak*`/`window*CpuMaxPct` with a
  `windowSamples` count. The measured run6 numbers are unchanged: it ran the phase alone, where
  run-wide and window peaks coincide. The review also closed the documentation contradictions it
  left behind (`TESTING.md` §12.1 still called the half unmeasured; `LOAD_TEST.md` §2 counted
  five phases over a list of six and ordered the probe before browse-under-import; §7.7 now
  distinguishes the `pg_stat_activity` '1 active' from the sampler's 0 `running`/`active` peaks
  and names run6 and its 5-file smoke run in §1's provenance).

- **The runtime image's worker could not start.** `dist/worker.js` keeps `essentia.js` external,
  and the image linked it under `apps/worker/node_modules`, which Node does not search from
  `/app/dist`; the process exited with `ERR_MODULE_NOT_FOUND` on boot, so every upload stayed
  queued. Found by the first load-test seed against a freshly built image (2026-12-10). Fixed by
  hoisting the package at the root (`publicHoistPattern` in `pnpm-workspace.yaml`) and by loading
  it with a dynamic `import()`, so a missing install now fails one analysis into the documented
  `signal-fallback` row instead of killing the worker;
  `apps/worker/src/features/essentia-load.test.ts` covers the second half.

- **The migration runner could crash a second process at boot and skipped two mistakes
  silently.** `CREATE TABLE IF NOT EXISTS schema_migrations` ran before the advisory lock, and
  PostgreSQL's `IF NOT EXISTS` is not atomic against a concurrent creator: two processes booting
  together lost one to `duplicate key value violates unique constraint
  "pg_type_typname_nsp_index"` (reproduced with ten clients; the winning process left the
  database correct). The registry now lives inside the locked transaction, before the pending
  files are read. A `*.sql` file whose name is not `NNNN_lower_snake_case.sql` (a dash,
  camelCase) failed open — it was skipped, never recorded, and `assertSchemaCurrent` still said
  OK — and is now a hard error; an empty migration file was listed but never recorded, so
  `assertSchemaCurrent` reported `Database schema is behind` forever and the worker would not
  boot; it is now recorded like any other. `packages/db/src/migrate.test.ts` covers all four.
- **Two playlist writers could share a position.** `requirePlaylistRow` read the playlist
  without a row lock while `add`, `remove` and `replace` used `count(*)` and `±1` shifts
  against a `playlist_items` table that has no unique `(playlist_id, position)`; two concurrent
  writers could persist duplicate positions (the next reorder renumbers around them). The
  mutating transactions now take `FOR UPDATE` on the playlist row first — the same lock their
  final `UPDATE playlists SET updated_at` already took — and the mutation response sorts by
  `position, id` like every other list (`apps/api/test/integration/playlists-lock.test.ts`).
- **API/contract audit corrections (search, stats, playback, organise, metrics).**
  Year-in-review monthly buckets now bucket by UTC (`started_at AT TIME ZONE 'UTC'`)
  instead of the session `TimeZone`, so the twelve buckets always sum to `playCount`.
  The `albums` and `artists` search groups use stored, trigger-maintained `search_doc`
  vectors with GIN indexes (migration `0007_search_group_docs.sql`) and UNION candidate
  generation like `tracks`, instead of computing a `tsvector` per row (two sequential
  scans per query); `GET /server/playback` gains the index matching its `DISTINCT ON`
  order (migration `0007_play_events_indexes.sql`). `POST /library/organise/apply` no
  longer sends `Retry-After` on its `202`, and `berrydisco_db_pool_connections{state}`
  sums raw `pg_stat_activity` states that collapse into the same bucket instead of
  overwriting them. `openapi.yaml` now lists `nextCursors` as required on
  `SearchResults` (the server always sends it; generated types regenerated) and no
  longer describes `recommendations` as a future M4 addition. The security sweep
  covers every registered `/api/v1` route, asserted against the route table.
- **The analysis decode runs under the same ffmpeg contract as `media.derivative`
  (SECURITY §6.5).** `decodeToPcm` spawned ffmpeg with no timeout or kill signal, no minimal
  environment, no `-protocol_whitelist` and no forced demuxer, so a corrupt or crafted file
  whose decode never returned left the `batchSize: 1` `features.analyze` consumer awaiting a
  child forever — pg-boss expired the job, but the handler never returned. The spawn now follows
  the §6.5 contract — no shell, `PATH`-only environment (the worker's `JWT_SECRET`/
  `DATABASE_URL` no longer reach ffmpeg), private `cwd`, the fixed prefix with
  `-protocol_whitelist file` and `-threads 1` — takes its `-f` demuxer from our own detection
  (the track's container/codec via `analysisInputFormat()` in production, the validated
  extension table when no detection is supplied; an unknown pair or extension refuses to spawn
  rather than letting ffmpeg sniff), SIGKILLs on the 120 s wall clock and on the ~54 MB PCM
  byte ceiling on stdout (`ANALYSIS_MAX_PCM_BYTES`, on top of `-t 300`), and `analyzeTrack`
  passes the detected container and codec. Error messages name the file's basename, never its
  absolute path. Regression tests run a hung and a runaway stand-in binary and assert both are
  killed and the call rejects; a corrupt file now fails the attempt (retryable) instead of
  hanging it.
- **The unsigned-build dialog could be skipped by quitting with it open.** `electron-updater`
  registers its quit installer in the same tick as `update-downloaded`
  (`BaseUpdater.executeDownload`: dispatch, then `addQuitHandler`), and that installer ran at
  quit whenever `autoInstallOnAppQuit` was still on. The flag was disarmed only after the
  dialog declined, so closing the app while the question was on screen installed the unsigned
  update without an answer. `auto-update.ts` now never arms `autoInstallOnAppQuit` in an
  unsigned build (only a signed build arms it, per §8.2) and also disarms it synchronously
  before the dialog opens, ignores a download that finishes during shutdown, and never re-arms
  the quit path; only the explicit `Install update` button reaches `quitAndInstall()`. Unit
  tests cover the pending dialog, quit-during-dialog and download-after-stop paths (22 cases in
  the file).
- **A failed auto-update download could stop the main process.** With `autoDownload: true`,
  `checkForUpdates()` resolves with the download still in flight; a failed asset (404, bad
  checksum, a connection dropped mid-transfer) rejected that `downloadPromise` with no observer,
  and Node's default unhandled-rejection mode terminates main. The policy now attaches a no-op
  `catch` — electron-updater still reports the error through `autoupdate.error` — and a unit test
  emits the rejection and asserts no `unhandledRejection` fires.

- **Security-audit findings closed, each with the regression test that fails on the old
  code** (the analysis-decode and desktop-auto-update items above are the merged hardening of
  the same two paths). *Organise:* destination directories are created top-down
  (`ensureLibraryDirectory`) so a symlinked component is rejected before `mkdir` creates
  anything outside `library/`. *`GET /metrics`:* failed bearer guesses spend their own 30/min
  per-IP bucket (the 31st answers `429`) while a valid token never touches it. *Logs:* ffmpeg
  failures name the file's basename, not its absolute path (`track_features.error` and the
  derivative job's error included). `SECURITY.md`, ADR-0022 and `CI_CD.md` describe the code
  that shipped: the transcode cache is opt-in (§6.4), the derivative temporary is
  `.part-<uuid>`, the metrics flag is `METRICS_ENABLED`, and the weekly audit is non-blocking.
- **Grouped search paging, organise suffix bound and ten phantom contract properties.**
  The search cursor fingerprint hashed the whole `types` set, so a token from a default
  grouped request failed `decodeCursor` (`cursor_query_mismatch`) under the documented
  continuation; it is now `{q, limit, page}`. The organise planner treated
  `MAX_ORGANISE_SUFFIX` as inclusive and could emit ` (51)`, outside the schema's `maximum:
  50`; the bound is exclusive and `blocked` reports the overflow. Ten unquoted flow-mapping
  descriptions in `openapi.yaml` split at the first comma and created phantom properties
  (`contract:lint` exited 1, so `verify` was red); they are quoted, the two flagged examples
  (`GET /server/stats`, year-in-review `byMonth`) now conform, generated types regenerated.
  `GET /server/info`'s example also stops advertising `recommendations: false` /
  `features.search: false`, and the empty-library `200 {items: []}` promise is scoped to
  Forgotten favourites and Discovery (radio's seed `404` is the documented behaviour).
- **M4 track-features review corrections.** `featuresPendingCount`'s description is quoted
  (the unquoted comma dropped the pending/failed formula from contract and artefacts);
  stats count only terminal failures (`attempts >= 3`) as failed; decoding uses the validated
  `FFMPEG_PATH`/`config.ffmpegPath`; the sweep pages until the backlog is enqueued instead of
  500 tracks per GC. ADR-0012 records the `double precision[]` decision in place of pgvector.
- **`Keep offline` could not have reached `ready`, and a download queued mid-pass could be
  stranded.** `SqliteDownloadStore.save()` bound only the `VALUES` placeholders while SQLite
  numbers every `?` in one sequence, so the `DO UPDATE` half was sixteen bindings short; it
  now reads `excluded.<column>`, asserted over a stand-in driver by
  `sqliteDownloadStore.test.ts` (the real driver round-trip stays a device check).
  `DownloadEngine.drain()` also returned while a pass was running, leaving new rows `queued`
  and invisible; passes are now chained (`downloadEngine.test.ts`).
- **Desktop renderer states corrected in the merge.** `ResumePrompt` no longer loses its
  offer when another toast is on screen at fetch resolve (offer settled only once shown);
  Settings → Updates reads `Unknown`, not `Current`, before main reports a phase. The
  accessibility scope is stated as measured (nineteen states, three of sixteen tests reach no
  scan) in TESTING §1/§2/§7.3/§10/§12.1, and `ByteRange` is no longer exported from
  `ranges.ts` (only `parseRange` is imported anywhere).

- **Two doc lines put the resume offer above the seek; it renders below it.** `DESIGN.md` §5.6 and
  §11 now say below the seek, above the transport row, which is what `NowPlaying.tsx` draws: the
  waveform stays where the MVP put it and the offer sits after the control it moves.
- **The offline playlist queue can no longer acknowledge an edit it did not send.**
  `MutationReplay` used to load up to 100 rows and then delete *the whole batch key*, while both
  queue implementations appended every new edit to the last key and `acknowledge(key)` deleted every
  row carrying it. Two edits were silently lost: the 101st queued edit (the request carries 100, the
  acknowledgement took all of them) and any edit made while a replay was in flight (it joined the
  key being sent and went with it). Reusing the key for the tail would not have been a fix either —
  `POST /playlists/mutations` answers a known key with its stored response and applies nothing. Now
  `acknowledge` takes the `localId`s that were sent, and `seal` freezes the batch *before* the
  request goes out: the rows it carries are sealed under their key, and anything the batch did not
  carry — the tail past the ceiling of 100, an edit that arrived mid-flight, a row left behind by a
  process kill — moves to a fresh key, so its own replay is applied instead of being answered from
  a stored response. The sealed bit is durable (`playlist_mutations.sealed`, schema version 3), so
  the rule survives a restart. Covered by `offlineQueue.test.ts`: 101 queued edits apply 100 and
  then 1 under a new key, and an edit enqueued during an in-flight send stays pending. **Unproven
  on a device**: the owner deferred physical Android testing on 2026-12-10, so the SQLite
  statements and the migration to version 3 are the shipping set, exercised against the in-memory
  queue only (`TESTING.md` §8.4).

### Upgrading

- **Back up first.** Dump the database before pulling: migrations are forward-only, so a rollback
  across a schema change needs the pre-upgrade dump (`docs/ops/DEPLOYMENT.md` §8.1, §8.3).
- **Upgrade the `api` before the `worker`.** The API applies the migrations at boot inside
  `pg_advisory_lock`; the worker refuses to start when the schema is ahead of its binary. Bring
  `api` up, wait for `healthy`, then bring `worker` and `caddy` up
  (`docs/ops/DEPLOYMENT.md` §8.2).
- **Pin `BERRYDISCO_TAG=1.0.0`** in `.env`: `latest` is published, but consuming it means an
  unattended `pull` can migrate the database.

### Known issues

- **Every desktop build is unsigned.** There is no macOS Developer ID or Windows code-signing
  certificate, so macOS takes the manual-approval path and the updater shows its unsigned-build
  dialog before an update installs (`docs/product/PRODUCT_SPEC.md` §6.1).
- **No Android client and no APK.** The React Native client is removed
  ([ADR-0023](docs/adr/0023-desktop-only-client.md)); releases ship the Linux `.deb` and AppImage,
  the Windows `.exe` and the macOS `.dmg`, all unsigned.
- **No stats screen yet.** Play events are captured and `GET /server/stats` answers counts, but
  the stats UI is M3 work (`docs/product/PRODUCT_SPEC.md` §6.1).
- **Optional features stay off by default:** the transcode cache needs `TRANSCODE_ENABLED` and
  Prometheus metrics need `METRICS_ENABLED` plus `METRICS_TOKEN`; MusicBrainz enrichment and TOTP
  are not shipped, and the upload bandwidth cap is deferred by the owner
  (`docs/product/PRODUCT_SPEC.md` §6.1).
- **The `visual` E2E baselines are stale (A8, owner-only):** the four committed screenshots were
  taken before the bundled type faces landed, so `pnpm test:e2e:visual` is expected to diff until
  they are re-taken in a visible window.
- **The capped analysis sweep (A2) is still open**, and `docs/product/PRODUCT_SPEC.md` §6.1 lists
  the remaining owner-only observations (Pi 5 numbers, clean-VPS first play, a real-install
  rollback, a restore against the owner's backup target, the upgrade against a copy of the
  dogfood database).

## [0.1.1] - 2026-12-09

### Added

- **Every release now delivers its `.deb`, its AppImage and its signed `.apk` on a GitHub Release.**
  A `v*` tag finishes with a new `release` job that downloads the package jobs' artefacts,
  asserts the three assets are present, takes the notes from the dated `CHANGELOG.md` section
  for the version, and publishes the release (a prerelease for `-rc.`) with the Windows and
  macOS installers, the update feeds and their blockmaps alongside. Linux gains a `.deb` target
  next to the AppImage (`deb.maintainer` and a package `homepage`, which fpm requires, and one
  `linux.artifactName` so the package is `BerryDisco-<version>.deb` instead of the scoped
  `@berrydisco/desktop_…` name; the feed keeps the AppImage first, which is what
  `electron-updater` resolves). Android gains a tag-only `android-package` job that re-asserts
  the merged manifest, reconstructs the upload keystore from the `ANDROID_KEYSTORE_*` secrets —
  failing closed instead of debug-signing a release asset — and verifies with `apksigner` that
  the certificate is the upload key's; `scripts/apply-release-signing.mjs`
  (`pnpm signing:release` in `apps/mobile`) wires that keystore into the generated
  `build.gradle`, which the Expo template otherwise leaves pointing at the debug config. A
  `workflow_dispatch` run packs the same artefacts without creating a release, so the package
  jobs can be proven before a tag depends on them (CI_CD §8, §9, §11; TESTING §2).

### Fixed

- **The Android manifest gate asserted the wrong build.** `manifest` ran
  `processDebugManifest`, and its first runner run — the one that published 0.1.0 — failed on four
  counts: the debug source set Expo generates allows cleartext for Metro and re-adds
  `SYSTEM_ALERT_WINDOW`; the merger consumes `tools:node="remove"` and drops it, so "blocked" can
  only be asserted as absence; AndroidX adds a `DUMP`-guarded `ProfileInstallReceiver`; and
  expo-file-system's `FileSystemFileProvider` grants scoped URI access. The gate now asserts the
  **release** merge, checks that no blocked permission is granted, pins the profile installer's
  `DUMP` guard, allows only the document-picker provider to grant URI access, and prints the merged
  file when it fails. The release merge also carried `READ_MEDIA_IMAGES` (from
  expo-screen-capture), which is now blocked: the app blocks capture and never reads an image.
  SECURITY M2 and M3 were wrong about both and are corrected.

## [0.1.0] - 2026-12-07

### Added

- **Ready for a public release, with the license settled.** The repository now ships `LICENSE`
  (AGPL-3.0-only for the whole tree), a `"license"` field in every `package.json`, a root
  `SECURITY.md` that routes reports through GitHub's private advisories, `CODE_OF_CONDUCT.md`
  (Contributor Covenant 2.1), issue forms, a pull-request template and Dependabot. ADR-0013 moved
  from Open to Accepted; the README, `CONTRIBUTING.md`, `DEPLOYMENT.md` and `CI_CD.md` now name the
  real repository and image (`ToguDV/BerryDisco`, `ghcr.io/togudv/berrydisco`) instead of
  placeholders.

- **The container image is published on a tag.** `publish-image` builds `linux/amd64` and
  `linux/arm64` on a `v*` tag, pushes `ghcr.io/togudv/berrydisco` with an SBOM and provenance, and
  signs the digest with cosign (keyless). Tags: `vX.Y.Z`, `X.Y`, `sha-<short>`, and `latest` on
  everything that is not an `-rc.`. Nothing is pushed from `main`, so `docker compose pull` in the
  deployment instructions now resolves to a real image instead of a local build.

- **A reference-host load test, and the ceiling it found.** `scripts/load-test.ts` (`pnpm bench:load`)
  seeds a catalogue, starts nothing itself, and drives three simulated devices for ten minutes
  against a stack whose api, worker and postgres are each capped at 1 CPU / 1 GB
  (`deploy/loadtest/docker-compose.load.yml`, project `berrydisco-load`): a desktop streaming a
  track with real-bitrate Range pacing and a seek every 30 s, a phone browsing cursors and
  refreshing its session, and a second phone uploading, editing playlists and batching play events.
  Every documented target that this host can measure was met with room to spare — browse p95
  27.9 ms against a 150 ms target, stream TTFB p95 3.2 ms, zero underruns, zero errors, zero OOM
  kills, api at 16.4 % of one core and 7.0 % of its 1 GB. The wall is elsewhere: the account-wide
  600-reads-per-minute window is shared by every device of the single user, so a deliberate 15 rps
  probe drew 354 × `429` with `Retry-After` 1–20 s, while CPU and memory stood idle. The report says
  which target each number answers, and which it does not: `PRODUCT_SPEC` §10.1's "50 rps for 60 s"
  is unreachable by contract, and the 20 000-track catalogue is 20 real imports plus SQL-inflated
  rows whose paths do not exist — stated in [`docs/qa/LOAD_TEST.md`](docs/qa/LOAD_TEST.md), which is
  linked from TESTING §6 and the M1 exit criterion it measures.

- **`packages/auth`, because a package was importing an application.** `packages/test-utils` reached
  three directories up into `apps/api/src/lib/auth.ts` for `ensureAdminUser`: the layering rule in
  ARCHITECTURE §4 was stated and enforced nowhere, since there is no `turbo` here (ADR-0001's
  no-task-runner amendment) and no eslint boundary rule. Argon2id parameters, the password policy,
  the rehash rule and the single-user bootstrap moved into `@berrydisco/auth`; `apps/api/src/lib/auth.ts`
  re-exports them so no caller changed, and `packages/test-utils` imports the package. The rule is
  now a test: `packages/test-utils/src/layering.test.ts` fails if a package reaches into an
  application, if one application reaches into another, or if anything outside `apps/mobile` reaches
  into the mobile workspace — and it asserts that it actually read the tree, so a broken walk cannot
  make it pass vacuously.

- **SEC-23 and SEC-27, the last two security cases.** The cover bomb is real: `bomb-cover.flac`
  (173 958 B) carries a valid 7000 × 7000 Adam7-interlaced PNG that inflates to 147 MB of RGB, and
  `test/fixtures/generate-bomb-cover.mjs` rebuilds it byte-identically. The interlacing is the point
  — libvips streams a progressive PNG row by row (52 MB peak) and materialises an interlaced one
  (188 MB). The control is `MAX_COVER_PIXELS = 16 000 000` in `apps/worker/src/metadata.ts`,
  enforced from the image header before a pixel is decoded plus `limitInputPixels` on the decode;
  the artwork is dropped with a `cover_skipped` warning naming the cap, the import still succeeds as
  `partial`, and the RSS delta stays under 64 MiB where sharp's own default would have allowed a
  49 MP bomb. SEC-27's timing half is now falsifiable without a wall clock: the unknown-account path
  is asserted, by wrapping `@node-rs/argon2.verify`, to run exactly one real verification against a
  hash with the stored cost parameters — replacing the `DUMMY_HASH` branch with `false` makes the
  test fail with zero calls, which is the property the 15 %-mean-response-time assertion was
  approximating badly.

- **The main process of the desktop app logs, and redacts.** `apps/desktop/src/main/logger.ts` writes
  one JSON object per line to stderr with the API's redaction rules plus one strict rule of its own
  (an absolute path is written as `<redacted>/<filename>`), and it is wired into the boot path, the
  session manager, telemetry, the upload engine and the stream proxy. `logger.test.ts` fails if any
  of six credential shapes survives, if a circular Electron-style error escapes, or if the API's
  rules ever get stricter than the desktop's. Writing it found three of its own bugs: `Bearer` was
  redacted and the token after it was not, JSON bodies leaked because the pair rule only understood
  `key=value`, and a throwing getter took the logger down.

- **The desktop's API paths are generated from the contract.** `pnpm contract:types` now writes a
  third artefact, `apps/desktop/src/main/api-paths.g.ts` (43 operations, prefix read from the
  document's own `servers` block): a typed `apiPath()` that refuses an unknown operation id or a
  missing path parameter, and `resolveApiPath()`, the reverse direction the renderer's IPC channel
  needs. `api-client.ts` contains no hand-written URL — a source-level test says so and is proved to
  bite on a planted snippet — so a route the document does not have is now a type error or a test
  failure rather than a runtime 404.

- **Coverage is measured, and the floor is a gate.** `@vitest/coverage-v8` with the `coverage` block
  in `vitest.config.ts`: off for a plain `pnpm test`, on for `pnpm coverage`, which CI runs in the
  `verify` job. The thresholds are the measurement rounded down, not an aspiration (2026-12-07:
  122 files, 15 025 lines, 49.40 % lines / 71.15 % branches / 74.91 % functions), with per-glob
  floors on `apps/api/src/domain/**` and `apps/api/src/routes/stream.ts`. Two of ADR-0010's floors
  are **not** met and TESTING §2 now says so instead of calling them targets: api lines are 77.07 %
  (80.89 % without `cli.ts`) and `domain/` branches 64.81 %. The ADR also asks for 100 % of
  `apps/api/src/lib/ranges.ts`, a file that does not exist — `parseRange` is module-private in
  `routes/stream.ts`, and the gate points there.

- **The Windows installer and the macOS DMG have somewhere to be built.** Neither can be built on a
  Linux host (no wine; `--mac dmg` stops at `spawn sips ENOENT`), so the configuration now matches
  what ships: a `mac` target (`dmg` + `zip`, unsigned, `identity: null`) and a GitHub publish
  provider, which makes electron-builder emit the update feed the roadmap asks M2 to exercise. A
  `desktop-package` CI matrix builds all three installers on their own runners with `--publish
  never`, asserts each feed names a file that exists with the right version, and never runs on a PR.
  Measured here: AppImage 132 821 858 B in 26.56 s with a matching `latest-linux.yml`, macOS zip
  127 864 832 B with `latest-mac.yml`. `electron-updater` is still not a dependency: consuming the
  feed is M3, and CI_CD §8.2 lists exactly what that commit has to add.

- **A guard for the queue table.** `apps/worker/src/runtime.test.ts` asserts that the queues
  `registerQueues()` hands to pg-boss are exactly the ones `QUEUES` declares, each exactly once.
  Declaring a queue without a consumer is now a failing test instead of a line of dead configuration
  (`media.derivative`, removed below, was one for four milestones).

- **A dev build signs itself in, in both clients.** `pnpm dev:mobile` and `pnpm dev:desktop`
  export `ADMIN_EMAIL`, `ADMIN_PASSWORD` and the API address from `.env` as client-visible dev
  defaults (`EXPO_PUBLIC_BERRYDISCO_DEV_*` for the Expo bundle, `VITE_BERRYDISCO_DEV_*` for the
  Electron renderer); the connect form and the login form arrive filled and submit themselves
  once per launch, so a cold start lands in the library with no taps. Typing the LAN address and
  the admin password on every restart added nothing after the first run, and a stale DHCP address
  was the usual reason a launch failed. Four boundaries: the values exist only when all three are
  present in `.env`, they are read only in a dev build (`__DEV__`, `import.meta.env.DEV`), they
  are never stored in the repository, and one refused probe or refused password stops the
  attempt — the forms are prefilled and editable, and signing out stays signed out. The rules are
  tested on the module and on the store (`devDefaults.test.ts`, `devAutoSignIn.test.tsx`,
  `dev-credentials.test.ts`); a release build has none of it, because `.env` does not reach CI.

- **The Android client is React Native (Expo), replacing the Flutter app
  ([ADR-0018](docs/adr/0018-react-native-client.md)).** Same screens, same copy, same tokens; one
  language for all three clients. expo-router gives every screen a URL, which is what the new
  design gate needs: `expo export --platform web` renders the shipping components through
  `react-native-web`, and Playwright screenshots 17 screens at 390 × 844 next to the four Android
  reference frames from `design/mockup.html` — no emulator and no device. The 131 Dart tests became
  437 Jest cases (the state machines were ported rule for rule, including one telemetry record per
  listen and the upload engine's resume/replay edges), and the two generated artefacts now live in
  the app's own tree: `src/api/schema.g.ts` from `pnpm contract:types` and
  `src/design/tokens.g.ts` from `pnpm tokens`, both committed and diffed by `pnpm verify`.
  Security controls moved with it and are asserted twice: the Expo config test (cleartext denied,
  backups off, exact permission set, no deep-link scheme) and a generated-manifest check after
  `expo prebuild` (one exported component, no smuggled permission, a typed mediaPlayback service).
  Two deliberate changes: the loopback stream proxy is gone because `expo-audio` accepts per-source
  headers, so cleartext is denied everywhere including loopback; and the login screen keeps
  `FLAG_SECURE` through `expo-screen-capture`. Two guarantees are **not** verified on a
  development host and are documented as such: the upload foreground service and the media
  notification. Tapjacking protection (`setFilterTouchesWhenObscured`) has no React Native
  equivalent and is tracked as a device follow-up.

- **The tracks table is virtualised ([ADR-0017](docs/adr/0017-virtualised-upload-list.md)), and a
  finished upload leaves the drawer after five seconds.** Both are the same complaint: the two
  lists that grow with a library were drawn in full. The table keeps its real `<table>`, its
  `<colgroup>`, `table-layout: fixed` and its sticky `thead`; only the rows between the first and
  the last visible index exist, and two `aria-hidden` spacer rows carry the height of the rest.
  That is why the columns, the responsive rules that hide genre/format below 1100 px and the
  sticky header needed no rewrite — the alternative (a CSS-grid table) would have re-derived all
  three. Rows are `memo` on the track's identity plus its index, and each row subscribes to its
  own playing state, so pressing play re-renders one row instead of every visible one. The window
  is computed against `.route-scroll` (the route scrolls, not the table) with `scrollMargin` set
  to the table's offset inside it, because every page renders a header above the list. If no
  scroll container is found the table falls back to rendering every row: a slow list beats an
  empty one. On the drawer side, `done`, `duplicate` and `cancelled` rows leave the list five
  seconds after they settled, so a folder import ends as an empty list with an accurate footer
  rather than as a scroll of things that already happened; failures stay, because `Retry failed`
  lives on them, and the footer counts every row of the batch, retired or not
  (`lib/upload-expiry.ts`). Retirement hides rows in the renderer only — the engine keeps the
  queue, so closing and reopening the drawer does not bring them back and `Clear finished` is
  still what actually drops them. One timeout for the whole list, not one per row. Not ported to
  the Android sheet, which still keeps every finished row (`design/DESIGN.md` §5.4).

- **The desktop upload drawer is virtualised ([ADR-0017](docs/adr/0017-virtualised-upload-list.md)).**
  A 1,039-file folder put 15k–19k nodes in the document and rebuilt them on every emit, so the
  drawer crawled while the engine worked. `.drawer-body` is now the scroll element of a
  `@tanstack/react-virtual` window over `.upload-list`: measured with `measureElement` (the error
  line grows a row from 76 px to 98 px), keyed on `UploadRow.id`, `overscan: 8`, 84 px estimate.
  The 8 px gap is the `<li>`'s bottom padding, so spacing is written down once and is part of the
  measured height. `UploadRowItem` is `memo` with an explicit comparator over the fields it
  renders plus four `useCallback` handlers: a delta may carry a row again with a fresh object
  and a recomputed `retryAfterMs`, so identity alone would never bail out. The one upload context is split into actions,
  rows (the drawer is the only consumer), a one-pass summary (`lib/upload-summary.ts`) and a
  primitive active count, so the topbar, the sidebar and its playlist links stop re-rendering
  behind the scrim; the route tree is built once in `App.tsx`. The progress fill is `scaleX()` on
  a 100 % width instead of a `width` transition, so a tick composites instead of re-laying-out
  the row, and scroll anchoring is kept by hand (`overflow-anchor: none`) because rows are
  removed under the window. One new dependency, `@tanstack/react-virtual` 3.14, renderer-only:
  the virtualisation touches neither the main process nor the IPC contract. The list is virtualised
  for two rows as well as two thousand — one code path, and the one the e2e journeys exercise — and focus returns
  to the list container when a focused Cancel/Retry button scrolls out of the window.

- **The uploads IPC channel carries deltas, not the whole queue.** `berry:upload:changed` sent
  every row every 180 ms: 236 kB of JSON and a 278 kB structured clone per tick at 500 rows, and
  a brand-new array of brand-new objects each time, so no consumer could bail out. It now carries
  `UploadsDelta` — `{rev, upserts, removed}` — the rows that actually moved, tombstones for the
  rows that left, and a monotonic revision that increases by exactly one per delta.
  `uploads.list()` stays the full list and gains `snapshot()` (`UploadsSnapshot`: rows plus the
  revision they are current at) as the resync path, which is the only way a caller can prove
  which rows no longer exist (ADR-0007).
  `apps/desktop/src/renderer/src/lib/uploads-cache.ts` is the reducer: a revision gap
  (`rev > state.rev + 1`) resyncs from the snapshot instead of guessing, a duplicate or
  out-of-order revision is ignored, a repeated id inside one delta is last-write-wins, a row the
  same delta both upserts and removes is removed, and an empty delta keeps the array's identity
  so a 500-row queue that is not moving costs zero renders. `retryAll` is one call:
  `berry:upload:retry-many` (`uploadRetryManyInputSchema`, `{retried}` result) prepares every
  failed row, then writes the queue once and emits one delta, instead of 400 queue rewrites and
  400 copies of the queue. Library refetches are held to one per 1.5 s over the keys an import
  can change, replacing the catch-all invalidation that refetched every active query once per
  imported file.

- **`pnpm bench:upload` (`scripts/bench-upload.ts`).** Measures the three costs the queue pays,
  without a server and without Electron: the public snapshot (`list()`, its JSON, and a
  `structuredClone` round trip — one IPC hop) at 100, 500 and 2,000 rows; the persisted queue
  (`persistNow()`, bytes on disk, and the share of them that is `chunkRanges`); and
  `collectAudioFiles()`, the walk every desktop path into the queue goes through, with `strace -c`
  syscall counts when it is installed. The engine is the real one driven through its real
  `init()` / `list()` / `persistNow()`; the last line is one JSON object of the same data, so two
  runs can be diffed line by line.

- **`GET /imports?ids=` polls a whole importing queue in one request.** The desktop engine polled
  one request per importing row at 1 Hz and then 0.2 Hz, which is ~744 requests/h against a per-job
  budget of 600/h: a job that queued for longer than ~50 minutes was answered `429` and the client
  paused the row. The new operation takes up to 100 comma-separated import ids and answers
  `{items: [ImportJob]}` in request order, reusing the single-id read's query and its `Retry-After:
  1` while anything is unsettled; ids that name no job are omitted rather than answered 404. It
  carries its own per-account bucket (7200/h, `SECURITY.md` §5.3) so it is not starved by the
  600/min read window, and the per-job 600/h of `GET /imports/{id}` is unchanged. The engine's
  scheduler keeps its shape — one timer, `POLL_CONCURRENCY` requests in flight, the shared 429 gate,
  the 10-minute `import_timeout` per row, `cancelAll` clearing every poll — but a tick now costs one
  request whatever N is. `docs/api/openapi.yaml` (`listImports`, `ImportJobList`, `ImportIds`),
  `packages/contracts` (`importIdsQuerySchema`, `MAX_IMPORT_BATCH`), `API.md` §7.1/§10/§11 and the
  Dart client (hand-written until `dart run swagger_parser` runs) follow.

- **"Stop all" for a folder upload, desktop and mobile.** The upload drawer had one cancel per
  row, which is the wrong unit when a folder of 1,039 files is queued. `Engine.cancelAll()` /
  `UploadEngine.cancelAll()` stops rather than hides: it aborts the request in flight (one
  `AbortController` in the Electron main process, one Dio `CancelToken` on Android), clears the
  pending retry/backoff timers so a `Retry-After` cannot wake a cancelled transfer, deletes the
  persisted queue rows so a restart does not resume them, sends the documented
  `DELETE /uploads/{id}` for each open session, and stops the foreground service. Rows already
  `importing` are left alone: the bytes are on the server and the import is queued, so the track
  arrives either way, and an import that finished stays imported. New IPC channel
  `berry:upload:cancel-all` (`ipcChannels.uploadCancelAll`, result
  `{ cancelled: number }` in `uploadCancelAllResultSchema`), exposed through preload as
  `window.berry.uploads.cancelAll()`. The drawer shows one destructive control while anything is
  pending, labelled with the count it will stop, and leaves one settled line (`Stopped 12
  uploads`). No confirmation dialog and no explanatory copy.
- **`retryAfterMs` on `UploadRow`**, so a paced transfer is a state the interface can render
  instead of a failure it has to apologise for.

### Changed

- **The deployment documents were reconciled with a live run of the stack, and three statements
  were wrong.** `DEPLOYMENT.md` §3 claimed the checked-in compose file passes `ACME_EMAIL` (it does
  not) and shows a `LIBRARY_SCAN_ROOTS` line the file never had — the variable is parsed by
  `packages/config` and read by nothing, so the doc now says that instead of implying a scan that
  cannot happen. §12.4 now records that the auto-HTTPS `308` does carry `Server: Caddy`, while the
  site block does not. §11 gained the two failures a first install hits: a `pgdata` volume created
  with a different `POSTGRES_PASSWORD` (Postgres reads it only on first init) and port 80/443 already
  in use. Re-run end to end on one host: `up -d --build`, `api` healthy, login, readiness, a chunked
  upload imported, a `206` range byte-identical to the source, and Caddy with `tls internal` serving
  HTTP/2 with a verified local root.

- **The deployment path was executed, and three of its files were broken.** `deploy/docker-compose.yml`
  plus `deploy/Caddyfile` had never been run on this host, and the first run proved why that matters:
  the Caddyfile could not start at all with the shipped `.env.example` (`email {$ACME_EMAIL}` with an
  empty `ACME_EMAIL` is a parse error, so the container restart-looped), `DEPLOYMENT.md` §2's quick
  start produced a stack that exited 1 because `ADMIN_PASSWORD` was still the placeholder, the
  documented readiness `503` body did not exist, and `deploy/backup.sh` had never run — it had no
  restic invocation, let `DATA_DIR=/data` from `.env` clobber the host path, and staged its dump in a
  host temp file. All four are fixed and the numbers are recorded in `DEPLOYMENT.md` §12: `up -d` to
  the first `206` in 12.79 s median over three runs, a `tls internal` handshake, a 100.9 MiB upload
  through Caddy, and a restic backup and restore with matching row counts and sha256. A Caddyfile
  that cannot start reached the tree because nothing parsed `deploy/`, so
  `apps/api/test/security/deploy-artifacts.test.ts` now does.

- **`.dockerignore` exists, because the build context is the repository root.** `deploy/docker-compose.yml`
  builds from `..`, and nothing excluded `data/` — on a real install that is the entire music
  library. The first measured build attempt transferred 11.75 GB and was still growing when it was
  stopped; with the file, the image builds from a 248 kB context in 1 m 15 s.

- **`media.derivative` is gone.** The queue name was declared in `packages/db/src/queue.ts`, pg-boss
  created it on every boot, ARCHITECTURE §10 listed it as part of the system — and nothing enqueued
  or consumed it, because the transcode cache it exists for is M4. The name and its consumer now
  arrive together in M4, and the roadmap says so.

- **Docs that described behaviour the code does not have.** `SECURITY.md` §7.1 documented a
  `plugins/security-headers.ts`, a CSP, a long `Permissions-Policy`, a `cross-origin` media policy
  and HSTS from the API; the API sends none of those (`onSend` sets `nosniff`, `DENY`,
  `no-referrer`, `interest-cohort=()`, `same-origin`, and HSTS belongs to the proxy, which now does
  send it). §7.3 called `TRUST_PROXY` a CIDR; `packages/config` parses a boolean. ARCHITECTURE §4
  claimed the layering rule was enforced by eslint boundaries and `turbo` — neither exists. The
  contract's terminal import states are `succeeded | partial | failed`, not `done`: fixed in
  ARCHITECTURE §5.1 and in `PRODUCT_SPEC` P2, AC-07, §7 and the upload-success metric.

- **The M2 handoff is retired.** `HANDOFF.md` tallied nine gaps; every one of them is either closed
  above, closed with a measurement, or reduced to something only a physical phone or a real VPS can
  produce — and those are named in TESTING §8.4 rather than in a file that describes a moment in
  time. Its remaining "not verified here" list is the honest evidence list in
  [`docs/ops/DEPLOYMENT.md`](docs/ops/DEPLOYMENT.md) §12 and TESTING §7.3/§8.4.

- **The mobile gates now assert what the review found them assuming.** The design gate checks the
  canvas on all 17 screenshots instead of the first one: every `shoot()` proves a
  `color.surface.canvas` surface covers the viewport, and the expected colour is converted from
  the token rather than copied into the spec (`apps/mobile/e2e/design.spec.ts`).
  `no-raw-values.test.ts` scans `.ts` as well as `.tsx` and covers metric literals — padding,
  margin, gap, inset, size, line height, opacity, elevation — both as style properties and as
  numeric JSX props, plus `boxShadow`; `e2e/` is out of scope by path, not by an allow-list entry.
  The merged-manifest check reads what Gradle actually merged: `manifest` is a blocking job that
  runs `:app:processDebugManifest` and asserts
  `android/app/build/intermediates/merged_manifests/`, and `apk` drops to an advisory compile gate
  (`.github/workflows/ci.yml`, [ADR-0018](docs/adr/0018-react-native-client.md),
  [CI_CD.md](docs/ops/CI_CD.md) §9, `SECURITY.md` §4.2).

- **User-facing copy has one home: `apps/mobile/src/i18n/en.json`.** Every string a screen shows is
  read through `t('dotted.key')` at the call site instead of being written in the component, so a
  screen test that asserts exact English copy and a translator both have one place to look; a key
  missing from the table throws in development. The words themselves are unchanged
  (`apps/mobile/src/i18n/`, [ADR-0018](docs/adr/0018-react-native-client.md)).

- **Documentation follows the code.** ADR-0018, `SECURITY.md` §4.2, `TESTING.md` §8 and
  `CI_CD.md` §9 describe the gates, the per-event telemetry field, the signing-out scope and
  the blocking manifest job as they now are — including the two Android-only guarantees no gate on
  this host can report.

- **The mobile client's batch import poll is generated, not written by hand.** The two files that
  carried `GET /imports?ids=` were hand-written in `swagger_parser`'s style because the toolchain
  looked absent: `which flutter` and `which dart` return nothing on this host, but the SDK is
  installed at `/home/togu/.local/flutter/bin` (Flutter 3.50.2, Dart 3.14.2). Regenerating with
  `dart run swagger_parser -f swagger_parser.yaml` replaced both with the real output — the model
  identical apart from formatting, the client minus its "hand-written" note — so the drift gate in
  `.github/workflows/ci.yml` now compares generated code against generated code. The generator
  refuses to overwrite a file it did not write, so the hand-written model had to be deleted first;
  that is documented in `docs/qa/TESTING.md` §8 with the RAM budget (`flutter test
  --concurrency=1`, ~20 s, 156 cases) and the golden and Playwright screenshot recipes.

- **The desktop engine does one pass per tick, not one pass per row.** At 1,000 queued files
  every row change touched the queue file, the emit and the poller on its own.
  - Queue writes go through one debounced, single-flight chain (`schedulePersist`, 700 ms), and
    `persistNow()` is an awaited barrier only where a caller needs one (`close`, `cancelAll`), so
    500 finishing rows are one write and one rename instead of 500 of each. The file is v2:
    acknowledged indexes are stored as runs (`chunkRanges`), 8 bytes per row instead of 1,641 for
    a 2 GiB file at `CHUNK_SIZE_BYTES`. v1 is still read, because a downgrade or a crash can
    leave one behind.
  - `publicRow` memoises one snapshot object per row per revision and takes the clock once for
    the whole snapshot (two rows with the same `retryAt` report the same `retryAfterMs`); `rows`
    gained an id index, so "is this row still mine" is a lookup instead of a scan; and `pump()`
    coalesces concurrent calls into one queue scan (`pumpRuns` instrumentation).
  - An acknowledged chunk is inserted into the ordered index (`insertChunkIndex`) instead of
    re-sorting the array per chunk: `O(k² log k)` becomes `O(k log k)` for k chunks in one file.
  - sha256 runs in two `node:worker_threads` workers (`HashPool`) instead of the main thread, with
    a fallback to this thread when the runtime refuses a worker: hashing no longer blocks the IPC
    channel or the drawer, and a worker that dies does not fail a file.
  - The selection walk is a bounded pool (`WALK_CONCURRENCY = 12`) instead of one `await` per
    entry, each path is stat'd exactly once and the size travels with it (`PathWithSize`, so the
    engine never stats it again), entries are sorted by code unit rather than by locale, and
    `MAX_FILES_PER_ADD` is applied once after collection over a deterministic list instead of
    mid-recursion.
  - Import status is one scheduler: one timer, `POLL_CONCURRENCY` requests in flight, and a tick
    is one `GET /imports?ids=` (the entry above). A pending poll no longer touches its row, so a
    queue that is only waiting is not rewritten.
  - Tests: `main/upload-engine.test.ts` 6 → 26 cases, `main/selection.test.ts` 8 → 11,
    `integration/uploads-throughput.test.ts` 3 → 5 (statement counts per chunk `PUT`),
    `integration/concurrency.test.ts` 8 → 9, plus the new
    `integration/uploads-batch.test.ts` (7), `lib/uploads-cache.test.ts` (18) and
    `lib/upload-summary.test.ts` (5).

- **A chunk `PUT` is one statement, not seven.** The route read the session, then the session's
  chunk list, then the index, then asked the repository for the index again, inserted,
  re-aggregated `sum(size)` over every chunk of the session and updated the counter — an
  `O(chunks²)` session, ~29 000 statements for 500 files of six chunks. `storeChunk`
  (`apps/api/src/repositories/uploads.ts`) is one `WITH` that inserts the chunk, bumps
  `bytes_received` by the bytes it actually stored and returns the digest already stored for that
  index, so the counter is incremental, a stored chunk cannot exist without a counted one, and a
  retried index is still answered `existing-identical` or `chunk_mismatch` correctly (one extra
  statement only when a concurrent writer's row is invisible to the same snapshot).
  `getUploadState` reads the session without its chunk list on the write path, a session created
  by `POST /uploads` answers `receivedChunks: []` by construction, and `POST /imports` is one
  `INSERT … RETURNING` instead of an insert and a read.

- **The worker writes fewer statements per track.** Assembly used to write `import_jobs.progress`
  once per chunk — the most statement-heavy step of an import, 3,000 UPDATEs for 500 files — so
  progress is now rate-limited to one write per 250 ms with the final chunk always written
  (`PROGRESS_WRITE_INTERVAL_MS`, `apps/worker/src/import.ts`). The `tracks` row and its
  `track_artists` link are one `WITH`, because the link can only exist for a row the transaction
  just inserted. `indexFile` reuses the digest the caller already resolved and the size the
  assembler already counted instead of re-reading them, and it removes the copy it moved when it
  loses the `ON CONFLICT (sha256)` race to another writer.

- **`POST /uploads` is 3600 per hour and 64 open sessions per account, not 60 per hour.** The old
  number was smaller than a library: the developer session's log has 282 `429`s, the hourly bucket
  firing at file 61 with `Retry-After` advertising 43 minutes, so 979 of 1,039 files never left the
  disk. The new pair expresses the two risks worth bounding — a retry loop creating sessions, and
  staged bytes in the inbox — while `limits.maxUploadBytes`, `assertFreeSpace()` and `library.gc`
  keep the disk honest. `GET /imports/{id}` gains its own 600/h per-job budget, and chunk `PUT`s and
  import polls no longer consume the 600/min account read window: a transfer must not starve the
  reads the interface needs to repaint. `docs/adr/0004-single-user-auth.md` carries the amendment,
  `SECURITY.md` §5.3 and `API.md` §7.3/§11 the table, `TESTING.md` §4.2 the cases.
- **Uploads pace themselves.** The desktop engine honours `Retry-After` with jittered backoff
  instead of retrying a 429 after 900 ms, never has more than two files in flight, and treats a 429
  as "wait" rather than "fail": the row keeps its session and its acknowledged bytes and restarts
  when the window opens. Rows the old engine failed with `rate_limited` are healed back into the
  queue on start. The drawer shows one `Paused · 43 min` line for the whole queue instead of one red
  "Too many attempts" per file per attempt, and that copy is gone: `rate_limited` reads "Waiting
  for the server." The mobile engine requeues a rate-limited row for the same reason.

### Fixed

- **The Windows installer was named differently from the update feed.** `electron-builder`'s NSIS
  target writes `BerryDisco Setup 0.1.0.exe` (spaces) while `latest.yml` publishes the URL-safe
  `BerryDisco-Setup-0.1.0.exe`, so the feed named an asset that does not exist. The
  `desktop-package` assertion caught it on the first tag (Windows only; the AppImage and the mac
  zip already matched). `nsis.artifactName` now emits the hyphenated name, so the file on disk and
  the `url` the updater resolves are the same string.

- **A Compose install's library was not gitignored.** `.gitignore` anchored the runtime-data rule to
  the repository root (`/data/`), but `deploy/docker-compose.yml` mounts `./data` relative to
  `deploy/`, so a real install wrote the whole library to `deploy/data/` — one `git add -A` away from
  a committed music collection. The pattern is now `/deploy/data/` too.

- **Every library read from the desktop app answered `not_found`.** The renderer builds its URLs
  relative to the API base (`/tracks?limit=100`) while the generated route table stores the
  document's templates with the server prefix (`/api/v1/tracks`), and `resolveApiPath()` only
  matched the prefixed spelling — so the IPC channel refused all of them, the window showed zero
  tracks, and the status bar said "offline" while the API was perfectly reachable. Both spellings are
  now accepted and pinned in `api-paths.test.ts`. The desktop E2E journeys caught this, not the unit
  suite that shipped with it, which is the argument for keeping them blocking.

- **The library and playlists screens offered two controls for one action, and one test found
  either.** The app bar renders an `Upload` / `New playlist` icon whose accessible name is the
  label; the empty state renders the same action as a button with the same label. With the list
  loaded and empty, both were mounted at once — two identical controls for one action, which
  DESIGN.md §2 forbids ("exactly one action") and a screen reader announces twice. The app bar's
  action now stands down while the empty state carries it, so there is exactly one at any moment.
  It surfaced as a flaky test, not a flaky screen: `playlistsScreen.test.tsx` pressed
  `getByLabelText('New playlist')` and failed with "Found multiple elements" whenever the query
  settled before the press — 1 run in 10 — while its sibling assertion `getByText('New playlist')`
  saw only the button's text and passed either way. Both screen tests now assert the count
  (`getAllByLabelText(...)` is length 1 in both states), which fails against the old screens.

- **Plays are accepted again.** `PlaybackEvent.source` is required and the client never sent it, so
  `POST /playback/events` answered `400` on every flush and no play was ever recorded. The platform
  is stamped on each event as it is sent — `android` — because the batch body is `{events}` with
  `additionalProperties: false` (`apps/mobile/src/features/telemetry/telemetryService.ts`,
  `domain/playEvent.ts`; `API.md` §10).

- **A refresh that cannot reach the server no longer signs you out.** A transport failure or a 5xx
  deleted the keystore's refresh token, so a phone that lost signal came back signed out and the
  next launch had no session to restore. Only a `401` from `/auth/refresh` ends the session now;
  anything else drops the stale access token and keeps the refresh token, so the next attempt is a
  retry rather than a fresh sign-in (`apps/mobile/src/features/auth/data/authRepository.ts`,
  [ADR-0004](docs/adr/0004-single-user-auth.md)).

- **Signing out leaves nothing of the previous session behind.** It now cancels the queries in
  flight, clears the query cache, dismisses the failure banner, empties the cover cache — memory
  and disk, whose keys are server ids — and stops the upload queue, deleting its rows so a restart
  does not resume them (`apps/mobile/src/core/services.ts`, `apps/mobile/app/_layout.tsx`;
  [ADR-0007](docs/adr/0007-client-state-and-offline.md)).

- **A chunk that meets an expired access token rotates instead of failing the file.** The chunk
  `PUT` bypasses `ApiClient`, so it never got the single rotation `API.md` §5 asks for: it now
  rotates once on a `401 token_expired` and replays the same bytes with the new bearer, and it has
  its own 60 s budget (`apiConfig.upload.chunkTimeoutMs`) so a stalled socket is a network failure
  the engine retries rather than a hang (`apps/mobile/src/features/upload/data/apiUploadGateway.ts`,
  `src/core/config/apiConfig.ts`).

- **The upload queue drains while it is making progress, and it starts at launch.** One `pump()`
  was one pass, which transfers two files and stops, so a folder import waited for the sheet to be
  reopened and a rate-limited row waited forever. A pump now runs passes until no row is pending or
  a pass moves neither a byte nor a stage, capped at 20, and the root layout pumps once per
  signed-in session (`apps/mobile/src/features/upload/presentation/uploadsController.ts`,
  `app/_layout.tsx`).

- **Android keeps playing with the screen off.** Each source is registered with the media session
  through `setActiveForLockScreen(true, metadata)` for its lifetime; without it the OS stops the
  audio after about three minutes in the background, which is what background playback needs
  (`apps/mobile/src/features/player/data/expoAudioEngine.ts`). The notification this drives is not
  verified on this host, and neither is the upload foreground service
  ([TESTING.md](docs/qa/TESTING.md) §8).

- **Every progress bar is 4 dp.** The height was a prop with a default of 4, and the one caller that
  passed `border-width.focus` shipped the bar at half the height `DESIGN_SYSTEM` §7.8 requires. It
  is `component.progress.track-height` with pill ends and no prop
  (`apps/mobile/src/design/components/ProgressBar.tsx`, `design/tokens.json`).

- **Signing out asks first.** Both scopes open a confirm dialog, because signing out is an access
  action (`apps/mobile/src/design/components/ConfirmDialog.tsx`,
  `src/features/settings/presentation/SettingsScreen.tsx`; [DESIGN.md](design/DESIGN.md) §6.4).

- **A `Retry-After` longer than a minute no longer reopens the queue early.** `wait()` clamps a
  sleep to one `MAX_WAIT_SLICE_MS` slice (60 s) and returns, and `waitForGate()` used it once: a
  gate advertising 43 minutes came back after one slice, so every request the burst was made of
  re-hit a closed window and collected another 429 (`API.md` §11). `waitForGate()` now walks the
  gate slice by slice until `gateUntil` is actually reached, and `Stop all` still aborts the
  sleeps, so a stopped queue cannot wake on a backoff.

- **An import that loses the digest race no longer leaves an orphan file.** When the `tracks`
  insert's `ON CONFLICT (sha256) DO NOTHING` found a row another writer had just committed, the
  file this job had already moved into `library/` stayed behind with no `tracks` row pointing at
  it. `indexFile` now removes the copy it moved before it returns the other writer's track id
  (`apps/worker/src/import.ts`).

- **Mobile client wired into CI, and its formatting debt paid.** `apps/mobile` had 120 passing
  tests, a clean `flutter analyze --fatal-infos` and a working debug APK, but nothing ran them on a
  pull request, and 96 of its 117 hand-written Dart files were not `dart format` clean.
  - `.github/workflows/ci.yml` gains a `mobile` job (JDK 21, Flutter 3.50.2 pinned with the pub
    cache enabled, Gradle cache): `flutter pub get`, the format gate,
    `flutter analyze --fatal-infos`, `flutter test`,
    `dart run swagger_parser --check -f swagger_parser.yaml`, and `flutter build apk --debug` with
    the APK uploaded. A `changes` job (`dorny/paths-filter`) gates it and is the required check,
    following the guard-job pattern in `docs/ops/CI_CD.md` §6. The build inherits
    `android/gradle.properties` (1.5 GB, two workers, no parallel projects) and a step fails the
    job if that cap drifts.
  - `apk-release` builds the release APK after `mobile`, which is the only step that runs R8 and
    resource shrinking. It is advisory (`continue-on-error`): `android/app/build.gradle.kts` signs
    release with the debug keystore, so it is not the shipping artefact — the signed AAB stays in
    the `release` job (`CI_CD.md` §9).
  - `scripts/check-mobile-format.sh` is the gate: `dart format --output=none
    --set-exit-if-changed` over `git ls-files` for `apps/mobile`, minus `lib/api/**` and
    `**/*.g.dart`. Generated code is excluded because 71 of the 92 generated files are not
    format-clean by design and rewriting them would turn every regeneration into a diff
    (AGENTS.md §2.9); they are proven by regeneration instead. Exposed as `pnpm format:mobile` and
    `pnpm format:mobile:fix`.
  - The `verify` job now diffs `apps/mobile/lib/design/tokens.g.dart` alongside
    `packages/design-tokens/dist`, so a hand-edited token file is a red build.
  - 96 files reformatted, and the 13 `curly_braces_in_flow_control_structures` infos the formatter
    exposed fixed by adding braces (no behaviour change). A second `dart format` run is a no-op
    and the 120 tests still pass.

- **Worker: parallel import batches with per-job settlement.** `WORKER_CONCURRENCY` used to set the
  pg-boss batch size while the handler walked the batch with a `for` loop, so the queue claimed N
  jobs and processed them one at a time; a single throw also settled the whole batch, so one
  unreadable file retried its healthy siblings.
  - `apps/worker/src/batch.ts`: bounded runner (never more than `batchSize` handlers, never rejects)
    and a pg-boss `perJobResults: true` handler, so completion, retry and failure are decided per
    job. `apps/worker/src/runtime.ts` holds the queue wiring so tests and the benchmark can drive it.
  - `WORKER_CONCURRENCY` now means "concurrent import handlers per worker process" and is clamped to
    `MAX_PARALLEL_IMPORTS = 4` (one in-flight import can hold a 16 MiB cover decoded by sharp, ~70 MB
    worst case; 4 × 70 MB fits the 1 GB worker limit, 16 does not). `import.scan`, `tags.write` and
    `library.gc` stay at one job in flight; see [ARCHITECTURE §5.4](docs/ARCHITECTURE.md) and
    [DEPLOYMENT §7](docs/ops/DEPLOYMENT.md).
  - Shutdown stops fetching first (`offWork`), gives the batch in flight 8 s, then fails what is left
    so it is retried on the next start; an unhandled rejection is logged instead of exiting.
  - Measured with `scripts/bench-import.ts` (24 imports over `test/fixtures`, real pg-boss, real
    worker, dev host): 39.9 jobs/s at concurrency 1, 61.2 at 2 (1.53×), 87.9 at 4 (2.20×); per-job
    p95 40 ms / 44 ms / 39 ms. Pool ceiling 4–6 SQL connections + 5 pg-boss, 0 lock waits.
  - Tests: 8 new cases in `apps/worker/test/integration/concurrency.test.ts` — sibling isolation,
    the concurrency ceiling, a rejected job not escaping the batch, the clamp, one and two poisoned
    jobs in a real batch, shutdown mid-batch (in-process and through the real entrypoint under
    `SIGTERM`) leaving no `active` job row, no `running` import, no orphan `tracks` row, no
    referenced-but-missing file and no leftover staging directory. 84 tests total.

- **M2 Android client, phase 1 (`apps/mobile`, [ADR-0016](docs/adr/0016-dart-client-generation.md)):**
  Flutter client scaffolded, with auth and library browsing end to end. No emulator on the
  development host, so the evidence is `flutter analyze`, `flutter test` and a debug APK.
  - Structure: `lib/features/<name>/{data,domain,presentation}` for `auth`, `library` and
    `settings`, plus `lib/core/{http,storage,config,errors,json}`, `lib/design/` and the generated
    `lib/api/`. ARCHITECTURE §8.2 updated with the two folders the original list did not name.
  - Token pipeline: `packages/design-tokens/scripts/generate-tokens.mjs` now also emits
    `apps/mobile/lib/design/tokens.g.dart` — one constant class per token group plus a
    `BerryTokens` `ThemeExtension`. `tokens.css` and `tokens.json` are byte-identical to before;
    `pnpm tokens` is idempotent.
  - Generated Dart client: all 42 operations from `docs/api/openapi.yaml` via `swagger_parser`
    (`dart run`, no Java, no `build_runner`). `GET /tracks/{id}/stream` returns
    `Stream<List<int>>` with `Range` and `If-None-Match`, so phase 2 seeking needs no regeneration.
  - Auth: connect (health probe) → login → session restore by refresh-token rotation, single-flight
    refresh on a 401 `token_expired` with exactly one retry, logout including `allDevices`, tokens
    in `flutter_secure_storage` only, `deviceId` persisted and sent per the contract.
  - Library: tracks, albums, artists and genres with cursor pagination, dedupe by server id,
    detail screens, and the empty/loading/error states from `design/DESIGN.md`. Riverpod holds the
    query cache for the session (the TanStack analogue) and drops it when the session ends.
  - Errors: one mapping from the contract's stable `code` values (`lib/core/errors`), so no screen
    writes an error string and no server message is displayed.

- **M2 Android client, phase 2a: uploads, play telemetry and the error surfaces
  (`apps/mobile`):** the client acquires music and reports plays, both outside the
  UI. The player, playlists and the upload sheet are phase 2b.
  - Upload pipeline: `POST /uploads` → `PUT` only the missing chunk indexes →
    `POST /uploads/{id}/complete` → poll `GET /imports/{id}`, driven by
    `features/upload/domain/upload_engine.dart`, which no screen owns. Two files in flight; a chunk
    retried only when a retry can fix it; `alreadyExists` and `409 duplicate_track` become a
    `duplicate` row that keeps the existing track id; `limits.maxUploadBytes` is refused before the
    first byte (AC-10).
  - Persisted queue: `data/sqflite_upload_queue.dart` (new dependencies `sqflite`, `path_provider`),
    one row per file with the server `uploadId`, the chunk size it dictated, the acknowledged
    indexes and the import id. One UPDATE per acknowledged chunk, so the index and the byte count
    move together. Nothing about a queued upload lives in memory.
  - Screen-off survival: `data/foreground_upload_keep_alive.dart` starts
    `flutter_foreground_task`'s service with **no** task handler, so the transfer stays in the app
    isolate and keeps the one single-flight refresh path (ADR-0004) instead of owning a second
    refresh token in a second isolate. Manifest gains `INTERNET` (the release manifest had none),
    `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS` and `WAKE_LOCK`.
  - Resume: the row is a hint and `GET /uploads/{id}` is the truth, so a restart sends only the
    indexes the server does not hold; a session the server forgot is re-created exactly once; a kill
    between `complete`'s 202 and the local commit is recovered from the `409` carrying the
    `importId`.
  - Play telemetry: `features/telemetry` batches `POST /playback/events` at ten events or thirty
    seconds (flushed on `AppLifecycleState.paused`), reuses the ids created at record time so a
    retry is a server-side no-op, keeps a retryable failure and drops a deterministic one, and caps
    the buffer at 200 events / seven days (ADR-0007). Zero UI.
  - Cover art: `lib/core/media` fetches `/tracks/{id}/cover` through the bearer-authenticated client
    and caches it on disk; an album's artwork is reached through a track that reports `hasCover`,
    because the contract has one cover route. `404 no_cover` is memoised and never retried; offline,
    a stale image is served and the monogram stays when there is nothing cached. Artists keep the
    monogram: v1 has no artist artwork.
  - Errors: `lib/core/errors/failure_copy.dart` holds one line per contract `code` (plus the five
    `details.reason` values that change the action, plus the two client-side upload codes), and
    `FailureSurface` + `BerryFailureBanner` is the single mechanism that shows a failure no screen
    owns. `SessionKeys` and the device identity moved to `lib/core/storage` so telemetry and the
    queue use the same install id as login.
  - Tests: 48 new cases (89 total) — upload state machine, duplicates and per-code failures, the
    SQLite queue's persistence and resume-after-kill through `sqflite_common_ffi` (enqueue, stop
    mid-chunks, reopen the database, assert only the missing index is sent), telemetry batching on a
    fake clock, the code→copy table, and the authenticated cover cache.

- **M2 Android client, phase 2b: player, playlists and collections, upload sheet
  (`apps/mobile`):** the phone can now play, curate and ingest from the UI.
  - Player: `just_audio` 0.10.6 + `audio_service` 0.18.19, with the queue state machine in
    `features/player/domain/player_machine.dart` (no widgets, no plugin) and one instance per
    process, so navigation and rebuilds cannot restart a track. Previous restarts after three
    seconds, a queue plays in order and stops at the end (no shuffle/repeat: M3), and the seek bar
    is bounded by the server's `durationMs` rather than the container's.
  - Authenticated streaming: `features/player/data/stream_proxy.dart` serves
    `GET /tracks/{id}/stream` from `127.0.0.1` under a random path segment, fetching upstream through
    the app's own `Dio`. The engine never holds a token, `Range` is forwarded and `206`/`Content-Range`
    relayed, and a `401` mid-track takes the ordinary single-flight refresh (`API.md` §14.3) instead
    of killing playback. The same proxy serves the notification's artwork. `AuthInterceptor` now
    reads the error envelope from a streamed 401 as well as a decoded one, so one policy covers both
    response modes.
  - Media session: `data/berry_audio_handler.dart` publishes the machine's snapshot as
    `playbackState`/`mediaItem` and forwards notification, lock-screen and headset commands back.
    Manifest gains `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, the `AudioService` service and the
    `MediaButtonReceiver`, `MainActivity` inherits `AudioServiceActivity`, and cleartext is allowed
    for loopback only (`res/xml/network_security_config.xml`) because that is where the proxy lives.
    The media notification is `mediaPlayback`-typed and survives a pause; it is not swipe-dismissed
    while paused, by design.
  - Playlists and collections: list, create (manual and smart), rename, delete, add/remove tracks,
    and drag reorder over `PATCH /playlists/{id}/items` as a **full permutation**, applied
    optimistically and rolled back on failure with one line (AC-26, AC-28). Smart collections are
    listed read-only with the server's evaluated count; the rules form uses only the contract's
    closed `field`/`op` vocabulary and refuses an invalid pair client-side before any request
    (AC-27). v1 has no dry-run route (`API.md` §13), so the count shown is the server's last
    evaluation, never a client-side guess.
  - Upload UI: `file_picker` 13.4.1 filtered to the eight accepted extensions, feeding the existing
    `UploadService` unchanged; the sheet renders `UploadSnapshot` per file (stage, acknowledged-chunk
    progress, `duplicate` as "Already in library", the shared failure copy, cancel and retry) and
    never owns a transfer.
  - Navigation: the Playlists tab, playlist detail, collection detail, the rules form, Now playing
    and the mini player replace the three-tab placeholder; `design/DESIGN.md` §3.2 and the screen
    inventory (§4 row 23) now describe what exists. The share target and the deep link remain
    unimplemented and are marked as such.
  - Tests: 30 new cases (120 total) — the queue state machine on a fake `AudioEngine` (server
    duration, linear end-of-queue, previous threshold, seek clamping, buffering, failed load and
    retry, one telemetry record per listen, one machine per process), the loopback proxy over a real
    `HttpClient` (no token in the URL, `Range`/`Authorization` forwarded, `401` refreshed once,
    unrefreshable `401` answered), playlist reorder rollback and the permutation, the closed rule
    vocabulary and AC-27's client-side refusal, and the upload sheet's five states.

- **Tag write-back ([ADR-0015](docs/adr/0015-tag-writeback.md), Proposed):** `PATCH /tracks/{id}`
  now writes the edited tags into the file instead of only into the index, so a rescan keeps the
  edit (PRODUCT_SPEC P1).
  - `apps/worker/src/tags/`: hand-written writers for MP3 (ID3v2.3/2.4, unknown frames preserved),
    FLAC (Vorbis comments, all other metadata blocks preserved) and non-fragmented M4A/MP4
    (`moov.udta.meta.ilst`, `stco`/`co64` shifted when `moov` grows). No new runtime dependency;
    the image is unchanged.
  - Atomic write: temporary file in the same directory, `fsync`, read-back verification with
    `music-metadata`, `rename()`. Mode and ownership preserved, path and filename untouched, mtime
    is the write time so file-sync tools see the change.
  - New queue `tags.write` with the existing retry policy; terminal failures (`read_only`,
    `disk_full`, `file_missing`, `verify_failed`) stop retries, transient ones back off. A
    `library.gc` sweep re-enqueues lost jobs and resolves the crash window between `rename()` and
    the digest update.
  - Migration 0005: `tracks.tag_write_{status,error,revision,sha256,at,claimed_at}` and
    `track_content_hashes` (superseded digests, so re-importing a pre-edit copy is still
    recognised as the same track). Duplicate detection now consults both
    (`findTrackIdByContentHash()`).
  - Additive v1 contract: `Track.tagWriteStatus`, `Track.tagWriteError`, capability
    `library.patch.tag-writeback`. No new route and no new status code.
  - Tests: 9 writer cases (fixtures, audio-payload preservation, idempotence, faststart offset
    shifting, refusal, temp cleanup) and 11 integration cases (pending state, write-through, four
    dedupe cases, `unsupported`, `read_only`, index rebuild, crash-window adoption, capability).
  - Fixture: `test/fixtures/06-aac-faststart.m4a` (AAC, `moov` before `mdat`).

- **M2 desktop client (core MVP flows):**
  - `apps/desktop`: Electron main/preload/renderer with React 19, Vite, TanStack Query,
    Zustand and React Router. Main owns token custody (`safeStorage` with a memory-only
    fallback), refresh single-flight, resumable uploads persisted across launches, playback
    telemetry batching and a loopback media proxy so the renderer never sees a token.
  - Screens: connect/login, tracks/albums/artists/genres with cursor pagination, album/artist/
    genre detail, playlists (manual + smart rule editor), Needs review, metadata edit, upload
    drawer, persistent player bar and queue, settings with capabilities and sign-out.
  - `packages/design-tokens`: `design/tokens.json` → committed `tokens.css` and `tokens.json`;
    no raw visual values in the renderer. `packages/contracts/src/ipc.ts` declares the typed,
    Zod-validated IPC surface shared by main and preload.
  - AppImage packaging and NSIS configuration; Windows packaging is configured but not tested
    on the Linux development host.

M2 remains open on a **physical-device pass**: the Android client ships and its Jest, manifest
and APK gates run on CI, and the packaged desktop app has a Playwright E2E, but the upload
foreground service, the media notification, the lock-screen session and the expo-sqlite driver are
only proved on a phone (`docs/qa/TESTING.md` §8.4). The three desktop installers build on CI; they
are unsigned and have not been installed by anyone but the maintainer.

- **M1 backend (implementation of the frozen v1 contract):**
  - pnpm monorepo with `packages/contracts` (generated OpenAPI types + Zod request schemas),
    `packages/db` (Drizzle schema, SQL migrations, pg-boss queues, UUIDv7), `packages/fs`
    (path policy, sanitisation, container detection, hashing), `packages/config` and
    `packages/test-utils`.
  - `apps/api`: Fastify 5 server implementing auth, tracks, albums, artists, genres, uploads,
    imports, Range streaming, covers, playlists, smart collections and playback events. One
    error envelope, request ids, weak ETags, cursor pagination, idempotency keys, rate limits,
    security headers and a readiness probe.
  - `apps/worker`: resumable-upload assembly, `import.upload`, `import.scan`, `library.gc`,
    tag parsing with `music-metadata`, cover extraction with `sharp`, canonical file placement,
    transaction-safe indexing and retry/dead-letter behaviour through pg-boss.
  - `apps/api/src/cli.ts`: `reset-password`, `revoke-sessions`, `unblock`, `rescan`, `gc`.
  - `deploy/`: multi-stage Dockerfile (bundled `dist/` entrypoints), Compose stack with
    Postgres/api/worker, Caddy TLS profile and a backup script.
  - Tests: unit tests for paths/detection/rules/contracts and integration tests against real
    Postgres for auth rotation, uploads/imports, browse/edit/delete, Range/ETag streaming,
    playlists, smart rules, collections and playback dedupe.
  - CI workflow: docs links, contract drift, typecheck, lint, tests with a Postgres service and
    a Docker image build.


- **Documentation foundation (M0):**
  - `docs/ARCHITECTURE.md` — system context, container view, monorepo layout, data model,
    upload/streaming flows, cross-cutting concerns, risks.
  - 13 Architecture Decision Records (`docs/adr/`) covering toolchain, backend runtime, storage,
    auth, streaming, metadata/classification, client state, contract-first API, design tokens,
    testing, observability, recommendations, and the open license question.
  - `docs/product/PRODUCT_SPEC.md` and `docs/product/ROADMAP.md` — MVP scope, acceptance
    criteria, milestones M0–M4.
  - `docs/api/API.md` and `docs/api/openapi.yaml` — the HTTP contract, conventions, error codes,
    resumable upload protocol, streaming semantics.
  - `design/DESIGN.md`, `design/DESIGN_SYSTEM.md`, `design/tokens.json` and a self-contained
    `design/mockup.html` — UX flows, component specs, and a single source of truth for visual
    tokens.
  - `docs/qa/TESTING.md`, `docs/SECURITY.md`, and `docs/ops/*` — test strategy, threat model,
    deployment, CI/CD, observability, and the incident runbook.
  - `AGENTS.md`, `CONTRIBUTING.md`, `docs/GLOSSARY.md`, `.env.example`.

### Changed

- **Contract direction reversed in ADR-0014:** the reviewed OpenAPI document remains the source; TypeScript types are generated from it and Zod request schemas are checked against it. ADR-0008 is superseded on that point, not on contract-first.
- **`SmartRule.field` gained `metadataConfidence`** (additive within v1) so the seeded
  "Needs review" collection is expressible with the same closed rule vocabulary as every other
  collection. `docs/adr/0006` and `openapi.yaml` were updated together.
- **Failed-login counters are persisted in Postgres** (`login_failures`) instead of process
  memory, so a restart does not clear a lockout and `cli unblock` works across processes. The
  in-process limiter still handles short-window request throttling.
- **Container healthchecks use `GET /health`.** Readiness requires a Bearer token by contract;
  the Compose and quick-start probes were corrected accordingly.
- **Scope: playlists and smart collections moved from M3 into the MVP** (owner decision,
  2026-12-05). The API no longer marks `/playlists*` and `/collections*` as reserved; AC-26–AC-29
  define their acceptance. Roadmap effort and totals were re-estimated accordingly.
- **Design policy: restraint is normative.** `DESIGN.md` gains rules R1–R5 and a copy budget:
  no gradients, glows, shimmer or decorative blur; no helper text, subtitles or explainer
  paragraphs in the interface; icons and shapes before words. Tokens v1.2.0 removes the gradient
  group and `shadow.glow-accent` and adds flat cover colours (`color.artwork.*`).

### Deprecated

- Nothing.

### Removed

- Nothing.

### Fixed

- **The Dart client drift gate proves by regeneration.** The `mobile` job generated the client with
  `dart run swagger_parser --check` and trusted its exit code; it now runs the generator in write
  mode and fails on `git diff --exit-code -- apps/mobile/lib/api` plus an untracked-file check, the
  same `pnpm tokens` shape every other generated artefact uses, so a contract change that reached
  `docs/api/openapi.yaml` without a regenerated `lib/api/**` is a red job with the diff in the log.
  `--check` also compares the working tree rather than the committed one; see
  [`docs/adr/0016`](docs/adr/0016-dart-client-generation.md).

- **Streaming descriptor ownership:** the API now creates the read stream from the retained
  `FileHandle` instead of passing a raw fd from a collectable handle. The desktop playback E2E
  reproduced an `EBADF`/process exit when the handle was finalized mid-stream; the stream route
  now owns the descriptor for its lifetime and a repeated-range test covers it.

### Security

- Auth: Argon2id (OWASP baseline), rotating opaque refresh tokens hashed at rest, reuse
  detection that revokes the family, uniform `invalid_grant`, constant-time unknown-account
  verification and login lockout.
- Uploads: extension + magic-byte allow-list, sha256 dedupe, disk-space preflight, chunk
  `Content-Range` validation, checksum verification and no archive extraction.
- Files: every read/write goes through `resolveLibraryPath()` (traversal, control characters,
  Windows device names, symlink-escape checks, `O_NOFOLLOW`), and tag-derived path segments are
  sanitised.
- HTTP: empty CORS allow-list by default, security headers, redacted logs, request ids, rate
  limits and no stack traces in error responses.
- Containers: non-root user, read-only root filesystem, `cap_drop: ALL`,
  `no-new-privileges`.

---

## Release conventions

- The `Unreleased` section accumulates during a milestone; on release it is renamed to the
  version with the release date and a new empty `Unreleased` section is added on top.
- Entries are written for the **user**, not the committer: "Uploads resume after a dropped
  connection", not "refactor ChunkWriter".
- Security-relevant changes get their own subsection entry and a note in the release notes,
  even when small.
- The application version in `CHANGELOG.md`, `package.json` and the Docker image tag are the
  same string. The OpenAPI `info.version` is the contract version (`1.0.0` for the frozen v1
  document), not the server semver; `/server/info` reports both `version` and `apiVersion`.

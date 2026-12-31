/**
 * AUTO-GENERATED from docs/api/openapi.yaml. Do not edit by hand.
 * Regenerate with: pnpm contract:types
 */

export interface paths {
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Liveness probe
         * @description Returns 200 as soon as the process can answer HTTP. It intentionally performs no database or filesystem check, so it is safe as a container healthcheck. Requires no authentication and is never cached.
         */
        get: operations["getHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Readiness probe with dependency detail
         * @description Checks database connectivity, job-queue reachability and that the data directory is writable. Returns 503 (with the standard error envelope and dependency detail in `details.readiness`) when any check fails; the endpoint requires authentication because it exposes infrastructure state, so container healthchecks should use `GET /health` and operators probe readiness with a token.
         */
        get: operations["getReadiness"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/server/info": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Server identity, limits and capabilities
         * @description The discovery endpoint clients call after login. Feature-gate behaviour on the `capabilities` array, never on `version`, because capabilities are additive within v1 while the server version moves independently. Advertised `limits` are enforced by the upload endpoints.
         */
        get: operations["getServerInfo"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/server/stats": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Library counters
         * @description Cheap aggregate counters derived from the index at read time. Detailed listening statistics live on the sibling `stats.detail` endpoints (`/server/stats/tracks`, `/server/stats/albums`, `/server/stats/artists`, `/server/stats/year-in-review`); this endpoint deliberately returns totals only.
         */
        get: operations["getServerStats"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/server/stats/tracks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Per-track listening aggregates over a window
         * @description Aggregates derived from `play_events` at read time (no counter columns): one row per played track with `playCount`, `lastPlayedAt`, `totalMsPlayed` and `completedCount`. The optional window is `[from, to)` over the event start instants. Rows sort by the chosen metric descending, ties broken by track id ascending; there is no cursor because `limit` caps the ranking the client asked for.
         */
        get: operations["getTrackStats"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/server/stats/albums": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Per-album listening aggregates over a window
         * @description Same derivation and window semantics as `/server/stats/tracks`, grouped by album. `playedTrackCount` counts distinct tracks of the album with at least one event in the window.
         */
        get: operations["getAlbumStats"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/server/stats/artists": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Per-artist listening aggregates over a window
         * @description Same derivation and window semantics as `/server/stats/tracks`, grouped by credited artist (`track_artists`); a track with no credited artist falls back to its album artist, which is the same identity `Track.artists` exposes. A play on a track with two credited artists counts once for each of them.
         */
        get: operations["getArtistStats"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/server/stats/year-in-review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * One calendar year's listening aggregate
         * @description Totals for one UTC calendar year (the current year when `year` is omitted): play and completion counts, distinct tracks/albums/artists, the twelve monthly buckets and the ten most played tracks. The artist identity is the credited-artist rule of `/server/stats/artists`.
         */
        get: operations["getYearInReviewStats"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/server/playback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Latest playback position per device and track
         * @description Multi-device resume. Returns the latest play event for each `(deviceId, trackId)` pair — filtered by `deviceId` and/or `trackId` when given — newest first. With only `trackId`, a client on another device learns where playback stopped elsewhere; with neither, it gets a bounded "continue listening" list of the most recent positions. `positionMs` is the client-reported offset when the event carried one, otherwise `msPlayed`. A `completed` row is a finished listen, not a resume offer; the client decides whether to restart it.
         */
        get: operations["getPlaybackResume"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Exchange credentials for a token pair
         * @description The only credential-accepting endpoint. Returns a 900 s access token and a 2592000 s opaque refresh token bound to the supplied device. Every failure returns `invalid_credentials` whether or not the account exists; five failures per 15 minutes per IP+account are allowed before `rate_limited`.
         */
        post: operations["login"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Rotate a refresh token
         * @description Invalidates the presented refresh token and returns a new pair. Presenting a token that was already rotated revokes the entire token family, so a client must serialise refreshes (single-flight). Every refresh failure, whether the token is unknown, expired, revoked or reused, answers 401 `invalid_grant`: the response is deliberately indistinguishable so a replay of a stolen token learns nothing. This endpoint is never idempotent; retrying a successful refresh with the old token is treated as reuse.
         */
        post: operations["refreshToken"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Revoke a refresh token or every device
         * @description Revokes the presented refresh token. With `allDevices: true` every refresh token of the account is revoked, which is how a lost installation is revoked from another one. The access token keeps working until it expires (at most 900 s). A client that was revoked remotely learns it on its next refresh, which returns 401 `invalid_grant`.
         */
        post: operations["logout"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Current account
         * @description Returns the single account behind the access token. Useful as a cheap token-validity probe after the app restarts, and as the source of the display name shown in the UI.
         */
        get: operations["getCurrentUser"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tracks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List tracks
         * @description Cursor-paginated track index. All filters combine with AND; results are stable for a given `sort` and cursor, and the weak ETag changes whenever the library or the query result changes, so `If-None-Match` revalidation is cheap. `total` is intentionally absent because counting a filtered track set is not cheap.
         */
        get: operations["listTracks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tracks/{trackId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one track
         * @description Returns the full track row, including format details and playback counters. A weak ETag derived from `updatedAt` makes revalidation free for clients with a metadata cache.
         */
        get: operations["getTrack"];
        put?: never;
        post?: never;
        /**
         * Delete a track
         * @description Removes the track from the index. `deleteFiles` defaults to `false`, which leaves the original bytes on disk: a later rescan will re-index them, so only use it to clean the index. `deleteFiles=true` deletes the audio file and its derived artwork, and is irreversible.
         */
        delete: operations["deleteTrack"];
        options?: never;
        head?: never;
        /**
         * Edit track tags
         * @description Updates editable metadata. The index is updated inside the request; the edit is then written into the file's embedded tags by the worker (ADR-0015), so a rescan keeps it. `tagWriteStatus` reports that write: `pending` until it runs, then `written`, `failed` (with `tagWriteError`), or `unsupported` for a container this release cannot tag in place. `filePath` never changes: editing tags does not rename or move the file. `sha256` is not settable through the API; it becomes the digest of the rewritten bytes once the tag write succeeds, and the previous digest remains resolvable for dedupe. Changing `album` or `albumArtist` re-links the track to the matching album, creating it when it does not exist; `genreId` must reference an existing genre.
         */
        patch: operations["patchTrack"];
        trace?: never;
    };
    "/tracks/{trackId}/enrich": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Refresh and cache external metadata for a track
         * @description Manual refresh on an automatic system: the worker backfills missing metadata in the background (ADR-0027), and this route explicitly looks up the stored title and credited artist of this track on MusicBrainz first and falls back to Deezer when MusicBrainz has no match or is unavailable (ADR-0029), caching the result now. Available when the server runs with `ENABLE_ENRICHMENT` enabled (the default; ADR-0026) and advertises `enrichment.musicbrainz`; a disabled server answers 404 `not_found`, as does a track that neither provider matches. An upstream failure answers 503 `service_unavailable`; a successful lookup replaces the cached row for the track.
         */
        post: operations["enrichTrack"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tracks/{trackId}/lyrics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read the cached lyrics for a track
         * @description Returns the cached lyrics for one track, fetched on demand from public keyless providers (LRCLIB primary with synced LRC and plain text, lyrics.ovh fallback with plain text; ADR-0032) and stored in `track_lyrics`. The route never performs an outbound request on the request path: on a cache miss it enqueues one deduplicated `lyrics.fetch` worker job and answers 404 `not_found` with `details.reason: lyrics_pending`, so the client polls until the row exists or a fresh failure window applies. A track with no provider match answers 404 with `details.reason: lyrics_not_found` (suppressed 30 days); a recent provider failure answers 404 with `details.reason: lyrics_unavailable` (suppressed 15 minutes). With `ENABLE_LYRICS=false` every call answers 404 `not_found` with `details.reason: lyrics_disabled` before spending quota.
         */
        get: operations["getTrackLyrics"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tracks/{trackId}/lyrics/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Refresh and cache lyrics for a track
         * @description Manual refresh that looks up the track's stored title, credited artist and duration on the public lyrics providers now, stores the result in `track_lyrics` and returns it. Shares a 10-request / 60-second per-account bucket with the other refresh calls on this route; a provider with no match answers 404 `not_found` (`details.reason: lyrics_not_found`), an upstream failure answers 503 `service_unavailable`, and a disabled server (`ENABLE_LYRICS=false`) answers 404 `not_found` (`details.reason: lyrics_disabled`) before spending quota.
         */
        post: operations["refreshTrackLyrics"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tracks/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Delete many tracks
         * @description Removes every supplied track from the index in one request: its playlist items and play events go with it (foreign keys cascade), and an album that loses its last track loses its row. Ids that are not in the index are reported in `missing` instead of failing the request, because a client cache can be stale (ADR-0007); one unknown id never makes the batch a 404.
         *     `deleteFiles` defaults to `false`, which leaves the audio files on disk: a later rescan re-indexes them, so use it to clean the index only. `deleteFiles=true` unlinks the audio file and its derived artwork, which is irreversible and why the client asks for a typed confirmation (`DESIGN.md` §6.3). At most 200 ids per request; the desktop client caps a single selection at that number and never splits one confirmation into two requests.
         */
        post: operations["deleteTracks"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tracks/{trackId}/stream": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Stream the original audio file
         * @description Serves the stored original with `Accept-Ranges: bytes`; `Range` requests return 206 and an unsatisfiable range returns 416 with `Content-Range: bytes *\/<size>`. The weak ETag lets a client revalidate without re-downloading, and `Cache-Control` is deliberately `private, max-age=0, must-revalidate` so a seek never serves a stale file after a re-import. When the server advertises `transcode.cache` and a derivative of this track exists, the same response carries the derivative instead: `X-Berry-Audio-Source: derivative`, the profile name in `X-Berry-Transcode-Profile`, the derivative's container `Content-Type` and its own weak ETag. Without a derivative the bytes are the original and `X-Berry-Audio-Source` says `original`; the server enqueues the transcode job, so a later play can use it. `GET /tracks/{trackId}/download` is unaffected: it always serves the original file.
         */
        get: operations["streamTrack"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        /**
         * Headers for the stream (HEAD)
         * @description Same resolution and headers as `GET /tracks/{trackId}/stream` without a body, including `X-Berry-Audio-Source` and `X-Berry-Transcode-Profile` when a derivative answers. Clients use it to probe `Content-Length`, `Accept-Ranges`, the container `Content-Type` and the ETag before deciding whether to seek.
         */
        head: operations["headTrackStream"];
        patch?: never;
        trace?: never;
    };
    "/tracks/{trackId}/download": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Download the original file
         * @description Same bytes and Range support as `/stream`, but `Content-Disposition: attachment` with a sanitised filename, so a browser or client saves instead of playing it. A client can use it to keep a local copy of a track.
         */
        get: operations["downloadTrack"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tracks/{trackId}/cover": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Embedded cover art
         * @description Returns the cover extracted at import time, derived from the album so identical artwork is stored once. Tracks without embedded art return 404 with `details.reason` set to `no_cover`; clients should render a placeholder rather than retry.
         */
        get: operations["getTrackCover"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/albums": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List albums
         * @description Albums are derived rows grouped by album artist and title, ordered by title by default. `total` is included here because it is computed from a cheap aggregate; filtered lists still return the filtered total. Album detail does not embed its tracks: fetch them with `GET /tracks?albumId=...`.
         */
        get: operations["listAlbums"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/albums/{albumId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one album
         * @description Album metadata plus its aggregate counts. Tracks are not embedded: fetch them with `GET /tracks?albumId={albumId}` and order by `discNo`, then `trackNo`, in the client (the v1 sort vocabulary has no disc/track field).
         */
        get: operations["getAlbum"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/albums/{albumId}/cover": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Cached external album cover
         * @description Returns the cached external album cover fetched from Deezer through the guarded enrichment client (ADR-0029), content-hash-addressed under `derived/enrichment/album/<sha256>.<ext>`. Supports `If-None-Match`; an album without a cached cover, or whose file is missing, answers 404 with `details.reason` set to `no_cover` - fall back to embedded artwork or the placeholder rather than retry. Never redirects to an external host.
         */
        get: operations["getAlbumCover"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/albums/{albumId}/enrich": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Refresh and cache external metadata for an album
         * @description Manual refresh on an automatic system: the worker backfills missing metadata in the background (ADR-0027), and this route explicitly looks up the stored title and artist credit of this album on MusicBrainz first and falls back to Deezer when MusicBrainz has no match or is unavailable (ADR-0029), caching the result now. Available when the server runs with `ENABLE_ENRICHMENT` enabled (the default; ADR-0026) and advertises `enrichment.musicbrainz`; a disabled server answers 404 `not_found`, as does an album that neither provider matches. An upstream failure answers 503 `service_unavailable`; a successful lookup replaces the cached row for the album.
         */
        post: operations["enrichAlbum"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artists": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List artists
         * @description Artists include both album artists and track-level performers; `albumCount` is non-zero only for artists that own at least one album. `sort=title` sorts by display name (the frozen v1 sort vocabulary has no separate `name` value).
         */
        get: operations["listArtists"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artists/{artistId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one artist
         * @description Artist metadata with album and track counts. Albums by this artist are fetched with `GET /albums?artistId={artistId}`; tracks are fetched with the same filter on `GET /tracks`.
         */
        get: operations["getArtist"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artists/{artistId}/related": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List artists related to one artist
         * @description Deterministic related-artist list computed from stored library metadata only: no external call and no cache row. Relatedness is scored against the seed's owned tracks (tracks where the artist is the album artist or a credited track artist): 2 points per genre shared with the seed's top eight genres (ordered by track count descending, then genre id ascending) and 1 point per album on which both artists are credited (as album artist or track artist). Only artists with a score above zero and at least one album or credited track are returned, ordered by score descending, display name ascending, then id ascending. `total` counts every artist with a non-zero score before `limit` is applied. The seed never appears; a library with no shared genres or credits answers an empty list rather than a fallback.
         */
        get: operations["getRelatedArtists"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artists/{artistId}/image": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Cached artist photo
         * @description Returns the cached artist photo fetched from Deezer or Wikimedia through the guarded enrichment client (ADR-0028, ADR-0029), content-hash-addressed under `derived/enrichment/artist/<sha256>.<ext>`. Supports `If-None-Match`; an artist without a cached image, or whose file is missing, answers 404 with `details.reason` set to `no_image` - render a placeholder rather than retry. Never redirects to an external host.
         */
        get: operations["getArtistImage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/artists/{artistId}/enrich": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Refresh and cache external metadata for an artist
         * @description Manual refresh on an automatic system: the worker backfills missing metadata in the background (ADR-0027), and this route explicitly looks up the stored name of this artist on MusicBrainz first and falls back to Deezer (plus Wikipedia/Wikidata for the biography) when MusicBrainz has no match or is unavailable (ADR-0029), caching the result now. Available when the server runs with `ENABLE_ENRICHMENT` enabled (the default; ADR-0026) and advertises `enrichment.musicbrainz`; a disabled server answers 404 `not_found`, as does an artist that neither provider matches. An upstream failure answers 503 `service_unavailable`; a successful lookup replaces the cached row for the artist.
         */
        post: operations["enrichArtist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/genres": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List canonical genres
         * @description Returns the normalised genre table, not the raw tag strings: aliases such as `DnB` and `Drum & Bass` collapse into a single `drum-and-bass` row, and unknown genres are kept with a generated slug rather than dropped. Counts reflect tracks currently indexed.
         */
        get: operations["listGenres"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/genres/{genreId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Rename a genre display name
         * @description Edits the curated alias table described in ADR-0006. Only the display `name` is editable; `slug` is immutable because it is the normalisation key, and aliases are managed by the server's seed plus import normalisation, not by this endpoint.
         */
        patch: operations["patchGenre"];
        trace?: never;
    };
    "/soulseek/searches": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start a Soulseek search
         * @description Starts an asynchronous search on the Soulseek network through the configured slskd companion and answers 202 immediately. Poll `GET /soulseek/searches/{searchId}` to watch results arrive; the network search completes after about 15 seconds of quiet. Results are filtered to the server's allowed extensions and `limit` and de-duplicated per `(username, filename, size)`. A server with `SOULSEEK_ENABLED=false` answers 404 `not_found` with `details.reason: soulseek_disabled` before spending its rate-limit bucket; an unreachable slskd answers 503 `service_unavailable` with `details.reason: soulseek_unavailable`.
         */
        post: operations["startSoulseekSearch"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/soulseek/searches/{searchId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Poll a Soulseek search
         * @description Returns the current state and normalised results of a search started by `POST /soulseek/searches`. `state` is `running` until the network search completes and `complete` afterwards; `results` grows while running. The response is capped at the server's result limit and `truncated` says whether further matches were dropped. A search id the companion does not know answers 404 `not_found`.
         */
        get: operations["getSoulseekSearch"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/soulseek/downloads": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List recent Soulseek downloads
         * @description Returns the most recent download records, newest first. Each record carries its durable state, progress, validation warning (if any), terminal error and linked track. Poll while any item is in a non-terminal state (`queued`, `downloading`, `validating`, `awaiting_confirmation`, `importing`).
         */
        get: operations["listSoulseekDownloads"];
        put?: never;
        /**
         * Download a Soulseek search result
         * @description Resolves `resultId` against the companion's stored search `searchId` — the client never sends a remote path — and queues one durable download. The worker asks slskd for the file, validates the completed bytes with the same metadata, decode and integrity checks as an upload, and then indexes them through `import.upload`. A lossless file that looks like it came from a lossy source is held in `awaiting_confirmation` instead of being indexed; confirm it or discard it. If validation rejects the file the download fails with a stable error code and nothing enters the library. A file whose digest is already indexed succeeds with `alreadyInLibrary: true` and the existing `trackId`.
         */
        post: operations["createSoulseekDownload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/soulseek/downloads/{downloadId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one Soulseek download
         * @description Returns one download record by id, including its progress, warning, error and linked track.
         */
        get: operations["getSoulseekDownload"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/soulseek/downloads/{downloadId}/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Add a flagged download to the library anyway
         * @description Resumes a download held in `awaiting_confirmation` after the suspected-lossy-source heuristic flagged it. Enqueues the import pipeline; the response is the updated record in `importing`. Any other state answers 409 `conflict`.
         */
        post: operations["confirmSoulseekDownload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/soulseek/downloads/{downloadId}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Cancel or discard a Soulseek download
         * @description Cancels a queued, downloading, validating or awaiting-confirmation download, asks slskd to cancel any active transfer and removes staged bytes. Cancelling an already cancelled record is a no-op and returns it; an `importing`, `succeeded` or `failed` record answers 409 `conflict` — an in-progress import is not cancelled through this route.
         */
        post: operations["cancelSoulseekDownload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/soulseek/downloads/{downloadId}/retry": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Retry a failed or cancelled Soulseek download
         * @description Resets a failed or cancelled download to `queued` with a fresh batch id and enqueues it again, keeping the same record id. Only `failed` and `cancelled` records are retryable; every other state answers 409 `conflict`.
         */
        post: operations["retrySoulseekDownload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/uploads": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Open a resumable upload session
         * @description Creates a session and tells the client the chunk size (8 MiB), how many chunks are expected and whether the library already contains this content. When `sha256` is supplied and matches an existing track, the response is 201 with `alreadyExists: true` and the client must skip the byte transfer; otherwise a duplicate is only detected at completion (409 `duplicate_track`). Replaying the same `Idempotency-Key` returns the original session with `Idempotent-Replay: true`.
         */
        post: operations["initUpload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/uploads/{uploadId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Inspect an upload session
         * @description Returns the session state, including the ordered list of chunk indexes the server has already stored. This is how a client resumes after a restart: re-POST `/uploads` with the same file facts, then `GET` the session and upload only the missing indexes. A session that expired or was cancelled returns 404.
         */
        get: operations["getUpload"];
        put?: never;
        post?: never;
        /**
         * Cancel an upload session
         * @description Discards the staged chunks and marks the session cancelled; repeating the call returns 204. Cancelling a session whose completion was already accepted returns 409 because the import owns the files at that point.
         */
        delete: operations["cancelUpload"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/uploads/{uploadId}/chunks/{index}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Upload one chunk
         * @description Stores the raw bytes of one chunk. The request must declare the byte window in `Content-Range`; the server rejects windows that do not match `index * chunkSizeBytes`. Repeating a stored index with identical bytes is a no-op (204), which makes retries safe; different bytes for a stored index return 409.
         */
        put: operations["uploadChunk"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/uploads/{uploadId}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Finish an upload and enqueue the import
         * @description Verifies that every chunk index is present and that the received byte count matches the declared size, then enqueues an import job and answers 202. The import itself runs in the worker; poll `GET /imports/{importId}`. A sha256 that matches an indexed track returns 409 `duplicate_track` with the existing track id and no job is created.
         */
        post: operations["completeUpload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/imports/{importId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Poll an import job
         * @description Reports the state of the worker job that turns an upload into a track. While `status` is `queued` or `running` the response carries `Retry-After: 1`; clients poll every second for the first ten seconds, then every five. `partial` means the audio was imported but metadata was incomplete, and `warnings` explains what was missing.
         */
        get: operations["getImport"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/imports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Poll several import jobs in one request
         * @description The batch form of `GET /imports/{importId}`: one request answers the state of up to 100 import jobs, in the order their ids were requested. It exists because a folder import finishes many uploads at once and the client polls every importing row on the same tick; one request per row spent the per-job budget on rows that were merely waiting. Ids that do not name an existing job are omitted rather than answered with 404, so one stale id cannot fail a whole batch. While any returned job is `queued` or `running` the response carries `Retry-After: 1`, exactly as the single-id read does.
         */
        get: operations["listImports"];
        put?: never;
        /**
         * Single-shot import (scripts only)
         * @description Convenience endpoint for scripts and one-off jobs: a single multipart POST carrying the whole file, buffered to the inbox and enqueued as an import. It has no resume and no chunking, so clients must use the `/uploads` flow; the request is capped by `limits.maxUploadBytes` and the same codec allow-list.
         */
        post: operations["createImport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/playlists": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List playlists
         * @description Returns manual and smart playlists together. `total` is included because the playlist set is small and counted cheaply. Smart playlists expose their rule tree so the client can explain membership without a second request.
         */
        get: operations["listPlaylists"];
        put?: never;
        /**
         * Create a playlist
         * @description Creates a manual playlist, or a smart playlist when `isSmart` is true. Smart playlists require `rules` and reject item mutation; manual playlists reject `rules`. Names are not unique, so creation never conflicts, but a replayed `Idempotency-Key` returns the original playlist instead of a duplicate.
         */
        post: operations["createPlaylist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/playlists/{playlistId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one playlist
         * @description Playlist metadata and rule tree. Items are paged separately by `GET /playlists/{playlistId}/items`, which preserves playlist order rather than accepting a `sort` parameter.
         */
        get: operations["getPlaylist"];
        put?: never;
        post?: never;
        /**
         * Delete a playlist
         * @description Deletes the playlist and its items; tracks are never deleted. Returns 404 when the playlist does not exist.
         */
        delete: operations["deletePlaylist"];
        options?: never;
        head?: never;
        /**
         * Rename a playlist or change its rules
         * @description Updates `name`, `description`, and, for smart playlists only, `rules`. Manual playlists cannot be converted into smart playlists (or back) in v1 because the item semantics are not interchangeable; create a new playlist instead. Changing rules changes membership immediately and recomputes `itemCount`.
         */
        patch: operations["patchPlaylist"];
        trace?: never;
    };
    "/playlists/{playlistId}/items": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List playlist items in playlist order
         * @description Returns hydrated items ordered by `position` ascending. There is no `sort` parameter on purpose: reordering is an explicit mutation, not a view option. Smart playlists are evaluated on read and their items are read-only.
         */
        get: operations["listPlaylistItems"];
        put?: never;
        /**
         * Append tracks to a playlist
         * @description Appends tracks in the given order, or inserts at `position` when supplied. Duplicate tracks are allowed (a playlist may repeat a track). Smart playlists are computed and return 409; adding more than 500 tracks per request is rejected.
         */
        post: operations["addPlaylistItems"];
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Reorder playlist items
         * @description Replaces the item order with the supplied list of item ids. The set must equal the playlist's current item ids exactly (same members, no duplicates); membership changes use POST or DELETE on the item endpoints. The whole reorder is one transaction, which makes drag-and-drop a single request with no intermediate inconsistent state.
         */
        patch: operations["replacePlaylistItems"];
        trace?: never;
    };
    "/playlists/{playlistId}/items/{itemId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Remove one playlist item
         * @description Removes a single item and closes the gap so positions stay contiguous from zero. Removing an item that is already absent returns 204, but an unknown playlist returns 404; the distinction matters for a client retrying after a concurrent edit.
         */
        delete: operations["removePlaylistItem"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/playlists/mutations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Replay a batch of playlist mutations
         * @description Applies a batch of playlist edits in order and exactly once per `Idempotency-Key` (ADR-0007). The batch is atomic: one transaction applies every operation in array order or none, and any failure (unknown playlist or track, smart-playlist mutation, non-permutation reorder) rolls the whole batch back and answers with the failing operation's error. `Idempotency-Key` is required: replaying the same key with the same body returns the original response with `Idempotent-Replay: true` and applies nothing twice; the same key with a different body returns 409 `conflict` (`details.reason: idempotency_key_payload_mismatch`). A `create_playlist` operation may carry a client-generated `clientId`; later operations in the same batch may use that id in place of `playlistId` and the server resolves it to the created playlist. Each result echoes the resolved `playlistId` and, for creates, the `clientId`, so the client can replace its temporary ids. `replace_items` lists server item ids, so it can only reorder items that existed before the batch; items added earlier in the same batch are known to the client only after the replay answers. Clients gate on the `playlists.mutations.replay` capability.
         */
        post: operations["replayPlaylistMutations"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/collections": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List smart collections
         * @description Collections are rule-based views over the track index, including server-seeded ones (`recently-added`, `needs-review`, `never-played`, `lossless`). Membership is evaluated at read time, so counts change with the library and no job is involved. Built-in collections have a stable `slug`; clients should key those by slug and user collections by id.
         */
        get: operations["listCollections"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/collections/{collectionId}/tracks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the tracks in a collection
         * @description Evaluates the collection's rule tree and returns the matching tracks. The same sort and filter vocabulary as `GET /tracks` applies, except that filters cannot contradict the collection rules; they are combined with AND. `total` is omitted for the same reason as on `/tracks`.
         */
        get: operations["listCollectionTracks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/playback/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Record playback telemetry
         * @description Ingests a batch of play events (clients batch ten events or thirty seconds). Events are de-duplicated on `(deviceId, eventId)`, so a retry after a timeout is safe; duplicates are counted in the response instead of failing. The server stamps its own receive time in addition to the client's `startedAt`, which is what statistics use.
         */
        post: operations["recordPlaybackEvent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/library/organise/plan": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Dry-run the canonical-tree rename diff
         * @description Computes the rename plan and touches nothing: no file is moved, renamed or created. Each entry is a `from` → `to` pair; `collision` is set when the canonical name was taken and a ` (2)` suffix (then ` (3)`, up to ` (50)`) was chosen instead; a track that still collides at ` (50)` is reported as `blocked` and appears in no entry. Names are compared case-insensitively over the whole relative path, because SMB, NTFS and default APFS volumes treat `Song.flac` and `song.flac` as one file; a track whose path differs from its canonical path only by case counts as `unchanged`.
         *     The plan is ordered by track id and is deterministic for a given index, but it is advisory: `POST /library/organise/apply` recomputes it inside the worker, and files the index does not know about are re-checked on disk before anything moves. `summary` covers the whole library while `entries` is capped by `limit`; `truncated` says whether entries were dropped from the response only.
         */
        get: operations["planLibraryOrganise"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/library/organise/apply": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Move files into the canonical tree (explicit apply)
         * @description The only operation that moves a user's files, and it must be asked for explicitly with `{"confirm": true}`. Enqueues the `library.organise` job and answers `202` immediately: the worker computes the plan, reserves each destination with an exclusive create so a differently-cased sibling cannot be overwritten, renames, and updates `tracks.file_path`. Browse and streaming keep serving throughout; the rename is never on the request path. The dry-run is a separate operation and nothing moves without this call. Re-running is safe: tracks already at their canonical path are skipped, and the job is idempotent per track.
         */
        post: operations["applyLibraryOrganise"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recommendations/radio": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Start radio from a track, album or artist
         * @description Returns up to `limit` tracks in a deterministic order. Three signals fill the list, in this order: tracks resembling the seed (same album, album artist, genre or a nearby release year) carry `similar_to`; tracks the account plays often carry `because_you_play`; owned tracks that were never played, or not played for 30 days, fill the rest with `rediscover`. A `track` seed never appears in its own list; an `album` or `artist` seed is a similarity source, not a ban. Audio-feature similarity (ADR-0012) is not populated yet, so resemblance is derived from stored metadata; the response shape does not change when features land. The seed is required input, so a seed id the library does not contain answers `404` and a library with no tracks has no radio answer at all; with an existing seed the surface never fails for lack of history, it just returns fewer rows (possibly none, when the library holds nothing else to rank).
         */
        get: operations["startRadio"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recommendations/forgotten": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Tracks you played often and have not played for 30 days
         * @description Tracks with at least one play event whose last play is older than 30 days, ordered by play count descending and then by oldest last play. Every row carries `rediscover`. Unlike the other two surfaces this one never falls back to the whole library: a caller with no qualifying history gets `items: []`, because an unplayed track is not forgotten.
         */
        get: operations["getForgottenFavourites"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/recommendations/discovery": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Never-played tracks from what you play most
         * @description Tracks with no play event, ordered by how strongly their genre or album artist matches the account's most-played genres and album artists (recency-weighted play score), then by newest addition. Rows carry `because_you_play`. With no play history at all the same query degrades to the newest never-played tracks, and those rows carry `rediscover` because no listening signal chose them. When every track has been played the list is empty.
         */
        get: operations["getDiscoveryMix"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Full-text search
         * @description Ranked search over the library, grouped by entity. Ranking is Postgres full-text (`tsvector` over title/album/artist, accent-folded with `unaccent`) plus `pg_trgm` similarity, so a misspelling or a missing accent still matches; the score itself is not exposed, only the order. Each group is capped by `limit` and paginated independently: the response carries one opaque cursor per requested group, and a cursor is only accepted together with a single value in `types`, because it belongs to that group. The tracks group scores a bounded candidate set (at most 500 rows per candidate branch for the exact, title and album branches, and up to 1 000 rows for the artist branch), so a group whose candidate set is exhausted returns `nextCursor: null` even when more rows in the library would match. Retention inside each branch is deterministic: the exact branch ranks by `ts_rank` (ties on id) within its lowest-id 2 000-row margin, and the trigram branches keep by `(distance, id)` with any boundary tie completed by id, so a tie straddling a cap cannot make membership depend on the plan; a row beyond the exact margin can still be cut before scoring. Clients must check the `search` capability from `GET /server/info` before calling it; a server built before M3 answers 404.
         */
        get: operations["searchLibrary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** @description A destination that was already taken, and the suffix used instead. The comparison is case-insensitive across the whole path (` (2)` is appended before the extension). */
        OrganiseCollision: {
            /**
             * @description The only reason v1 resolves a collision; other kinds are additive.
             * @enum {string}
             */
            kind: "case_insensitive";
            /** @description The already-taken path, in the spelling the index or disk used. */
            path: string;
            /** @description The number appended in parentheses, 2 to 50 inclusive; a further collision makes the entry `blocked` instead of emitting ` (51)`. */
            suffix: number;
        };
        OrganiseEntry: {
            /** Format: uuid */
            trackId: string;
            /** @description Current `file_path`, relative to `data/library`. */
            from: string;
            /** @description Canonical destination, relative to `data/library`. */
            to: string;
            /** @description Null when the canonical name was free. */
            collision: components["schemas"]["OrganiseCollision"] | null;
        };
        OrganisePlan: {
            /** Format: date-time */
            generatedAt: string;
            summary: {
                /** @description Tracks considered. */
                tracks: number;
                /** @description Entries in the plan, before `limit` truncation. */
                moves: number;
                /** @description Already canonical (case-only differences count as unchanged). */
                unchanged: number;
                /** @description Entries that needed a suffix. */
                collisions: number;
                /** @description Entries abandoned after 50 suffixes; always zero on a sane library. */
                blocked: number;
            };
            /** @description True when `entries` was capped by `limit`. */
            truncated: boolean;
            entries: components["schemas"]["OrganiseEntry"][];
        };
        OrganiseApplyRequest: {
            /**
             * @description Explicit acknowledgement that this moves files. A false or missing value is `422 validation_failed`; there is no default.
             * @enum {boolean}
             */
            confirm: true;
        };
        OrganiseApplyAccepted: {
            /** @enum {string} */
            status: "queued";
            /**
             * Format: uuid
             * @description pg-boss job id, for log correlation.
             */
            jobId: string;
            /** Format: date-time */
            queuedAt: string;
        };
        /**
         * @description Opaque pagination token produced by the server and returned in `nextCursor`. It encodes the last row's sort key and id; clients must pass it back unchanged and must not parse it. It is bound to the query that produced it.
         * @example eyJrIjoiMTk5MiIsImlkIjoiMDE5NGQzZjItOGYxYS03YzNlLTliNmQtMmE0ZjVjOGUxYTEyIiwicSI6ImVlYjc2YmUwOWQ5M2U1OTEifQ
         */
        Cursor: string;
        /**
         * @description The only error shape in v1. `code` is stable and machine-readable; `message` is meant for humans and may change; `details` carries structured context (never secrets or stack traces); `requestId` matches the `X-Request-Id` header and the server logs.
         * @example {
         *       "error": {
         *         "code": "not_found",
         *         "message": "The requested track does not exist.",
         *         "details": {
         *           "resource": "track",
         *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1aff"
         *         },
         *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a10"
         *       }
         *     }
         */
        Error: {
            error: {
                /**
                 * @description Stable machine-readable error code.
                 * @enum {string}
                 */
                code: "invalid_request" | "validation_failed" | "unauthorized" | "token_expired" | "invalid_credentials" | "invalid_grant" | "forbidden" | "not_found" | "conflict" | "duplicate_track" | "payload_too_large" | "unsupported_codec" | "rate_limited" | "internal_error" | "service_unavailable" | "import_failed" | "method_not_allowed";
                /** @description Human-readable explanation, safe to display after localisation review. */
                message: string;
                /** @description Structured error context; shape depends on `code`. */
                details?: {
                    [key: string]: unknown;
                };
                /**
                 * Format: uuid
                 * @description Correlates with the `X-Request-Id` response header and server logs.
                 */
                requestId: string;
            };
        };
        /**
         * @description The single account that owns this instance. There is no signup and no second user.
         * @example {
         *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01",
         *       "email": "owner@example.com",
         *       "displayName": "Owner",
         *       "createdAt": "2026-01-04T08:00:00Z",
         *       "lastLoginAt": "2026-12-05T10:14:52Z"
         *     }
         */
        User: {
            /**
             * Format: uuid
             * @description Account UUIDv7.
             */
            id: string;
            /**
             * Format: email
             * @description Login identifier.
             */
            email: string;
            /** @description Name shown in the desktop client. */
            displayName: string;
            /**
             * Format: date-time
             * @description Account creation instant.
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description Last successful login, or null when unknown.
             */
            lastLoginAt?: string | null;
        };
        /**
         * @example {
         *       "email": "owner@example.com",
         *       "password": "correct-horse-battery-staple",
         *       "deviceId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05",
         *       "deviceName": "Studio laptop",
         *       "platform": "desktop"
         *     }
         */
        LoginRequest: {
            /**
             * Format: email
             * @description Account email.
             */
            email: string;
            /** @description Plaintext password, compared against the Argon2id hash. */
            password: string;
            /**
             * Format: uuid
             * @description Stable client-generated id for this install. Reuse it across logins so refresh tokens can be revoked per device.
             */
            deviceId?: string;
            /** @description Human-readable device name for the device list. */
            deviceName?: string;
            /**
             * @description Client platform, stored on the refresh-token row. `android` is retained for rows created before the Android client was removed (ADR-0023); no supported client sends it.
             * @default unknown
             * @enum {string}
             */
            platform: "desktop" | "android" | "cli" | "unknown";
        };
        /**
         * @example {
         *       "refreshToken": "3Jk9Qm2xT7vR1pLbN8sW4yHc5Fa0dGe6UoZiXrAt"
         *     }
         */
        RefreshRequest: {
            /** @description Opaque refresh token from the previous login or refresh response. */
            refreshToken: string;
        };
        /**
         * @example {
         *       "refreshToken": "9Wd4Nc1sK6yQ0pXbH2vT8zRf5MlA3eGu7JoYiPqBn",
         *       "allDevices": false
         *     }
         */
        LogoutRequest: {
            /** @description Token to revoke. Optional when `allDevices` is true, because revoking every token of the account does not require identifying one. */
            refreshToken?: string;
            /**
             * @description Revoke every refresh token of the account, signing out all devices.
             * @default false
             */
            allDevices: boolean;
        };
        /**
         * @description Token pair returned by login and refresh. The access token is held in memory only; the refresh token belongs in the platform keystore (Electron `safeStorage`), never in `localStorage` or a plain file.
         * @example {
         *       "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIwMTk0ZDNmMi04ZjFhLTdjM2UtOWI2ZC0yYTRmNWM4ZTFhMDEifQ.signature",
         *       "tokenType": "Bearer",
         *       "expiresIn": 900,
         *       "refreshToken": "3Jk9Qm2xT7vR1pLbN8sW4yHc5Fa0dGe6UoZiXrAt",
         *       "refreshExpiresIn": 2592000,
         *       "user": {
         *         "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01",
         *         "email": "owner@example.com",
         *         "displayName": "Owner",
         *         "createdAt": "2026-01-04T08:00:00Z",
         *         "lastLoginAt": "2026-12-05T10:14:52Z"
         *       }
         *     }
         */
        AuthTokens: {
            /** @description HS256 JWT, valid for `expiresIn` seconds. */
            accessToken: string;
            /**
             * @description Always `Bearer`.
             * @enum {string}
             */
            tokenType: "Bearer";
            /** @description Access-token lifetime in seconds (900). */
            expiresIn: number;
            /** @description Opaque rotating refresh token; single use. */
            refreshToken: string;
            /** @description Refresh-token lifetime in seconds (2592000). */
            refreshExpiresIn: number;
            user: components["schemas"]["User"];
        };
        /**
         * @description Minimal artist reference embedded in tracks to avoid an N+1 lookup.
         * @example {
         *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *       "name": "Aphex Twin"
         *     }
         */
        ArtistRef: {
            /**
             * Format: uuid
             * @description Artist UUIDv7.
             */
            id: string;
            /** @description Artist display name. */
            name: string;
        };
        /**
         * @description One indexed audio file. Format facts (`codec`, `container`, `bitrateKbps`, `sampleRateHz`, `channels`, `fileSizeBytes`, `sha256`) are immutable through the API; tags are editable with `PATCH /tracks/{trackId}`. `filePath` is deliberately absent because paths are an internal storage detail.
         * @example {
         *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *       "title": "Xtal",
         *       "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
         *       "albumTitle": "Selected Ambient Works 85-92",
         *       "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *       "albumArtistName": "Aphex Twin",
         *       "artists": [
         *         {
         *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *           "name": "Aphex Twin"
         *         }
         *       ],
         *       "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
         *       "genreSlug": "ambient",
         *       "genreName": "Ambient",
         *       "trackNo": 1,
         *       "discNo": 1,
         *       "year": 1992,
         *       "durationMs": 293000,
         *       "codec": "flac",
         *       "container": "flac",
         *       "bitrateKbps": 812,
         *       "bitrateMode": "lossless",
         *       "sampleRateHz": 44100,
         *       "channels": 2,
         *       "fileSizeBytes": 30015488,
         *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
         *       "metadataConfidence": "high",
         *       "playCount": 14,
         *       "lastPlayedAt": "2026-12-01T20:11:03Z",
         *       "addedAt": "2026-10-01T09:15:00Z",
         *       "updatedAt": "2026-10-01T09:15:00Z",
         *       "hasCover": true,
         *       "hasExternalCover": false
         *     }
         */
        Track: {
            /**
             * Format: uuid
             * @description Track UUIDv7.
             */
            id: string;
            /** @description Track title after normalisation. */
            title: string;
            /**
             * Format: uuid
             * @description Owning album UUIDv7.
             */
            albumId: string;
            /** @description Album title. */
            albumTitle: string;
            /**
             * Format: uuid
             * @description Album artist UUIDv7.
             */
            albumArtistId: string;
            /** @description Album artist display name. */
            albumArtistName: string;
            /** @description Track-level credits, in display order. */
            artists: components["schemas"]["ArtistRef"][];
            /**
             * Format: uuid
             * @description Canonical genre id, or null when the file had no usable genre.
             */
            genreId: string | null;
            /** @description Canonical genre slug, for example `drum-and-bass`. */
            genreSlug: string | null;
            /** @description Canonical genre display name. */
            genreName: string | null;
            /** @description Track number within its disc; 0 when unknown. */
            trackNo: number;
            /** @description Disc number; 0 when unknown or single-disc. */
            discNo: number;
            /** @description Release year, or null when the tags had none. */
            year: number | null;
            /** @description Duration in milliseconds. */
            durationMs: number;
            /**
             * @description Normalised audio codec.
             * @enum {string}
             */
            codec: "flac" | "mp3" | "aac" | "alac" | "vorbis" | "opus" | "pcm" | "aiff" | "wma" | "ape" | "dsd" | "unknown";
            /**
             * @description Stored container format; drives the stream `Content-Type`.
             * @enum {string}
             */
            container: "flac" | "mp3" | "mp4" | "ogg" | "wav" | "aiff" | "wma" | "ape" | "dsf" | "unknown";
            /** @description Average bitrate in kbit/s. */
            bitrateKbps: number;
            /**
             * @description Classification-friendly lossless flag used by smart rules.
             * @enum {string}
             */
            bitrateMode: "lossless" | "lossy";
            /** @description Sample rate in Hz. */
            sampleRateHz: number;
            /** @description Channel count. */
            channels: number;
            /** @description Original file size in bytes. */
            fileSizeBytes: number;
            /** @description Content digest; unique across the library and used for dedupe. */
            sha256: string;
            /**
             * @description Confidence of the tag/filename heuristics. `low` feeds the Needs review collection.
             * @enum {string}
             */
            metadataConfidence: "low" | "medium" | "high";
            /** @description Completed or partial plays recorded so far. */
            playCount: number;
            /**
             * Format: date-time
             * @description Timestamp of the last recorded play, or null when never played.
             */
            lastPlayedAt: string | null;
            /**
             * Format: date-time
             * @description When the track entered the index.
             */
            addedAt: string;
            /**
             * Format: date-time
             * @description When metadata last changed; drives the ETag.
             */
            updatedAt: string;
            /** @description Whether cover art can be fetched from `/tracks/{id}/cover`. */
            hasCover: boolean;
            /** @description Whether the track's album has a cached external cover that `/albums/{albumId}/cover` serves (ADR-0029). */
            hasExternalCover: boolean;
            /**
             * @description State of the file's embedded tags relative to the index (ADR-0015). `none` means no edit has been attempted since import, `pending`/`running` mean a write is queued or in progress, `written` means the file matches the index, `failed` carries a stable code in `tagWriteError`, and `unsupported` means the container cannot be tagged in place so the edit lives in the index only. Always present; optional in the schema for forward compatibility.
             * @enum {string}
             */
            tagWriteStatus?: "none" | "pending" | "running" | "written" | "failed" | "unsupported";
            /** @description Stable reason when `tagWriteStatus` is `failed` or `unsupported`: `read_only`, `disk_full`, `file_missing`, `unsupported_container`, `id3_version`, `fragmented_mp4`, `verify_failed`, `duplicate_content`, or a transient errno such as `ebusy`. `null` for `none`, `running` and `written`; a `pending` write may still carry the last transient code from a previous attempt, which the client shows as "saving", not as a failure. */
            tagWriteError?: string | null;
            /** @description Cached external enrichment (MusicBrainz primary, Deezer fallback; ADR-0024, ADR-0029), present on detail reads once fetched (by the automatic background backfill or an explicit refresh) and `null` when not cached yet. List responses omit it. */
            enrichment?: components["schemas"]["TrackEnrichment"] | null;
        };
        /** @description One synced lyric line with its start time in the track. */
        LyricsLine: {
            /** @description Line start offset in milliseconds from the beginning of the track. */
            timeMs: number;
            /** @description Lyric text of the line, without LRC timestamps or word-level tags. */
            text: string;
        };
        /**
         * @description Cached lyrics for one track from a public keyless provider (LRCLIB primary, lyrics.ovh fallback; ADR-0032). Display only: lyrics never modify tags, audio files or the track row.
         * @example {
         *       "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *       "source": "lrclib",
         *       "instrumental": false,
         *       "synced": true,
         *       "plain": "Is this the real life?\nIs this just fantasy?",
         *       "lines": [
         *         {
         *           "timeMs": 50,
         *           "text": "Is this the real life?"
         *         },
         *         {
         *           "timeMs": 6510,
         *           "text": "Is this just fantasy?"
         *         }
         *       ],
         *       "fetchedAt": "2026-12-31T10:15:00Z"
         *     }
         */
        TrackLyrics: {
            /**
             * Format: uuid
             * @description The track these lyrics belong to.
             */
            trackId: string;
            /**
             * @description Provider that supplied the cached lyrics.
             * @enum {string}
             */
            source: "lrclib" | "lyricsovh";
            /** @description True when the provider reports the track as instrumental (no lyric text). */
            instrumental: boolean;
            /** @description True when `lines` carries time-synced lyrics parsed from LRC. */
            synced: boolean;
            /** @description Plain-text lyrics without timestamps, or null when the provider supplied only synced lyrics. */
            plain: string | null;
            /** @description Time-synced lines ordered by `timeMs`; empty when only plain lyrics exist or the track is instrumental. */
            lines: components["schemas"]["LyricsLine"][];
            /**
             * Format: date-time
             * @description When the cached row was fetched.
             */
            fetchedAt: string;
        };
        /**
         * @description Cached external facts for a track from MusicBrainz or the Deezer fallback (automatic background backfill or explicit refresh; ADR-0024, ADR-0027, ADR-0029). Display only: it never replaces the track row's stored title or artist.
         * @example {
         *       "source": "musicbrainz",
         *       "musicbrainzId": "5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d",
         *       "title": "Xtal",
         *       "artistCredit": "Aphex Twin",
         *       "lengthMs": 293000,
         *       "firstReleaseDate": "1992-02-12",
         *       "isrcs": [
         *         "GBBPJ9200001"
         *       ],
         *       "tags": [
         *         "ambient",
         *         "electronic"
         *       ],
         *       "genres": [
         *         "ambient",
         *         "electronic"
         *       ],
         *       "fetchedAt": "2026-12-14T10:17:00Z"
         *     }
         */
        TrackEnrichment: {
            /**
             * @description Primary external source of the cached facts.
             * @enum {string}
             */
            source: "musicbrainz" | "deezer";
            /**
             * Format: uuid
             * @description MusicBrainz recording identifier (MBID), or null when a Deezer fallback supplied the row.
             */
            musicbrainzId: string | null;
            /** @description Deezer track identifier when Deezer matched this track; optional for rows cached before ADR-0029. */
            deezerId?: number | null;
            /** @description Track title returned by the provider. */
            title: string;
            /** @description Artist credit string returned by the provider, or null. */
            artistCredit: string | null;
            /** @description Track length in milliseconds returned by the provider, or null when unknown. */
            lengthMs: number | null;
            /** @description First release date as returned (for example `1992-02-12`), or null. */
            firstReleaseDate: string | null;
            /** @description ISRCs returned for the recording; empty when none. */
            isrcs: string[];
            /** @description MusicBrainz tags returned for the recording; empty when none or when Deezer supplied the row. */
            tags: string[];
            /** @description MusicBrainz genres returned for the recording (at most 20); empty when none. Optional for rows cached before ADR-0028. */
            genres?: string[];
            /**
             * Format: date-time
             * @description When the cached row was fetched.
             */
            fetchedAt: string;
        };
        /**
         * @description Editable tag fields only. `filePath`, `sha256`, `codec`, `container` and file facts are not writable; editing tags never renames or moves the file (ADR-0005).
         * @example {
         *       "title": "Xtal (Remastered)",
         *       "year": 1992,
         *       "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41"
         *     }
         */
        TrackPatch: {
            title?: string;
            /** @description Primary artist display name; linked or created by name. */
            artist?: string;
            /** @description Album artist display name; re-links the album when changed. */
            albumArtist?: string;
            /** @description Album title; re-links or creates the album. */
            album?: string;
            trackNo?: number;
            discNo?: number;
            /** @description Set a year, or null to clear it. */
            year?: number | null;
            /**
             * Format: uuid
             * @description Existing canonical genre id, or null to clear the genre.
             */
            genreId?: string | null;
        };
        /**
         * @description Tracks to remove, at most 200 per request. Duplicates are ignored rather than rejected: the same id twice is one deletion, and a retry with the same key replays the original answer.
         * @example {
         *       "trackIds": [
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12"
         *       ],
         *       "deleteFiles": true
         *     }
         */
        TracksDeleteRequest: {
            trackIds: string[];
            /**
             * @description Also delete the audio file and derived artwork from disk. Irreversible; the clients require a typed confirmation before sending `true`.
             * @default false
             */
            deleteFiles: boolean;
        };
        /**
         * @description `deleted` lists what this request removed, in request order; `missing` lists ids that were already absent, which a client treats as success (`ADR-0007`: the server is authoritative, so a stale cache that asked for a gone track is not an error).
         * @example {
         *       "deleted": [
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11"
         *       ],
         *       "missing": [
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99"
         *       ],
         *       "deleteFiles": true
         *     }
         */
        TracksDeleteResult: {
            deleted: string[];
            missing: string[];
            deleteFiles: boolean;
        };
        /**
         * @description An album row derived from its tracks. Tracks are not embedded; request `GET /tracks?albumId={albumId}` for them.
         * @example {
         *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
         *       "title": "Selected Ambient Works 85-92",
         *       "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *       "albumArtistName": "Aphex Twin",
         *       "year": 1992,
         *       "trackCount": 13,
         *       "durationMs": 4201000,
         *       "addedAt": "2026-10-01T09:15:00Z",
         *       "hasCover": true,
         *       "hasExternalCover": false
         *     }
         */
        Album: {
            /**
             * Format: uuid
             * @description Album UUIDv7.
             */
            id: string;
            /** @description Album title. */
            title: string;
            /**
             * Format: uuid
             * @description Album artist UUIDv7.
             */
            albumArtistId: string;
            /** @description Album artist display name. */
            albumArtistName: string;
            /** @description Release year, or null when unknown. */
            year: number | null;
            /** @description Number of indexed tracks. */
            trackCount: number;
            /** @description Summed track duration in milliseconds. */
            durationMs: number;
            /**
             * Format: date-time
             * @description When the most recent track was added.
             */
            addedAt: string;
            /** @description Whether artwork exists for this album. */
            hasCover: boolean;
            /** @description Whether a cached external cover exists and `/albums/{albumId}/cover` serves it (ADR-0029); lists carry this flag instead of the enrichment payload. */
            hasExternalCover: boolean;
            /** @description Cached external enrichment (MusicBrainz primary, Deezer fallback; ADR-0024, ADR-0029), present on detail reads once fetched (by the automatic background backfill or an explicit refresh) and `null` when not cached yet. List responses omit it. */
            enrichment?: components["schemas"]["AlbumEnrichment"] | null;
        };
        /**
         * @description Cached external facts for an album from MusicBrainz or the Deezer fallback (automatic background backfill or explicit refresh; ADR-0024, ADR-0027, ADR-0029). Display only: it never replaces the album row's stored title or year.
         * @example {
         *       "source": "musicbrainz",
         *       "musicbrainzId": "3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c",
         *       "title": "Selected Ambient Works 85-92",
         *       "artistCredit": "Aphex Twin",
         *       "firstReleaseDate": "1992-02-12",
         *       "primaryType": "Album",
         *       "secondaryTypes": [],
         *       "tags": [
         *         "ambient",
         *         "electronic"
         *       ],
         *       "genres": [
         *         "ambient",
         *         "electronic"
         *       ],
         *       "links": [
         *         {
         *           "type": "discogs",
         *           "url": "https://www.discogs.com/master/1234"
         *         }
         *       ],
         *       "fetchedAt": "2026-12-14T10:16:00Z"
         *     }
         */
        AlbumEnrichment: {
            /**
             * @description Primary external source of the cached facts.
             * @enum {string}
             */
            source: "musicbrainz" | "deezer";
            /**
             * Format: uuid
             * @description MusicBrainz release-group identifier (MBID), or null when a Deezer fallback supplied the row.
             */
            musicbrainzId: string | null;
            /** @description Deezer album identifier when Deezer matched this album; optional for rows cached before ADR-0029. */
            deezerId?: number | null;
            /** @description Release-group or album title returned by the provider. */
            title: string;
            /** @description Artist credit string returned by the provider, or null. */
            artistCredit: string | null;
            /** @description First release date as returned (for example `1992-02-12`), or null. */
            firstReleaseDate: string | null;
            /** @description Release-group or album primary type (for example `Album`), or null. */
            primaryType: string | null;
            /** @description MusicBrainz secondary types (for example `Compilation`); empty when none. */
            secondaryTypes: string[];
            /** @description MusicBrainz tags returned for the release group; empty when none or when Deezer supplied the row. */
            tags: string[];
            /** @description Genres returned by the provider (at most 20); empty when none. Optional for rows cached before ADR-0028. */
            genres?: string[];
            /** @description Safe external links from MusicBrainz url-rels plus a Deezer album link when matched; never fetched by the server. Optional for rows cached before ADR-0028. */
            links?: components["schemas"]["EnrichmentLink"][];
            /** @description Metadata of the cached external album cover, or null when no cover was fetched. Optional for rows cached before ADR-0029. */
            cover?: components["schemas"]["AlbumCover"] | null;
            /**
             * Format: date-time
             * @description When the cached row was fetched.
             */
            fetchedAt: string;
        };
        /**
         * @description An artist row, either an album artist or a track-level performer.
         * @example {
         *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *       "name": "Aphex Twin",
         *       "sortName": "Aphex Twin",
         *       "albumCount": 6,
         *       "trackCount": 104,
         *       "hasImage": true
         *     }
         */
        Artist: {
            /**
             * Format: uuid
             * @description Artist UUIDv7.
             */
            id: string;
            /** @description Display name. */
            name: string;
            /** @description Name used for sorting, without leading articles. */
            sortName: string;
            /** @description Albums where this artist is the album artist. */
            albumCount: number;
            /** @description Tracks crediting this artist in any role. */
            trackCount: number;
            /** @description Whether a cached artist photo can be fetched from `/artists/{artistId}/image`. */
            hasImage: boolean;
            /** @description Cached external enrichment (MusicBrainz primary, Deezer fallback; ADR-0024, ADR-0029), present on detail reads once fetched (by the automatic background backfill or an explicit refresh) and `null` when not cached yet. List responses omit it. */
            enrichment?: components["schemas"]["ArtistEnrichment"] | null;
        };
        /**
         * @description One safe external link from MusicBrainz `url-rels` or a matched Deezer artist/album (ADR-0028, ADR-0029). Only absolute `http:` or `https:` URLs without credentials are stored, capped at 10; the server never fetches them.
         * @example {
         *       "type": "wikipedia",
         *       "url": "https://en.wikipedia.org/wiki/Aphex_Twin"
         *     }
         */
        EnrichmentLink: {
            /** @description Normalised link type (for example `wikipedia`, `wikidata`, `discogs`, `spotify`, `deezer`, `youtube`, `instagram`, `bandcamp`, `homepage`). */
            type: string;
            /**
             * Format: uri
             * @description Absolute `http:` or `https:` URL without credentials.
             */
            url: string;
        };
        /**
         * @description Metadata of the cached artist photo served by `GET /artists/{artistId}/image` (ADR-0028, ADR-0029).
         * @example {
         *       "contentType": "image/jpeg",
         *       "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
         *       "source": "deezer"
         *     }
         */
        ArtistImage: {
            /**
             * @description Validated image media type.
             * @enum {string}
             */
            contentType: "image/jpeg" | "image/png" | "image/webp";
            /** @description SHA-256 of the cached image bytes; also the storage filename and ETag source. */
            sha256: string;
            /**
             * @description Provider that supplied the cached photo; optional for rows cached before ADR-0029.
             * @enum {string}
             */
            source?: "wikimedia" | "deezer";
        };
        /**
         * @description Metadata of the cached external album cover served by `GET /albums/{albumId}/cover` (ADR-0029).
         * @example {
         *       "contentType": "image/jpeg",
         *       "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
         *       "source": "deezer"
         *     }
         */
        AlbumCover: {
            /**
             * @description Validated image media type.
             * @enum {string}
             */
            contentType: "image/jpeg" | "image/png" | "image/webp";
            /** @description SHA-256 of the cached cover bytes; also the storage filename and ETag source. */
            sha256: string;
            /**
             * @description Provider that supplied the cached cover.
             * @enum {string}
             */
            source: "deezer";
        };
        /**
         * @description Popularity counters recorded beside the artist facts (ADR-0029).
         * @example {
         *       "fans": 593452,
         *       "albums": 43,
         *       "source": "deezer"
         *     }
         */
        ArtistPopularity: {
            /** @description Fan count reported by the provider, or null when absent. */
            fans: number | null;
            /** @description Album count reported by the provider, or null when absent. */
            albums: number | null;
            /**
             * @description Provider that supplied the counters.
             * @enum {string}
             */
            source: "deezer";
        };
        /**
         * @description Cached external facts for an artist from MusicBrainz or the Deezer fallback plus Wikipedia/Wikidata (automatic background backfill or explicit refresh; ADR-0024, ADR-0027, ADR-0028, ADR-0029). Display only: it never replaces the artist row's stored name or sort name. Fields added by ADR-0028 and ADR-0029 are optional so rows cached before them still decode.
         * @example {
         *       "source": "musicbrainz",
         *       "musicbrainzId": "f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f",
         *       "name": "Aphex Twin",
         *       "sortName": "Aphex Twin",
         *       "type": "Person",
         *       "area": "Cornwall",
         *       "beginDate": "1971-08-18",
         *       "endDate": null,
         *       "disambiguation": null,
         *       "tags": [
         *         "ambient",
         *         "electronic",
         *         "idm"
         *       ],
         *       "description": "Richard David James is an English electronic musician.",
         *       "wikipediaUrl": "https://en.wikipedia.org/wiki/Aphex_Twin",
         *       "aliases": [
         *         "AFX",
         *         "Richard D. James"
         *       ],
         *       "genres": [
         *         "ambient",
         *         "electronic",
         *         "idm"
         *       ],
         *       "members": [],
         *       "links": [
         *         {
         *           "type": "wikipedia",
         *           "url": "https://en.wikipedia.org/wiki/Aphex_Twin"
         *         },
         *         {
         *           "type": "discogs",
         *           "url": "https://www.discogs.com/artist/1234"
         *         }
         *       ],
         *       "image": {
         *         "contentType": "image/jpeg",
         *         "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
         *       },
         *       "fetchedAt": "2026-12-14T10:15:00Z"
         *     }
         */
        ArtistEnrichment: {
            /**
             * @description Primary external source of the cached facts.
             * @enum {string}
             */
            source: "musicbrainz" | "deezer";
            /**
             * Format: uuid
             * @description MusicBrainz artist identifier (MBID), or null when a Deezer fallback supplied the row.
             */
            musicbrainzId: string | null;
            /** @description Deezer artist identifier when Deezer matched this artist; optional for rows cached before ADR-0029. */
            deezerId?: number | null;
            /** @description Artist name returned by the provider. */
            name: string;
            /** @description Sort name returned by MusicBrainz, or null when absent. */
            sortName: string | null;
            /** @description MusicBrainz artist type (for example `Person` or `Group`), or null. */
            type: string | null;
            /** @description Area or origin returned by MusicBrainz, or null when absent. */
            area: string | null;
            /** @description Life or career start date as returned (for example `1971-08-18`), or null. */
            beginDate: string | null;
            /** @description Life or career end date as returned, or null. */
            endDate: string | null;
            /** @description MusicBrainz disambiguation comment, or null when absent. */
            disambiguation: string | null;
            /** @description MusicBrainz tags returned for the artist; empty when none or when Deezer supplied the row. */
            tags: string[];
            /** @description Plain-text biography from a Wikipedia REST summary or Wikidata description, sanitised and capped at 1200 characters, or null. */
            description?: string | null;
            /** @description Provider that supplied `description`, or null when there is no biography. Optional for rows cached before ADR-0029. */
            descriptionSource?: ("wikipedia" | "wikidata") | null;
            /**
             * Format: uri
             * @description Canonical English or Spanish Wikipedia article URL, or null when no article was resolved.
             */
            wikipediaUrl?: string | null;
            /** @description MusicBrainz artist aliases (at most 20); empty when none. */
            aliases?: string[];
            /** @description MusicBrainz genres (at most 20); empty when none. */
            genres?: string[];
            /** @description Names from MusicBrainz `member of band` artist relationships (at most 20); empty when none. */
            members?: string[];
            /** @description Safe external links from MusicBrainz `url-rels` plus a Deezer artist link when matched (at most 10); never fetched by the server. */
            links?: components["schemas"]["EnrichmentLink"][];
            /** @description Popularity counters from the fallback provider, or null when unavailable. Optional for rows cached before ADR-0029. */
            popularity?: components["schemas"]["ArtistPopularity"] | null;
            /** @description Metadata of the cached artist photo, or null when no photo was fetched. */
            image?: components["schemas"]["ArtistImage"] | null;
            /**
             * Format: date-time
             * @description When the cached row was fetched.
             */
            fetchedAt: string;
        };
        /**
         * @description A canonical genre. Aliases collapse into one row at import time, so clients never see raw spellings like `DnB` as separate genres.
         * @example {
         *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a42",
         *       "slug": "drum-and-bass",
         *       "name": "Drum & Bass",
         *       "trackCount": 389
         *     }
         */
        Genre: {
            /**
             * Format: uuid
             * @description Genre UUIDv7.
             */
            id: string;
            /** @description Immutable normalisation key, for example `drum-and-bass`. */
            slug: string;
            /** @description Editable display name. */
            name: string;
            /** @description Tracks currently classified with this genre. */
            trackCount: number;
        };
        /**
         * @description Display-name edit only; the slug is immutable.
         * @example {
         *       "name": "Drum and Bass"
         *     }
         */
        GenrePatch: {
            name: string;
        };
        /**
         * @description One comparison in a smart-collection rule tree. The field and operator vocabularies are closed; there are no user-supplied expressions and no SQL. `withinDays` measures from the server's current time, and `in` requires an array value.
         * @example {
         *       "field": "addedAt",
         *       "op": "withinDays",
         *       "value": 30
         *     }
         */
        SmartRule: {
            /**
             * @description Track attribute being compared.
             * @enum {string}
             */
            field: "year" | "addedAt" | "genre" | "artist" | "album" | "playCount" | "lastPlayedAt" | "bitrateMode" | "durationMs" | "codec" | "metadataConfidence";
            /**
             * @description Comparison operator.
             * @enum {string}
             */
            op: "eq" | "neq" | "in" | "gt" | "gte" | "lt" | "lte" | "withinDays" | "contains";
            /** @description Comparison operand. Strings for `genre`, `artist`, `album`, `codec`; integers for `year`, `playCount`, `durationMs` and `withinDays`; ISO-8601 for `addedAt` and `lastPlayedAt`; an array for `in`. `metadataConfidence` compares against `low`, `medium` or `high`. */
            value: string | number | boolean | (string | number)[];
        };
        /** @description Ordered rules evaluated together, without nesting in v1. */
        SmartRuleList: components["schemas"]["SmartRule"][];
        /**
         * @description Closed rule tree for smart playlists and collections. Exactly one of `all` or `any` must be present: sending both, or neither, is invalid. Rule groups do not nest in v1, which keeps every membership decision explainable in the UI. Values are validated against the field/op combination on write.
         * @example {
         *       "all": [
         *         {
         *           "field": "addedAt",
         *           "op": "withinDays",
         *           "value": 30
         *         },
         *         {
         *           "field": "bitrateMode",
         *           "op": "eq",
         *           "value": "lossless"
         *         }
         *       ]
         *     }
         */
        SmartRules: {
            /** @description Every rule must match (logical AND). */
            all: components["schemas"]["SmartRuleList"];
        } | {
            /** @description At least one rule must match (logical OR). */
            any: components["schemas"]["SmartRuleList"];
        };
        /**
         * @description A manual playlist or a smart playlist (`isSmart: true`), which share one table and one API surface. Smart playlists carry `rules` and compute membership on read; their items are read-only. `coverTrackIds` holds up to four track ids for a mosaic cover.
         * @example {
         *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *       "name": "Late night",
         *       "description": "Slow, quiet, after midnight.",
         *       "isSmart": false,
         *       "rules": null,
         *       "itemCount": 42,
         *       "durationMs": 11284000,
         *       "coverTrackIds": [
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11"
         *       ],
         *       "createdAt": "2026-11-02T21:10:00Z",
         *       "updatedAt": "2026-11-20T23:04:00Z"
         *     }
         */
        Playlist: {
            /**
             * Format: uuid
             * @description Playlist UUIDv7.
             */
            id: string;
            /** @description Playlist name; not unique. */
            name: string;
            /** @description Free-text description, or null. */
            description: string | null;
            /** @description True when membership is rule-based. */
            isSmart: boolean;
            /** @description Rule tree for smart playlists; null for manual playlists. */
            rules: components["schemas"]["SmartRules"] | null;
            /** @description Item count, computed for smart playlists. */
            itemCount: number;
            /** @description Summed track duration in milliseconds. */
            durationMs: number;
            /** @description Up to four track ids used to build a cover mosaic. */
            coverTrackIds: string[];
            /**
             * Format: date-time
             * @description Creation instant.
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description Last metadata or membership change.
             */
            updatedAt: string;
        };
        /**
         * @description Create a manual playlist or, with `isSmart: true` plus `rules`, a smart one. Sending `rules` with `isSmart: false` is rejected with `validation_failed`.
         * @example {
         *       "name": "Late night",
         *       "description": "Slow, quiet, after midnight.",
         *       "isSmart": false
         *     }
         */
        PlaylistCreate: {
            name: string;
            description?: string | null;
            /** @default false */
            isSmart: boolean;
            rules?: components["schemas"]["SmartRules"];
        };
        /**
         * @description Partial update of playlist metadata. `rules` may only be set on a smart playlist; the manual/smart mode cannot be switched in v1.
         * @example {
         *       "name": "Late night (v2)"
         *     }
         */
        PlaylistPatch: {
            name?: string;
            description?: string | null;
            rules?: components["schemas"]["SmartRules"];
        };
        /**
         * @description One position in a playlist. `position` is zero-based and contiguous after every mutation. The embedded `track` is hydrated on item listings and null in mutation acknowledgements or when the track is no longer indexed.
         * @example {
         *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a61",
         *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *       "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *       "position": 0,
         *       "addedAt": "2026-11-02T21:13:00Z",
         *       "track": null
         *     }
         */
        PlaylistItem: {
            /**
             * Format: uuid
             * @description Playlist item UUIDv7; use this for reorder and delete.
             */
            id: string;
            /**
             * Format: uuid
             * @description Owning playlist UUIDv7.
             */
            playlistId: string;
            /**
             * Format: uuid
             * @description Referenced track UUIDv7.
             */
            trackId: string;
            /** @description Zero-based position in the playlist. */
            position: number;
            /**
             * Format: date-time
             * @description When the item was appended.
             */
            addedAt: string;
            /** @description Hydrated track metadata, or null when not expanded. */
            track: components["schemas"]["Track"] | null;
        };
        /**
         * @description Tracks to append, in order. `position` inserts the batch at that index and shifts the rest; omit it to append. Duplicate tracks are allowed by design.
         * @example {
         *       "trackIds": [
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12",
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a13"
         *       ],
         *       "position": 0
         *     }
         */
        PlaylistItemsAdd: {
            trackIds: string[];
            position?: number;
        };
        /**
         * @description The complete new order, as playlist item ids (not track ids). It must be a permutation of the current item ids; use POST to add or DELETE to remove. The server applies the whole order in one transaction.
         * @example {
         *       "itemIds": [
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a62",
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a61"
         *       ]
         *     }
         */
        PlaylistItemsReplace: {
            itemIds: string[];
        };
        /**
         * @description Acknowledgement of an item mutation, with the affected items in their new order.
         * @example {
         *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *       "itemCount": 42,
         *       "items": [
         *         {
         *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a62",
         *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12",
         *           "position": 0,
         *           "addedAt": "2026-11-02T21:13:05Z",
         *           "track": null
         *         }
         *       ]
         *     }
         */
        PlaylistItemMutation: {
            /**
             * Format: uuid
             * @description Playlist UUIDv7.
             */
            playlistId: string;
            /** @description Total items after the mutation. */
            itemCount: number;
            /** @description Items created or reordered; `track` is null in this acknowledgement. */
            items: components["schemas"]["PlaylistItem"][];
        };
        /**
         * @description Create a playlist within a batch replay. `clientId` is a client-generated UUIDv7 aliasing the new playlist for later operations in the same batch; the server answers with the real playlist id in the matching result.
         * @example {
         *       "type": "create_playlist",
         *       "clientId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1b01",
         *       "playlist": {
         *         "name": "Late night"
         *       }
         *     }
         */
        PlaylistMutationCreatePlaylist: {
            /** @enum {string} */
            type: "create_playlist";
            /**
             * Format: uuid
             * @description Client-generated alias for the playlist being created.
             */
            clientId?: string;
            playlist: components["schemas"]["PlaylistCreate"];
        };
        /**
         * @description Rename a playlist or change its smart rules; same body as `PATCH /playlists/{playlistId}`.
         * @example {
         *       "type": "patch_playlist",
         *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *       "playlist": {
         *         "name": "Late night (v2)"
         *       }
         *     }
         */
        PlaylistMutationPatchPlaylist: {
            /** @enum {string} */
            type: "patch_playlist";
            /**
             * Format: uuid
             * @description Server playlist id, or the `clientId` of an earlier create in this batch.
             */
            playlistId: string;
            playlist: components["schemas"]["PlaylistPatch"];
        };
        /**
         * @description Append or insert tracks; same body as `POST /playlists/{playlistId}/items`.
         * @example {
         *       "type": "add_items",
         *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *       "trackIds": [
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11"
         *       ]
         *     }
         */
        PlaylistMutationAddItems: {
            /** @enum {string} */
            type: "add_items";
            /**
             * Format: uuid
             * @description Server playlist id, or the `clientId` of an earlier create in this batch.
             */
            playlistId: string;
            trackIds: string[];
            position?: number;
        };
        /**
         * @description Replace the item order with a full permutation of the current server item ids; same body as `PATCH /playlists/{playlistId}/items`. Item ids created earlier in the same batch are not known to the client until the replay answers.
         * @example {
         *       "type": "replace_items",
         *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *       "itemIds": [
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a62",
         *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a61"
         *       ]
         *     }
         */
        PlaylistMutationReplaceItems: {
            /** @enum {string} */
            type: "replace_items";
            /**
             * Format: uuid
             * @description Server playlist id, or the `clientId` of an earlier create in this batch.
             */
            playlistId: string;
            itemIds: string[];
        };
        /**
         * @description Remove one item by its server item id. Removing an absent item is a no-op, as on the item endpoint.
         * @example {
         *       "type": "remove_item",
         *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *       "itemId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a61"
         *     }
         */
        PlaylistMutationRemoveItem: {
            /** @enum {string} */
            type: "remove_item";
            /**
             * Format: uuid
             * @description Server playlist id, or the `clientId` of an earlier create in this batch.
             */
            playlistId: string;
            /**
             * Format: uuid
             * @description Playlist item UUIDv7.
             */
            itemId: string;
        };
        /**
         * @description Delete the playlist and its items; tracks are never deleted.
         * @example {
         *       "type": "delete_playlist",
         *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51"
         *     }
         */
        PlaylistMutationDeletePlaylist: {
            /** @enum {string} */
            type: "delete_playlist";
            /**
             * Format: uuid
             * @description Server playlist id, or the `clientId` of an earlier create in this batch.
             */
            playlistId: string;
        };
        /** @description One queued playlist edit. Operations apply in array order inside one transaction; see `POST /playlists/mutations`. */
        PlaylistMutation: components["schemas"]["PlaylistMutationCreatePlaylist"] | components["schemas"]["PlaylistMutationPatchPlaylist"] | components["schemas"]["PlaylistMutationAddItems"] | components["schemas"]["PlaylistMutationReplaceItems"] | components["schemas"]["PlaylistMutationRemoveItem"] | components["schemas"]["PlaylistMutationDeletePlaylist"];
        /**
         * @description A queued batch of playlist edits to replay once. The batch is atomic and is keyed by the request `Idempotency-Key` for 24 hours.
         * @example {
         *       "operations": [
         *         {
         *           "type": "patch_playlist",
         *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *           "playlist": {
         *             "name": "Late night (v2)"
         *           }
         *         }
         *       ]
         *     }
         */
        PlaylistMutationReplay: {
            operations: components["schemas"]["PlaylistMutation"][];
        };
        /**
         * @description Outcome of one applied operation, in request order. `playlistId` is always the resolved server id (the `clientId` alias of an earlier create is replaced); `clientId` echoes the alias a create carried, and is null for every other operation. `itemCount` is the playlist's item count after the operation (0 after a delete). `items` carries the affected items for add and reorder operations and is empty otherwise.
         * @example {
         *       "index": 0,
         *       "type": "create_playlist",
         *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *       "clientId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1b01",
         *       "itemCount": 0,
         *       "items": []
         *     }
         */
        PlaylistMutationResult: {
            /** @description Zero-based position of the operation in the batch. */
            index: number;
            /** @enum {string} */
            type: "create_playlist" | "patch_playlist" | "add_items" | "replace_items" | "remove_item" | "delete_playlist";
            /**
             * Format: uuid
             * @description Resolved server playlist UUIDv7.
             */
            playlistId: string;
            /**
             * Format: uuid
             * @description Client alias supplied by a create operation, or null.
             */
            clientId: string | null;
            /** @description Items in the playlist after this operation. */
            itemCount: number;
            items: components["schemas"]["PlaylistItem"][];
        };
        /**
         * @description One result per operation, in request order. A replayed delivery returns this body unchanged with `Idempotent-Replay: true` and applies nothing again.
         * @example {
         *       "appliedCount": 1,
         *       "results": [
         *         {
         *           "index": 0,
         *           "type": "create_playlist",
         *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
         *           "clientId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1b01",
         *           "itemCount": 0,
         *           "items": []
         *         }
         *       ]
         *     }
         */
        PlaylistMutationReplayResult: {
            /** @description Number of operations applied. */
            appliedCount: number;
            results: components["schemas"]["PlaylistMutationResult"][];
        };
        /**
         * @description A rule-based view over the track index. Server-seeded collections are identified by a stable `slug` (`recently-added`, `needs-review`, `never-played`, `lossless`) and are editable only through their rules in a later milestone; user collections have slugs null. Membership is computed on read, with no job.
         * @example {
         *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71",
         *       "slug": "recently-added",
         *       "name": "Recently added",
         *       "description": "Everything added in the last 30 days.",
         *       "isSmart": true,
         *       "isBuiltIn": true,
         *       "rules": {
         *         "all": [
         *           {
         *             "field": "addedAt",
         *             "op": "withinDays",
         *             "value": 30
         *           }
         *         ]
         *       },
         *       "trackCount": 41,
         *       "coverTrackIds": [],
         *       "createdAt": "2026-01-04T08:00:00Z",
         *       "updatedAt": "2026-01-04T08:00:00Z"
         *     }
         */
        Collection: {
            /**
             * Format: uuid
             * @description Collection UUIDv7.
             */
            id: string;
            /** @description Stable built-in identifier, or null for user collections. */
            slug: string | null;
            /** @description Display name. */
            name: string;
            /** @description Explanation shown in the UI. */
            description: string | null;
            /** @description Always true in v1; rule-based membership. */
            isSmart: boolean;
            /** @description True for server-seeded collections. */
            isBuiltIn: boolean;
            rules: components["schemas"]["SmartRules"];
            /** @description Tracks currently matching the rules. */
            trackCount: number;
            /** @description Up to four track ids used to build a cover mosaic. */
            coverTrackIds: string[];
            /**
             * Format: date-time
             * @description Creation instant.
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description Last rule change.
             */
            updatedAt: string;
        };
        /**
         * @description Opens an upload session. `sha256` is optional but strongly recommended: it enables server-side dedupe before any byte is transferred and lets the server verify the completed file. `filename` is the display name used for the stored file; the server sanitises it and never trusts a path.
         * @example {
         *       "filename": "01 Xtal.flac",
         *       "sizeBytes": 30015488,
         *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
         *       "contentType": "audio/flac",
         *       "albumHint": {
         *         "album": "Selected Ambient Works 85-92",
         *         "albumArtist": "Aphex Twin",
         *         "year": 1992
         *       }
         *     }
         */
        UploadInit: {
            /** @description Base filename with extension; path separators are rejected. */
            filename: string;
            /** @description Exact file size in bytes; must not exceed `limits.maxUploadBytes`. */
            sizeBytes: number;
            /** @description Lowercase hex SHA-256 of the whole file, when the client already has it. */
            sha256?: string;
            /** @description Optional declared MIME type; used only as a hint, the container is verified. */
            contentType?: string;
            /** @description Partial album facts used when embedded tags lack them. */
            albumHint?: {
                album?: string;
                albumArtist?: string;
                year?: number;
            };
        };
        /**
         * @description State of a resumable upload. `receivedChunks` is the authoritative resume list; a client sends only the indexes missing from it. Sessions expire after 48 hours of inactivity, after which chunk writes return 404.
         * @example {
         *       "uploadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81",
         *       "status": "open",
         *       "chunkSizeBytes": 8388608,
         *       "chunkCount": 4,
         *       "receivedBytes": 25165824,
         *       "receivedChunks": [
         *         0,
         *         1,
         *         2
         *       ],
         *       "alreadyExists": false,
         *       "existingTrackId": null,
         *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
         *       "createdAt": "2026-12-05T10:21:00Z",
         *       "expiresAt": "2026-12-07T10:21:00Z"
         *     }
         */
        UploadSession: {
            /**
             * Format: uuid
             * @description Upload session UUIDv7.
             */
            uploadId: string;
            /**
             * @description Session state; only `open` accepts chunks.
             * @enum {string}
             */
            status: "open" | "completed" | "cancelled" | "expired";
            /**
             * @description Chunk size in bytes (8 MiB). The last chunk may be shorter.
             * @constant
             */
            chunkSizeBytes: 8388608;
            /** @description Number of chunks expected for `sizeBytes`. */
            chunkCount: number;
            /** @description Bytes stored so far. */
            receivedBytes: number;
            /** @description Zero-based indexes already stored, ascending. */
            receivedChunks: number[];
            /** @description True when `sha256` matches an indexed track. */
            alreadyExists: boolean;
            /**
             * Format: uuid
             * @description Track id that already owns this content, when known.
             */
            existingTrackId: string | null;
            /** @description Declared digest, echoed back, or null when not supplied. */
            sha256: string | null;
            /**
             * Format: date-time
             * @description Session creation instant.
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description Inactivity deadline; staged chunks are reaped after it.
             */
            expiresAt: string;
        };
        /**
         * @description Optional completion payload. Supplying `sha256` at completion lets the server verify the assembled file before enqueueing; when it differs from the digest declared at init the request fails with `validation_failed`.
         * @example {
         *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7"
         *     }
         */
        CompleteUploadRequest: {
            sha256?: string;
        };
        /**
         * @description Non-fatal metadata problem reported by an import job.
         * @example {
         *       "code": "year_missing",
         *       "message": "No release year was found in the tags; the album year is unknown."
         *     }
         */
        ImportWarning: {
            /** @description Stable warning code, for example `year_missing`. */
            code: string;
            /** @description Human-readable explanation. */
            message: string;
        };
        /**
         * @description Fatal import failure summary. Detailed logs stay on the server. `file_damaged` is unrecoverable corrupt or damaged audio; it is non-retryable.
         * @example {
         *       "code": "unsupported_codec",
         *       "message": "The file is encoded with WMA, which v1 cannot import."
         *     }
         */
        ImportError: {
            /**
             * @description Stable failure code.
             * @enum {string}
             */
            code: "unsupported_codec" | "file_damaged" | "import_failed" | "duplicate_track" | "internal_error";
            /** @description Human-readable explanation. */
            message: string;
        };
        /**
         * @description Asynchronous import of one uploaded file. `progress` is a percentage (0-100), not a ratio. `partial` means the track was indexed but some metadata is missing, with `warnings` explaining what; `failed` always carries `error`, and `file_damaged` is a non-retryable failed import whose audio could not be repaired.
         * @example {
         *       "importId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a91",
         *       "uploadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81",
         *       "status": "succeeded",
         *       "progress": 100,
         *       "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *       "warnings": [],
         *       "error": null,
         *       "createdAt": "2026-12-05T10:24:00Z",
         *       "startedAt": "2026-12-05T10:24:02Z",
         *       "finishedAt": "2026-12-05T10:24:07Z"
         *     }
         */
        ImportJob: {
            /**
             * Format: uuid
             * @description Import job UUIDv7.
             */
            importId: string;
            /**
             * Format: uuid
             * @description Originating upload session, or null for `POST /imports`.
             */
            uploadId: string | null;
            /**
             * @description Terminal states are `succeeded`, `failed` and `partial`.
             * @enum {string}
             */
            status: "queued" | "running" | "succeeded" | "failed" | "partial";
            /** @description Completion percentage. */
            progress: number;
            /**
             * Format: uuid
             * @description Indexed track id once known, otherwise null.
             */
            trackId: string | null;
            /** @description Non-fatal problems; empty when none. */
            warnings: components["schemas"]["ImportWarning"][];
            /** @description Fatal error, or null. */
            error: components["schemas"]["ImportError"] | null;
            /**
             * Format: date-time
             * @description Job creation instant.
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description When the worker picked the job up, or null.
             */
            startedAt: string | null;
            /**
             * Format: date-time
             * @description When the job reached a terminal state, or null.
             */
            finishedAt: string | null;
        };
        /**
         * @description Batch answer for `GET /imports?ids=`. `items` holds the jobs that exist, in the order their ids were requested; a client maps them by `importId`, and an id that stays absent names no job this server knows.
         * @example {
         *       "items": [
         *         {
         *           "importId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a91",
         *           "uploadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81",
         *           "status": "queued",
         *           "progress": 0,
         *           "trackId": null,
         *           "warnings": [],
         *           "error": null,
         *           "createdAt": "2026-12-05T10:24:00Z",
         *           "startedAt": null,
         *           "finishedAt": null
         *         }
         *       ]
         *     }
         */
        ImportJobList: {
            /** @description Import states, one per existing requested id. */
            items: components["schemas"]["ImportJob"][];
        };
        /**
         * @description Enforced upload limits. A value that exceeds a limit is rejected with 413 or 415.
         * @example {
         *       "maxUploadBytes": 2147483648,
         *       "allowedCodecs": [
         *         "flac",
         *         "mp3",
         *         "m4a",
         *         "aac",
         *         "ogg",
         *         "opus",
         *         "wav",
         *         "aiff"
         *       ],
         *       "maxTrackDurationSec": 14400
         *     }
         */
        ServerLimits: {
            /** @description Largest accepted upload in bytes. */
            maxUploadBytes: number;
            /** @description Acceptable container/codec extensions, lowercase. A server with `features.transcodeCache: true` also lists `wma`, `ape` and `dsf`, which it accepts at import and streams through the transcode cache. */
            allowedCodecs: string[];
            /** @description Longest accepted audio duration in seconds. */
            maxTrackDurationSec: number;
        };
        /**
         * @description Boolean feature flags for coarse UI decisions. Capabilities remain the primary gate; these flags exist so a client can hide a whole screen without parsing capability strings. Unknown keys are ignored.
         * @example {
         *       "uploadResume": true,
         *       "dedupeBySha256": true,
         *       "rangeStreaming": true,
         *       "transcodeCache": false,
         *       "smartCollections": true,
         *       "playbackEvents": true,
         *       "search": true,
         *       "statsDetail": true,
         *       "multiDeviceResume": true,
         *       "externalEnrichment": true,
         *       "recommendations": true,
         *       "totp": false,
         *       "soulseek": false,
         *       "lyrics": true
         *     }
         */
        ServerFeatures: {
            /** @description Chunked resumable uploads are available. */
            uploadResume: boolean;
            /** @description Duplicate detection by content digest. */
            dedupeBySha256: boolean;
            /** @description HTTP Range and 206 responses are supported. */
            rangeStreaming: boolean;
            /** @description Transcode cache exists and is enabled (M4); ALAC/APE/WMA/DSD are accepted at import and streamed as a derivative. When false, those codecs are rejected at import with `unsupported_codec`. */
            transcodeCache: boolean;
            /** @description Rule-based playlists and collections are available. */
            smartCollections: boolean;
            /** @description Playback telemetry ingestion. */
            playbackEvents: boolean;
            /** @description Full-text search endpoint is implemented (M3). */
            search: boolean;
            /** @description Detailed listening statistics endpoints are implemented. */
            statsDetail: boolean;
            /** @description Cross-device playback resume endpoint is implemented. */
            multiDeviceResume: boolean;
            /** @description External metadata enrichment (MusicBrainz with Deezer/Wikipedia fallback; ADR-0026, ADR-0029); true only when `ENABLE_ENRICHMENT` is enabled (the default) and `enrichment.musicbrainz` is advertised; false when `ENABLE_ENRICHMENT=false`. */
            externalEnrichment: boolean;
            /** @description Recommendation surface (M4). */
            recommendations: boolean;
            /** @description TOTP second factor (post-v1). */
            totp: boolean;
            /** @description Opt-in Soulseek acquisition through an operator-run slskd companion (ADR-0031); true only when `SOULSEEK_ENABLED=true` and the `soulseek` capability is advertised. */
            soulseek: boolean;
            /** @description Lyrics lookup and cache (ADR-0032): on-demand fetch from public keyless providers (LRCLIB with lyrics.ovh fallback); true only when `ENABLE_LYRICS` is enabled (the default) and the `lyrics` capability is advertised; false when `ENABLE_LYRICS=false`. */
            lyrics: boolean;
        } & {
            [key: string]: unknown;
        };
        /**
         * @description Discovery payload returned by `GET /server/info`. Feature-gate on `capabilities`, not on `version`: capabilities are additive and a client newer than the server must degrade gracefully. `capabilities` is an open list so new strings can appear at any time.
         * @example {
         *       "name": "BerryDisco",
         *       "version": "1.0.0",
         *       "apiVersion": "v1",
         *       "capabilities": [
         *         "auth.refresh-rotation",
         *         "upload.chunked",
         *         "upload.resume",
         *         "upload.dedupe",
         *         "stream.range",
         *         "stream.etag",
         *         "media.cover",
         *         "library.patch",
         *         "library.patch.tag-writeback",
         *         "library.delete",
         *         "playlists.reorder",
         *         "playlists.mutations.replay",
         *         "collections.smart",
         *         "tracks.filter.metadataConfidence",
         *         "playback.events",
         *         "search",
         *         "stats.detail",
         *         "playback.resume",
         *         "library.organise",
         *         "enrichment.musicbrainz",
         *         "recommendations",
         *         "lyrics"
         *       ],
         *       "limits": {
         *         "maxUploadBytes": 2147483648,
         *         "allowedCodecs": [
         *           "flac",
         *           "mp3",
         *           "m4a",
         *           "aac",
         *           "ogg",
         *           "opus",
         *           "wav",
         *           "aiff"
         *         ],
         *         "maxTrackDurationSec": 14400
         *       },
         *       "features": {
         *         "uploadResume": true,
         *         "dedupeBySha256": true,
         *         "rangeStreaming": true,
         *         "transcodeCache": false,
         *         "smartCollections": true,
         *         "playbackEvents": true,
         *         "search": true,
         *         "statsDetail": true,
         *         "multiDeviceResume": true,
         *         "externalEnrichment": true,
         *         "recommendations": true,
         *         "totp": false,
         *         "soulseek": false,
         *         "lyrics": true
         *       }
         *     }
         */
        ServerInfo: {
            /** @description Instance display name, configurable per install. */
            name: string;
            /** @description Server semantic version. */
            version: string;
            /**
             * @description Contract version served under `/api/v1`.
             * @enum {string}
             */
            apiVersion: "v1";
            /** @description Stable capability strings. Clients feature-gate on these and must ignore strings they do not know. MVP v1 servers advertise a subset of `auth.refresh-rotation`, `upload.chunked`, `upload.resume`, `upload.dedupe`, `stream.range`, `stream.etag`, `media.cover`, `library.patch`, `library.patch.tag-writeback`, `library.delete`, `playlists.reorder`, `collections.smart`, `tracks.filter.metadataConfidence`, `playback.events`, `search`, `stats.detail`, `playback.resume` and `library.organise`. `transcode.cache` and `recommendations` are M4; the first is opt-in. `enrichment.musicbrainz` is advertised while `ENABLE_ENRICHMENT` is enabled (the default; ADR-0026, automatic backfill per ADR-0027) and omitted with `ENABLE_ENRICHMENT=false`; `features.externalEnrichment` mirrors it. `lyrics` is advertised while `ENABLE_LYRICS` is enabled (the default; ADR-0032) and omitted with `ENABLE_LYRICS=false`; `features.lyrics` mirrors it. A server implementing batch replay also advertises `playlists.mutations.replay`. */
            capabilities: string[];
            limits: components["schemas"]["ServerLimits"];
            features: components["schemas"]["ServerFeatures"];
        };
        /**
         * @description Aggregate counters computed at read time. Deliberately shallow: per-track, per-album, per-artist and year-in-review breakdowns are the sibling `stats.detail` endpoints. The `features*` counters (M4) report the low-priority audio-analysis backfill: how many tracks have completed features, how many still await analysis, and how many exhausted their attempts.
         * @example {
         *       "trackCount": 4312,
         *       "albumCount": 388,
         *       "artistCount": 214,
         *       "genreCount": 37,
         *       "playlistCount": 9,
         *       "collectionCount": 6,
         *       "playEventCount": 18234,
         *       "addedLast7Days": 41,
         *       "totalDurationMs": 1140480000,
         *       "totalFileSizeBytes": 318767104000,
         *       "featuresAnalyzedCount": 3900,
         *       "featuresPendingCount": 412,
         *       "featuresFailedCount": 0,
         *       "lastPlaybackAt": "2026-12-04T22:41:09Z",
         *       "generatedAt": "2026-12-05T10:15:00Z"
         *     }
         */
        ServerStats: {
            trackCount: number;
            albumCount: number;
            artistCount: number;
            genreCount: number;
            playlistCount: number;
            collectionCount: number;
            /** @description Raw append-only play events retained. */
            playEventCount: number;
            addedLast7Days: number;
            totalDurationMs: number;
            totalFileSizeBytes: number;
            /** @description Tracks with completed audio features (`track_features.status = done`). */
            featuresAnalyzedCount: number;
            /** @description Tracks still awaiting analysis, including retryable failures (failed rows with attempts left). Equals `trackCount - featuresAnalyzedCount - featuresFailedCount` while a backfill runs. */
            featuresPendingCount: number;
            /** @description Tracks whose analysis terminally failed (attempts exhausted, `track_features.status = failed` with no attempts left) without producing features. */
            featuresFailedCount: number;
            /**
             * Format: date-time
             * @description Most recent play event, or null on a fresh library.
             */
            lastPlaybackAt: string | null;
            /**
             * Format: date-time
             * @description When the counters were computed.
             */
            generatedAt: string;
        };
        /**
         * @description Per-track play aggregate derived from `play_events` over the requested window.
         * @example {
         *       "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *       "title": "Track One",
         *       "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
         *       "albumTitle": "Album One",
         *       "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *       "albumArtistName": "The Artist",
         *       "playCount": 12,
         *       "lastPlayedAt": "2026-12-04T22:41:09Z",
         *       "totalMsPlayed": 3528000,
         *       "completedCount": 10,
         *       "hasCover": true,
         *       "hasExternalCover": false
         *     }
         */
        TrackStat: {
            /** Format: uuid */
            trackId: string;
            title: string;
            /** Format: uuid */
            albumId: string;
            albumTitle: string;
            /** Format: uuid */
            albumArtistId: string;
            albumArtistName: string;
            /** @description Events for this track in the window. */
            playCount: number;
            /**
             * Format: date-time
             * @description Latest event start in the window.
             */
            lastPlayedAt: string;
            /** @description Sum of `msPlayed` in the window. */
            totalMsPlayed: number;
            /** @description Events completed in the window. */
            completedCount: number;
            /** @description Whether cover art can be fetched from `/tracks/{trackId}/cover`. */
            hasCover: boolean;
            /** @description Whether the track's album has a cached external cover that `/albums/{albumId}/cover` serves (ADR-0029). */
            hasExternalCover: boolean;
        };
        /**
         * @description Ranked per-track aggregates plus the window they were computed over.
         * @example {
         *       "items": [
         *         {
         *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *           "title": "Track One",
         *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
         *           "albumTitle": "Album One",
         *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *           "albumArtistName": "The Artist",
         *           "playCount": 12,
         *           "lastPlayedAt": "2026-12-04T22:41:09Z",
         *           "totalMsPlayed": 3528000,
         *           "completedCount": 10,
         *           "hasCover": true
         *         }
         *       ],
         *       "from": null,
         *       "to": null,
         *       "generatedAt": "2026-12-05T10:15:00Z"
         *     }
         */
        TrackStatsList: {
            items: components["schemas"]["TrackStat"][];
            /**
             * Format: date-time
             * @description Echo of the window start, or null for no lower bound.
             */
            from: string | null;
            /**
             * Format: date-time
             * @description Echo of the window end (exclusive), or null for no upper bound.
             */
            to: string | null;
            /**
             * Format: date-time
             * @description When the aggregates were computed.
             */
            generatedAt: string;
        };
        /**
         * @description Per-album play aggregate derived from `play_events` over the requested window.
         * @example {
         *       "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
         *       "title": "Album One",
         *       "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *       "albumArtistName": "The Artist",
         *       "playCount": 34,
         *       "lastPlayedAt": "2026-12-04T22:41:09Z",
         *       "totalMsPlayed": 10080000,
         *       "completedCount": 30,
         *       "playedTrackCount": 9,
         *       "hasCover": true,
         *       "hasExternalCover": false
         *     }
         */
        AlbumStat: {
            /** Format: uuid */
            albumId: string;
            title: string;
            /** Format: uuid */
            albumArtistId: string;
            albumArtistName: string;
            playCount: number;
            /** Format: date-time */
            lastPlayedAt: string;
            totalMsPlayed: number;
            completedCount: number;
            /** @description Distinct tracks of the album played in the window. */
            playedTrackCount: number;
            /** @description Whether the album has embedded cover art, the same flag `Album.hasCover` exposes. */
            hasCover: boolean;
            /** @description Whether a cached external cover exists, the same flag `Album.hasExternalCover` exposes. */
            hasExternalCover: boolean;
        };
        /**
         * @description Ranked per-album aggregates plus the window they were computed over.
         * @example {
         *       "items": [
         *         {
         *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
         *           "title": "Album One",
         *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *           "albumArtistName": "The Artist",
         *           "playCount": 34,
         *           "lastPlayedAt": "2026-12-04T22:41:09Z",
         *           "totalMsPlayed": 10080000,
         *           "completedCount": 30,
         *           "playedTrackCount": 9,
         *           "hasCover": true
         *         }
         *       ],
         *       "from": null,
         *       "to": null,
         *       "generatedAt": "2026-12-05T10:15:00Z"
         *     }
         */
        AlbumStatsList: {
            items: components["schemas"]["AlbumStat"][];
            /** Format: date-time */
            from: string | null;
            /** Format: date-time */
            to: string | null;
            /**
             * Format: date-time
             * @description When the aggregates were computed.
             */
            generatedAt: string;
        };
        /**
         * @description Per-artist play aggregate. The artist identity is the credited performer (`track_artists`), falling back to the album artist when a track has no credit.
         * @example {
         *       "artistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *       "name": "The Artist",
         *       "playCount": 34,
         *       "lastPlayedAt": "2026-12-04T22:41:09Z",
         *       "totalMsPlayed": 10080000,
         *       "completedCount": 30,
         *       "playedTrackCount": 9,
         *       "hasImage": false
         *     }
         */
        ArtistStat: {
            /** Format: uuid */
            artistId: string;
            name: string;
            playCount: number;
            /** Format: date-time */
            lastPlayedAt: string;
            totalMsPlayed: number;
            completedCount: number;
            playedTrackCount: number;
            /** @description Whether a cached artist photo can be fetched from `/artists/{artistId}/image`. */
            hasImage: boolean;
        };
        /**
         * @description Ranked per-artist aggregates plus the window they were computed over.
         * @example {
         *       "items": [
         *         {
         *           "artistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *           "name": "The Artist",
         *           "playCount": 34,
         *           "lastPlayedAt": "2026-12-04T22:41:09Z",
         *           "totalMsPlayed": 10080000,
         *           "completedCount": 30,
         *           "playedTrackCount": 9,
         *           "hasImage": false
         *         }
         *       ],
         *       "from": null,
         *       "to": null,
         *       "generatedAt": "2026-12-05T10:15:00Z"
         *     }
         */
        ArtistStatsList: {
            items: components["schemas"]["ArtistStat"][];
            /** Format: date-time */
            from: string | null;
            /** Format: date-time */
            to: string | null;
            /**
             * Format: date-time
             * @description When the aggregates were computed.
             */
            generatedAt: string;
        };
        /**
         * @description One UTC calendar month bucket of a year-in-review aggregate.
         * @example {
         *       "month": 1,
         *       "playCount": 1500,
         *       "totalMsPlayed": 450000000
         *     }
         */
        YearMonthStat: {
            month: number;
            playCount: number;
            totalMsPlayed: number;
        };
        /**
         * @description One UTC calendar year's listening aggregate, derived from `play_events`.
         * @example {
         *       "year": 2026,
         *       "from": "2026-01-01T00:00:00Z",
         *       "to": "2027-01-01T00:00:00Z",
         *       "playCount": 18234,
         *       "totalMsPlayed": 5400000000,
         *       "completedCount": 16000,
         *       "uniqueTrackCount": 2400,
         *       "uniqueAlbumCount": 310,
         *       "uniqueArtistCount": 180,
         *       "firstPlayedAt": "2026-01-02T09:00:00Z",
         *       "lastPlayedAt": "2026-12-04T22:41:09Z",
         *       "byMonth": [
         *         {
         *           "month": 1,
         *           "playCount": 1500,
         *           "totalMsPlayed": 450000000
         *         },
         *         {
         *           "month": 2,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 3,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 4,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 5,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 6,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 7,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 8,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 9,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 10,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 11,
         *           "playCount": 0,
         *           "totalMsPlayed": 0
         *         },
         *         {
         *           "month": 12,
         *           "playCount": 1400,
         *           "totalMsPlayed": 420000000
         *         }
         *       ],
         *       "topTracks": [
         *         {
         *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *           "title": "Track One",
         *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
         *           "albumTitle": "Album One",
         *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
         *           "albumArtistName": "The Artist",
         *           "playCount": 120,
         *           "lastPlayedAt": "2026-12-04T22:41:09Z",
         *           "totalMsPlayed": 35280000,
         *           "completedCount": 100,
         *           "hasCover": true
         *         }
         *       ],
         *       "generatedAt": "2026-12-05T10:15:00Z"
         *     }
         */
        YearInReviewStats: {
            year: number;
            /**
             * Format: date-time
             * @description Window start, inclusive: 1 January, 00:00 UTC.
             */
            from: string;
            /**
             * Format: date-time
             * @description Window end, exclusive: next 1 January, 00:00 UTC.
             */
            to: string;
            playCount: number;
            totalMsPlayed: number;
            completedCount: number;
            uniqueTrackCount: number;
            uniqueAlbumCount: number;
            /** @description Distinct credited artists, with the album-artist fallback. */
            uniqueArtistCount: number;
            /**
             * Format: date-time
             * @description Earliest event in the year, or null when nothing was played.
             */
            firstPlayedAt: string | null;
            /**
             * Format: date-time
             * @description Latest event in the year, or null when nothing was played.
             */
            lastPlayedAt: string | null;
            /** @description Twelve buckets, months 1-12 in order; empty months are zero. */
            byMonth: components["schemas"]["YearMonthStat"][];
            /** @description Most played tracks of the year (at most ten). */
            topTracks: components["schemas"]["TrackStat"][];
            /**
             * Format: date-time
             * @description When the aggregate was computed.
             */
            generatedAt: string;
        };
        /**
         * @description The latest play event for one `(deviceId, trackId)` pair. `positionMs` is the client-reported playback offset when the event carried one, otherwise `msPlayed`.
         * @example {
         *       "deviceId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05",
         *       "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *       "positionMs": 183000,
         *       "msPlayed": 183000,
         *       "completed": false,
         *       "startedAt": "2026-12-05T09:58:12Z",
         *       "receivedAt": "2026-12-05T09:58:13Z",
         *       "source": "desktop"
         *     }
         */
        PlaybackResume: {
            /** Format: uuid */
            deviceId: string;
            /** Format: uuid */
            trackId: string;
            /** @description Last known playback offset in milliseconds. */
            positionMs: number;
            msPlayed: number;
            /** @description Whether that listen reached the end of the track. */
            completed: boolean;
            /**
             * Format: date-time
             * @description Client-reported listen start.
             */
            startedAt: string;
            /**
             * Format: date-time
             * @description Server receive time of that event.
             */
            receivedAt: string;
            /**
             * @description Client platform that produced the stored event. `android` is retained for events recorded before the Android client was removed (ADR-0023).
             * @enum {string}
             */
            source: "desktop" | "android" | "cli" | "unknown";
        };
        /**
         * @description Latest playback positions, newest first.
         * @example {
         *       "items": [
         *         {
         *           "deviceId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05",
         *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *           "positionMs": 183000,
         *           "msPlayed": 183000,
         *           "completed": false,
         *           "startedAt": "2026-12-05T09:58:12Z",
         *           "receivedAt": "2026-12-05T09:58:13Z",
         *           "source": "desktop"
         *         }
         *       ],
         *       "generatedAt": "2026-12-05T10:15:00Z"
         *     }
         */
        PlaybackResumeList: {
            items: components["schemas"]["PlaybackResume"][];
            /**
             * Format: date-time
             * @description When the positions were read.
             */
            generatedAt: string;
        };
        /**
         * @description One client-reported play. `eventId` is generated by the client and is the dedupe key with `deviceId`, so a retried batch never double counts. The server records its own receive time; statistics use the server clock, not `startedAt`.
         * @example {
         *       "eventId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ab1",
         *       "deviceId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05",
         *       "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *       "startedAt": "2026-12-05T09:58:12Z",
         *       "msPlayed": 293000,
         *       "completed": true,
         *       "source": "desktop"
         *     }
         */
        PlaybackEvent: {
            /**
             * Format: uuid
             * @description Client-generated event UUIDv7, stable across retries.
             */
            eventId: string;
            /**
             * Format: uuid
             * @description Stable per-install device id, same value used at login.
             */
            deviceId: string;
            /**
             * Format: uuid
             * @description Track that was played.
             */
            trackId: string;
            /**
             * Format: date-time
             * @description Client wall-clock start instant in UTC.
             */
            startedAt: string;
            /** @description Milliseconds actually played. */
            msPlayed: number;
            /** @description Playback offset in milliseconds when this listen was reported. Optional and additive: events without it report `msPlayed` as the position to `GET /server/playback`. */
            positionMs?: number;
            /** @description True when the track reached its end. */
            completed: boolean;
            /**
             * @description Client platform that produced the event. `android` is accepted for events recorded before the Android client was removed (ADR-0023); no supported client sends it.
             * @enum {string}
             */
            source: "desktop" | "android" | "cli" | "unknown";
        };
        /**
         * @description Batch of play events. Clients flush at ten events or thirty seconds, whichever comes first; a batch is accepted atomically per event and duplicates are ignored.
         * @example {
         *       "events": [
         *         {
         *           "eventId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ab1",
         *           "deviceId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05",
         *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
         *           "startedAt": "2026-12-05T09:58:12Z",
         *           "msPlayed": 293000,
         *           "completed": true,
         *           "source": "desktop"
         *         }
         *       ]
         *     }
         */
        PlaybackEventBatch: {
            events: components["schemas"]["PlaybackEvent"][];
        };
        /**
         * @description Ingestion result; `duplicates` counts events already stored for their `(deviceId, eventId)`.
         * @example {
         *       "accepted": 9,
         *       "duplicates": 1
         *     }
         */
        PlaybackEventResult: {
            /** @description Events newly stored. */
            accepted: number;
            /** @description Events ignored as duplicates. */
            duplicates: number;
        };
        /** @description One recommended track and the explicit reason it is in the list. */
        RecommendationItem: {
            track: components["schemas"]["Track"];
            /**
             * @description Why the row is here. `similar_to` resembles the radio seed and only `GET /recommendations/radio` emits it; `because_you_play` comes from the listening history, on radio's fill and on discovery; `rediscover` is owned but never played, not played for 30 days, or the fill radio and discovery fall back to when there is no play history. Every row states one; there is no unlabelled row.
             * @enum {string}
             */
            reason: "similar_to" | "because_you_play" | "rediscover";
        };
        /** @description Ordered recommendations; the order is stable for a given library and history. */
        RecommendationList: {
            items: components["schemas"]["RecommendationItem"][];
        };
        /**
         * @description Grouped search results. Each group is capped by `limit`; the tracks group scores a bounded candidate set, so its `nextCursor` can be null while more rows would match. `tracks` uses the same shape as `GET /tracks`, so clients reuse the existing models. A group not requested in `types` is an empty array.
         * @example {
         *       "query": "aphex",
         *       "nextCursors": {
         *         "tracks": null,
         *         "albums": null,
         *         "artists": null
         *       },
         *       "tracks": [],
         *       "albums": [],
         *       "artists": []
         *     }
         */
        SearchResults: {
            /** @description Echo of the normalised query (NFKC, lower-cased, whitespace collapsed). */
            query: string;
            nextCursors: components["schemas"]["SearchCursors"];
            tracks: components["schemas"]["Track"][];
            albums: components["schemas"]["Album"][];
            artists: components["schemas"]["Artist"][];
        };
        /** @description One opaque continuation token per requested group, or null when that group has no further page. Send one back as `cursor` with `types` restricted to the group it came from — `types=tracks&cursor=…` — because the cursor is a position in that group's ranking. The token carries its group and query, not the `types` set of the request that issued it, so a grouped page continues correctly with a single-group request. Combining a cursor with a different query, a different `limit`, or a different group returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
        SearchCursors: {
            /** @description Cursor for the next page of tracks. */
            tracks?: string | null;
            /** @description Cursor for the next page of albums. */
            albums?: string | null;
            /** @description Cursor for the next page of artists. */
            artists?: string | null;
        };
        /**
         * @example {
         *       "query": "Aphex Twin - Xtal"
         *     }
         */
        SoulseekSearchRequest: {
            /** @description Search text sent to the Soulseek network; trimmed and bounded. */
            query: string;
        };
        /** @description One downloadable audio file from a Soulseek peer, normalised by the server. `filename` is the sanitised base name and `folder` the sanitised remote directory; `format` is the lower-case extension the server's allow-list accepted. `id` is a deterministic hash of the peer, remote path and size and is what `POST /soulseek/downloads` accepts. */
        SoulseekSearchResult: {
            /** @description Deterministic result identifier. */
            id: string;
            /** @description Soulseek peer username. */
            username: string;
            /** @description Sanitised remote base name. */
            filename: string;
            /** @description Remote directory as reported by the peer. */
            folder: string;
            /** @description Lower-case extension (flac, mp3, m4a, ogg, opus, wav, aiff, aac). */
            format: string;
            /** @description File size reported by the peer. */
            sizeBytes: number;
            /** @description Reported bitrate, or null when unknown. */
            bitrateKbps: number | null;
            /** @description Reported duration, or null when unknown. */
            durationMs: number | null;
            /** @description Reported sample rate, or null when unknown. */
            sampleRateHz: number | null;
            /** @description Reported bit depth, or null when unknown. */
            bitDepth: number | null;
            /** @description True for the lossless container extensions flac, wav, aiff, ape and dsf. */
            lossless: boolean;
            /** @description Whether the peer reported a free upload slot. */
            freeUploadSlot: boolean;
            /** @description Peer queue length, or null when unavailable. */
            queueLength: number | null;
            /** @description Peer-reported upload speed in bytes per second, or null. */
            uploadSpeedBps: number | null;
        };
        /** @description State and normalised results of one Soulseek search. `state` stays `running` until the network search completes (about 15 seconds after the last peer response) and becomes `complete` afterwards. Results are capped by the server; `truncated` reports whether matches were dropped by filtering or the cap. */
        SoulseekSearch: {
            /**
             * Format: uuid
             * @description Search identifier used for polling and download creation.
             */
            searchId: string;
            /** @description Search text echoed from the companion. */
            query: string;
            /**
             * @description Whether the network search is still collecting responses.
             * @enum {string}
             */
            state: "running" | "complete";
            results: components["schemas"]["SoulseekSearchResult"][];
            /** @description True when matches were filtered out or the result cap was reached. */
            truncated: boolean;
        };
        /**
         * @example {
         *       "searchId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71",
         *       "resultId": "6f1c9a0b2d3e4f5061728394a5b6c7d8"
         *     }
         */
        SoulseekDownloadRequest: {
            /**
             * Format: uuid
             * @description Search id that produced the result.
             */
            searchId: string;
            /** @description Result id from GET /soulseek/searches/{searchId}. */
            resultId: string;
        };
        /** @description Non-fatal quality note on a completed download. */
        SoulseekDownloadWarning: {
            /**
             * @description Stable warning code.
             * @enum {string}
             */
            code: "suspected_lossy_source";
            /** @description Human-readable one-line explanation. */
            message: string;
            /** @description Estimated upper spectral cutoff, or null when not measurable. */
            detectedCutoffHz: number | null;
        };
        /** @description Terminal failure summary for a download record. */
        SoulseekDownloadError: {
            /**
             * @description Stable failure code.
             * @enum {string}
             */
            code: "download_failed" | "size_mismatch" | "unsupported_codec" | "file_damaged" | "track_too_long" | "sample_rate_too_high" | "channels_unsupported" | "import_failed" | "confirmation_expired" | "internal_error";
            /** @description Human-readable explanation. */
            message: string;
        };
        /**
         * @description One durable Soulseek download record. `progress` is a percentage (0-100): bytes received while `downloading`, the import job's progress while `importing`, and 100 once the download part is complete. `error` is set only when `status` is `failed`; `warnings` carries the suspected-lossy-source note while `awaiting_confirmation` (and after, for history). `trackId` is set once the track is indexed; `alreadyInLibrary` says the bytes matched an existing track.
         * @example {
         *       "downloadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72",
         *       "status": "awaiting_confirmation",
         *       "progress": 100,
         *       "searchId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71",
         *       "resultId": "6f1c9a0b2d3e4f5061728394a5b6c7d8",
         *       "username": "peer_one",
         *       "filename": "01 Xtal.flac",
         *       "folder": "Music\\Aphex Twin\\Selected Ambient Works 85-92",
         *       "format": "flac",
         *       "sizeBytes": 30015488,
         *       "bytesTransferred": 30015488,
         *       "bitrateKbps": 812,
         *       "durationMs": 293000,
         *       "sampleRateHz": 44100,
         *       "bitDepth": 16,
         *       "lossless": true,
         *       "warnings": [
         *         {
         *           "code": "suspected_lossy_source",
         *           "message": "This lossless file looks like it was made from a lossy source.",
         *           "detectedCutoffHz": 16000
         *         }
         *       ],
         *       "error": null,
         *       "trackId": null,
         *       "alreadyInLibrary": false,
         *       "createdAt": "2026-12-31T10:00:00Z",
         *       "finishedAt": null
         *     }
         */
        SoulseekDownload: {
            /**
             * Format: uuid
             * @description Download record id.
             */
            downloadId: string;
            /**
             * @description Durable download state.
             * @enum {string}
             */
            status: "queued" | "downloading" | "validating" | "awaiting_confirmation" | "importing" | "succeeded" | "failed" | "cancelled";
            /** @description Completion percentage. */
            progress: number;
            /**
             * Format: uuid
             * @description Originating search id.
             */
            searchId: string;
            /** @description Originating search result id. */
            resultId: string;
            username: string;
            /** @description Sanitised remote base name. */
            filename: string;
            /** @description Remote directory, sanitised. */
            folder: string;
            format: string;
            sizeBytes: number;
            bytesTransferred: number;
            bitrateKbps: number | null;
            durationMs: number | null;
            sampleRateHz: number | null;
            bitDepth: number | null;
            lossless: boolean;
            warnings: components["schemas"]["SoulseekDownloadWarning"][];
            error: components["schemas"]["SoulseekDownloadError"] | null;
            /**
             * Format: uuid
             * @description Indexed track id once the import succeeds, otherwise null.
             */
            trackId: string | null;
            /** @description True when the downloaded bytes matched an existing track. */
            alreadyInLibrary: boolean;
            /** Format: date-time */
            createdAt: string;
            /**
             * Format: date-time
             * @description Terminal instant, or null while active.
             */
            finishedAt: string | null;
        };
        /**
         * @description Recent download records, newest first.
         * @example {
         *       "items": []
         *     }
         */
        SoulseekDownloadList: {
            items: components["schemas"]["SoulseekDownload"][];
        };
        /**
         * @description Liveness payload. It says nothing about dependencies; use readiness for that.
         * @example {
         *       "status": "ok",
         *       "version": "1.0.0",
         *       "uptimeSec": 86412,
         *       "time": "2026-12-05T10:15:00Z"
         *     }
         */
        HealthStatus: {
            /** @enum {string} */
            status: "ok";
            /** @description Running server version. */
            version: string;
            /** @description Process uptime in seconds. */
            uptimeSec: number;
            /**
             * Format: date-time
             * @description Server clock at response time.
             */
            time: string;
        };
        /**
         * @description Dependency checks behind `GET /health/ready`. A `degraded` status is reported with 503.
         * @example {
         *       "status": "ready",
         *       "version": "1.0.0",
         *       "time": "2026-12-05T10:15:00Z",
         *       "checks": {
         *         "database": {
         *           "status": "up",
         *           "latencyMs": 4
         *         },
         *         "jobs": {
         *           "status": "up",
         *           "queued": 0
         *         },
         *         "storage": {
         *           "status": "up"
         *         }
         *       }
         *     }
         */
        ReadinessStatus: {
            /** @enum {string} */
            status: "ready" | "degraded";
            /** @description Running server version. */
            version: string;
            /**
             * Format: date-time
             * @description Server clock at response time.
             */
            time: string;
            checks: {
                database: {
                    /** @enum {string} */
                    status: "up" | "down";
                    /** @description Present only when status is up. */
                    latencyMs?: number;
                    /** @description Present only when status is down. */
                    detail?: string;
                };
                jobs: {
                    /** @enum {string} */
                    status: "up" | "down";
                    /** @description Pending jobs in the import queue. */
                    queued: number;
                    /** @description Present only when status is down. */
                    detail?: string;
                };
                storage: {
                    /** @enum {string} */
                    status: "up" | "down";
                    /** @description Present only when status is down. */
                    detail?: string;
                };
            };
        };
        /**
         * @description Cursor page of tracks. `total` is absent by design because counting a filtered track set is not cheap; use `GET /server/stats` for library-wide totals.
         * @example {
         *       "items": [],
         *       "nextCursor": "eyJrIjoiMTk5MiIsImlkIjoiMDE5NGQzZjItOGYxYS03YzNlLTliNmQtMmE0ZjVjOGUxYTEyIiwicSI6ImVlYjc2YmUwOWQ5M2U1OTEifQ"
         *     }
         */
        Paginated_track: {
            items: components["schemas"]["Track"][];
            /** @description Cursor for the next page, or null on the last page. */
            nextCursor: components["schemas"]["Cursor"] | null;
        };
        /**
         * @description Cursor page of albums, with a cheap total.
         * @example {
         *       "items": [],
         *       "nextCursor": null,
         *       "total": 388
         *     }
         */
        Paginated_album: {
            items: components["schemas"]["Album"][];
            nextCursor: components["schemas"]["Cursor"] | null;
            /** @description Total albums matching the filters. */
            total: number;
        };
        /**
         * @description Cursor page of artists, with a cheap total.
         * @example {
         *       "items": [],
         *       "nextCursor": null,
         *       "total": 214
         *     }
         */
        Paginated_artist: {
            items: components["schemas"]["Artist"][];
            nextCursor: components["schemas"]["Cursor"] | null;
            /** @description Total artists matching the filters. */
            total: number;
        };
        /**
         * @description Related artists in deterministic relevance order; not paginated.
         * @example {
         *       "items": [],
         *       "total": 3
         *     }
         */
        RelatedArtistList: {
            items: components["schemas"]["Artist"][];
            /** @description Artists with a non-zero relation score, before `limit` is applied. */
            total: number;
        };
        /**
         * @description Cursor page of genres. No `total` in v1.
         * @example {
         *       "items": [],
         *       "nextCursor": null
         *     }
         */
        Paginated_genre: {
            items: components["schemas"]["Genre"][];
            nextCursor: components["schemas"]["Cursor"] | null;
        };
        /**
         * @description Cursor page of playlists, with a cheap total.
         * @example {
         *       "items": [],
         *       "nextCursor": null,
         *       "total": 9
         *     }
         */
        Paginated_playlist: {
            items: components["schemas"]["Playlist"][];
            nextCursor: components["schemas"]["Cursor"] | null;
            /** @description Total playlists. */
            total: number;
        };
        /**
         * @description Cursor page of playlist items ordered by position ascending.
         * @example {
         *       "items": [],
         *       "nextCursor": null
         *     }
         */
        Paginated_playlistItem: {
            items: components["schemas"]["PlaylistItem"][];
            nextCursor: components["schemas"]["Cursor"] | null;
        };
        /**
         * @description Cursor page of collections. The set is small and server-defined, so no total.
         * @example {
         *       "items": [],
         *       "nextCursor": null
         *     }
         */
        Paginated_collection: {
            items: components["schemas"]["Collection"][];
            nextCursor: components["schemas"]["Cursor"] | null;
        };
    };
    responses: {
        /** @description Malformed request or a semantically invalid parameter combination. */
        BadRequest: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "invalid_request",
                 *         "message": "The sort value is not valid for this endpoint.",
                 *         "details": {
                 *           "param": "sort",
                 *           "allowed": [
                 *             "title",
                 *             "artist",
                 *             "album",
                 *             "year",
                 *             "durationMs",
                 *             "playCount",
                 *             "addedAt"
                 *           ]
                 *         },
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0a"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Request body or query failed schema validation. */
        ValidationFailed: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "validation_failed",
                 *         "message": "Request body failed validation.",
                 *         "details": {
                 *           "fields": [
                 *             {
                 *               "path": "sizeBytes",
                 *               "message": "must be greater than or equal to 1"
                 *             }
                 *           ]
                 *         },
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0b"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Missing, malformed, expired or revoked access token. */
        Unauthorized: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Wrong email or password; intentionally indistinguishable from unknown account. */
        InvalidCredentials: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                "Cache-Control": components["headers"]["CacheControlAuth"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "invalid_credentials",
                 *         "message": "Email or password is incorrect.",
                 *         "details": {},
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0e"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description The addressed resource does not exist or is not visible to this account. */
        NotFound: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "not_found",
                 *         "message": "The requested track does not exist.",
                 *         "details": {
                 *           "resource": "track",
                 *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1aff"
                 *         },
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a10"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description The request conflicts with current server state. */
        Conflict: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "conflict",
                 *         "message": "This playlist is smart and its items are computed.",
                 *         "details": {
                 *           "reason": "smart_playlist_items_readonly"
                 *         },
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Identical content (sha256) is already indexed; no new track is created. */
        DuplicateTrack: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "duplicate_track",
                 *         "message": "This file is already in the library.",
                 *         "details": {
                 *           "existingTrackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                 *           "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7"
                 *         },
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Payload exceeds the advertised upload limit. */
        PayloadTooLarge: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "payload_too_large",
                 *         "message": "File exceeds the 2 GiB upload limit.",
                 *         "details": {
                 *           "maxUploadBytes": 2147483648,
                 *           "receivedBytes": 3221225472
                 *         },
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a13"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Container or codec is not on the server's allow-list. */
        UnsupportedCodec: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "unsupported_codec",
                 *         "message": "This codec cannot be imported yet.",
                 *         "details": {
                 *           "received": "wma",
                 *           "allowedCodecs": [
                 *             "flac",
                 *             "mp3",
                 *             "m4a",
                 *             "aac",
                 *             "ogg",
                 *             "opus",
                 *             "wav",
                 *             "aiff"
                 *           ]
                 *         },
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a14"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Too many requests; wait for `Retry-After` seconds before retrying. */
        RateLimited: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                "Retry-After": components["headers"]["RetryAfter"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "rate_limited",
                 *         "message": "Too many login attempts. Try again later.",
                 *         "details": {
                 *           "limit": 5,
                 *           "windowSec": 900,
                 *           "retryAfterSec": 300
                 *         },
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a15"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Unhandled server error; details are logged, never returned. */
        InternalError: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "internal_error",
                 *         "message": "An unexpected error occurred.",
                 *         "details": {},
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a16"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description A dependency is unavailable, or the server is shutting down or not ready. */
        ServiceUnavailable: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                "Retry-After": components["headers"]["RetryAfter"];
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "error": {
                 *         "code": "service_unavailable",
                 *         "message": "The database is not reachable.",
                 *         "details": {
                 *           "readiness": {
                 *             "status": "degraded",
                 *             "checks": {
                 *               "database": {
                 *                 "status": "down",
                 *                 "detail": "database unreachable"
                 *               },
                 *               "jobs": {
                 *                 "status": "up",
                 *                 "queued": 12
                 *               },
                 *               "storage": {
                 *                 "status": "up"
                 *               }
                 *             }
                 *           }
                 *         },
                 *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a17"
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description The cached representation is still valid; no body is returned. */
        NotModified: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                ETag: components["headers"]["ETag"];
                [name: string]: unknown;
            };
            content?: never;
        };
        /** @description The cached media representation is still valid; no body is returned. */
        NotModifiedMedia: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                ETag: components["headers"]["ETag"];
                "Cache-Control": components["headers"]["CacheControlMedia"];
                [name: string]: unknown;
            };
            content?: never;
        };
        /** @description The requested range starts beyond the end of the file. Returns `Content-Range: bytes *\/<size>` and no JSON body, matching RFC 9110. */
        RangeNotSatisfiable: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                "Content-Range": components["headers"]["ContentRange"];
                "Accept-Ranges": components["headers"]["AcceptRanges"];
                [name: string]: unknown;
            };
            content?: never;
        };
    };
    parameters: {
        /**
         * @description Page size. Values above 200 are rejected with `validation_failed`.
         * @example 50
         */
        Limit: number;
        /**
         * @description Maximum plan entries returned. The `summary` counters always describe the whole library; `truncated` marks a response that dropped entries.
         * @example 100
         */
        OrganiseLimit: number;
        /**
         * @description Maximum results per result group (tracks, albums, artists).
         * @example 10
         */
        LimitSearch: number;
        /**
         * @description Window start (inclusive) over play-event start instants, ISO-8601 UTC.
         * @example 2026-01-01T00:00:00Z
         */
        StatsFrom: string;
        /**
         * @description Window end (exclusive) over play-event start instants, ISO-8601 UTC. Must be after `from` when both are given, otherwise the request is 400 `invalid_request`.
         * @example 2027-01-01T00:00:00Z
         */
        StatsTo: string;
        /**
         * @description Ranking metric, always descending with id-ascending tie-break.
         * @example playCount
         */
        StatsSort: "playCount" | "lastPlayedAt" | "totalMsPlayed";
        /**
         * @description Maximum number of recommendations. Fewer are returned when the library or the play history cannot fill the list.
         * @example 20
         */
        LimitRecommendations: number;
        /**
         * @description Maximum related artists returned; `total` still counts every related artist.
         * @example 4
         */
        LimitRelatedArtists: number;
        /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
        CursorParam: components["schemas"]["Cursor"];
        /**
         * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
         * @example W/"7f3c9a21b84d0e5f"
         */
        IfNoneMatch: string;
        /**
         * @description Client-generated UUIDv7 identifying the logical create operation. Retained 24 hours; replaying the same key with the same body returns the original response with `Idempotent-Replay: true`. Reusing a key with a different body returns 409 `conflict`.
         * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ad0
         */
        IdempotencyKeyRequired: string;
        /**
         * @description Optional but recommended on creating POSTs and on PATCH/DELETE retries; where the operation is naturally idempotent (uploads by index, item reorder) the server tolerates missing keys. Retained 24 hours.
         * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ad1
         */
        IdempotencyKeyOptional: string;
        /**
         * @description Byte range to serve. Only single ranges are supported (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`); multiple ranges return 200 with the full file.
         * @example bytes=0-1048575
         */
        RangeHeader: string;
        /** @description Track UUIDv7. */
        TrackId: string;
        /** @description Album UUIDv7. */
        AlbumId: string;
        /** @description Artist UUIDv7. */
        ArtistId: string;
        /** @description Genre UUIDv7. */
        GenreId: string;
        /** @description Playlist UUIDv7. */
        PlaylistId: string;
        /** @description Playlist item UUIDv7 (not a track id). */
        PlaylistItemId: string;
        /**
         * @description Collection UUIDv7, or a built-in `slug` for seeded collections.
         * @example recently-added
         */
        CollectionId: string;
        /** @description Upload session UUIDv7. */
        UploadId: string;
        /** @description Import job UUIDv7. */
        ImportId: string;
        /**
         * @description Import job UUIDv7s, comma-separated (`?ids=<id>,<id>`). One to 100, no duplicates; a request that breaks either rule is 400 `invalid_request` with `details.fields`.
         * @example [
         *       "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a91",
         *       "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a92"
         *     ]
         */
        ImportIds: string[];
        /**
         * @description Zero-based chunk index, `0 <= index < chunkCount`.
         * @example 0
         */
        ChunkIndex: number;
        /**
         * @description Byte window of this chunk within the whole file, `bytes <start>-<end>/<total>`. `start` must equal `index * chunkSizeBytes` and `total` must equal the declared `sizeBytes`.
         * @example bytes 0-8388607/30015488
         */
        UploadContentRange: string;
        /**
         * @description Also delete the audio file and derived artwork from disk. Defaults to `false`, leaving the bytes in place (a later rescan re-indexes them).
         * @example false
         */
        DeleteFiles: boolean;
        /**
         * @description Sort field; prefix with `-` for descending. Ties are broken by id so cursors are stable. Null values sort last in ascending order.
         * @example -addedAt
         */
        SortTracks: string;
        /**
         * @description Sort field; prefix with `-` for descending. `title` sorts by album title.
         * @example -addedAt
         */
        SortAlbums: string;
        /**
         * @description Sort field; prefix with `-` for descending. `title` means the artist display name, because the frozen v1 sort vocabulary has no `name` value.
         * @example title
         */
        SortArtists: string;
        /**
         * @description Sort by genre display name; prefix with `-` for descending.
         * @example title
         */
        SortGenres: string;
        /**
         * @description Sort by name (`title`) or creation time (`addedAt`); prefix with `-` for descending.
         * @example -addedAt
         */
        SortPlaylists: string;
        /**
         * @description Sort by name (`title`) or creation time (`addedAt`); prefix with `-` for descending. Built-in collections keep their seeded `createdAt`, so `addedAt` is stable for them.
         * @example title
         */
        SortCollections: string;
        /** @description Only tracks from this album. */
        FilterAlbumId: string;
        /** @description Only tracks crediting this artist (track-level credits, not only the album artist). On `/albums` it filters by album artist. */
        FilterArtistId: string;
        /** @description Only tracks whose album belongs to this album artist. */
        FilterAlbumArtistId: string;
        /** @description Only tracks in this canonical genre. */
        FilterGenreId: string;
        /**
         * @description Only tracks with this codec (normalised, lowercase).
         * @example flac
         */
        FilterCodec: "flac" | "mp3" | "aac" | "alac" | "vorbis" | "opus" | "pcm" | "aiff" | "wma" | "ape" | "dsd" | "unknown";
        /**
         * @description Only tracks whose tag-extraction confidence matches. Backed by the MVP capability `tracks.filter.metadataConfidence`; also the rule behind the seeded "Needs review" collection (`GET /collections`).
         * @example low
         */
        FilterMetadataConfidence: "low" | "medium" | "high";
        /**
         * @description Exact release year.
         * @example 1992
         */
        FilterYear: number;
        /** @description Inclusive lower bound for release year. */
        FilterFromYear: number;
        /** @description Inclusive upper bound for release year. */
        FilterToYear: number;
        /**
         * @description Only items added at or after this instant (ISO-8601 UTC).
         * @example 2026-11-01T00:00:00Z
         */
        FilterAddedAfter: string;
        /**
         * @description Only items added strictly before this instant (ISO-8601 UTC).
         * @example 2026-12-01T00:00:00Z
         */
        FilterAddedBefore: string;
    };
    requestBodies: never;
    headers: {
        /**
         * @description Identifier of this request, echoed from the inbound `X-Request-Id` when present. Show it in client error reports and quote it in bug reports; it also keys the server logs.
         * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0a
         */
        XRequestId: string;
        /**
         * @description Opaque, weak validator. Send it back in `If-None-Match` to revalidate; do not parse it or derive caching expiry from it.
         * @example W/"7f3c9a21b84d0e5f"
         */
        ETag: string;
        /**
         * @description Advertises byte-range support; always `bytes` for audio media.
         * @example bytes
         */
        AcceptRanges: "bytes";
        /**
         * @description Byte window in this response, or the total size on a 416.
         * @example bytes 0-1048575/30015488
         */
        ContentRange: string;
        /**
         * @description Number of bytes in the response body.
         * @example 1048576
         */
        ContentLength: number;
        /**
         * @description Container-derived media type of the served file (for example `audio/flac`, `audio/mpeg`, `audio/ogg`, `audio/mp4`, `audio/wav`). A derivative (transcode cache) answers with its own container, normally `audio/mp4`. Clients should not assume it.
         * @example audio/flac
         */
        ContentTypeAudio: string;
        /**
         * @description Which byte source answered a media request. `original` is the file stored in the library; `derivative` is a transcode cache entry, advertised as `transcode.cache`.
         * @example derivative
         */
        XBerryAudioSource: "original" | "derivative";
        /**
         * @description Profile of the derivative being served. Present only when `X-Berry-Audio-Source` is `derivative`; the same name appears in the cache path `derived/transcode/{sha256}/{profile}.{ext}`. Unknown profiles are ignored.
         * @example aac-160
         */
        XBerryTranscodeProfile: string;
        /**
         * @description Forces revalidation so a re-imported file is never served stale.
         * @example private, max-age=0, must-revalidate
         */
        CacheControlMedia: string;
        /**
         * @description Cover art is immutable per album content hash, so it may be cached.
         * @example private, max-age=86400
         */
        CacheControlCover: string;
        /**
         * @description Artist images and external album covers are immutable per content hash, so they may be cached.
         * @example private, max-age=86400
         */
        CacheControlArtistImage: string;
        /**
         * @description Auth responses must never be stored by a proxy or a browser cache.
         * @example private, no-store
         */
        CacheControlAuth: string;
        /**
         * @description Response must not be cached.
         * @example no-store
         */
        CacheControlNoStore: string;
        /**
         * @description Legacy cache directive kept for proxies that ignore `Cache-Control`.
         * @example no-cache
         */
        PragmaNoCache: string;
        /**
         * @description Playback disposition with a sanitised filename.
         * @example inline; filename="01 Xtal.flac"
         */
        ContentDispositionInline: string;
        /**
         * @description Download disposition; includes an RFC 5987 `filename*` for non-ASCII names.
         * @example attachment; filename="01 Xtal.flac"; filename*=UTF-8''01%20Xtal.flac
         */
        ContentDispositionAttachment: string;
        /**
         * @description Present and `true` when the response was replayed from a stored idempotency key.
         * @example true
         */
        IdempotentReplay: "true";
        /**
         * @description Seconds the client should wait before retrying; also sent on 429 and 503.
         * @example 1
         */
        RetryAfter: number;
        /**
         * @description Present while the job is `queued` or `running`; recommended poll interval in seconds.
         * @example 1
         */
        RetryAfterOptional: number;
        /**
         * @description Total bytes stored for the session after this chunk was accepted.
         * @example 25165824
         */
        UploadReceivedBytes: number;
        /**
         * @description Lowest chunk index the server still needs, for resume without a GET.
         * @example 3
         */
        UploadNextIndex: number;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    getHealth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Process is alive. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Cache-Control": components["headers"]["CacheControlNoStore"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "status": "ok",
                     *       "version": "1.0.0",
                     *       "uptimeSec": 86412,
                     *       "time": "2026-12-05T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["HealthStatus"];
                };
            };
            429: components["responses"]["RateLimited"];
        };
    };
    getReadiness: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description All dependencies are healthy. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Cache-Control": components["headers"]["CacheControlNoStore"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "status": "ready",
                     *       "version": "1.0.0",
                     *       "time": "2026-12-05T10:15:00Z",
                     *       "checks": {
                     *         "database": {
                     *           "status": "up",
                     *           "latencyMs": 4
                     *         },
                     *         "jobs": {
                     *           "status": "up",
                     *           "queued": 0
                     *         },
                     *         "storage": {
                     *           "status": "up"
                     *         }
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["ReadinessStatus"];
                };
            };
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    getServerInfo: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Server metadata. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "name": "BerryDisco",
                     *       "version": "1.0.0",
                     *       "apiVersion": "v1",
                     *       "capabilities": [
                     *         "auth.refresh-rotation",
                     *         "upload.chunked",
                     *         "upload.resume",
                     *         "upload.dedupe",
                     *         "stream.range",
                     *         "stream.etag",
                     *         "media.cover",
                     *         "library.patch",
                     *         "library.patch.tag-writeback",
                     *         "library.delete",
                     *         "playlists.reorder",
                     *         "playlists.mutations.replay",
                     *         "collections.smart",
                     *         "tracks.filter.metadataConfidence",
                     *         "playback.events",
                     *         "search",
                     *         "stats.detail",
                     *         "playback.resume",
                     *         "library.organise",
                     *         "enrichment.musicbrainz",
                     *         "recommendations"
                     *       ],
                     *       "limits": {
                     *         "maxUploadBytes": 2147483648,
                     *         "allowedCodecs": [
                     *           "flac",
                     *           "mp3",
                     *           "m4a",
                     *           "aac",
                     *           "ogg",
                     *           "opus",
                     *           "wav",
                     *           "aiff"
                     *         ],
                     *         "maxTrackDurationSec": 14400
                     *       },
                     *       "features": {
                     *         "uploadResume": true,
                     *         "dedupeBySha256": true,
                     *         "rangeStreaming": true,
                     *         "transcodeCache": false,
                     *         "smartCollections": true,
                     *         "playbackEvents": true,
                     *         "search": true,
                     *         "statsDetail": true,
                     *         "multiDeviceResume": true,
                     *         "externalEnrichment": true,
                     *         "recommendations": true,
                     *         "totp": false,
                     *         "soulseek": false
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["ServerInfo"];
                };
            };
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getServerStats: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Aggregate counters. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "trackCount": 4312,
                     *       "albumCount": 388,
                     *       "artistCount": 214,
                     *       "genreCount": 37,
                     *       "playlistCount": 9,
                     *       "collectionCount": 6,
                     *       "playEventCount": 18234,
                     *       "addedLast7Days": 41,
                     *       "totalDurationMs": 1140480000,
                     *       "totalFileSizeBytes": 318767104000,
                     *       "featuresAnalyzedCount": 3900,
                     *       "featuresPendingCount": 412,
                     *       "featuresFailedCount": 0,
                     *       "lastPlaybackAt": "2026-12-04T22:41:09Z",
                     *       "generatedAt": "2026-12-05T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["ServerStats"];
                };
            };
            304: components["responses"]["NotModified"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getTrackStats: {
        parameters: {
            query?: {
                /**
                 * @description Window start (inclusive) over play-event start instants, ISO-8601 UTC.
                 * @example 2026-01-01T00:00:00Z
                 */
                from?: components["parameters"]["StatsFrom"];
                /**
                 * @description Window end (exclusive) over play-event start instants, ISO-8601 UTC. Must be after `from` when both are given, otherwise the request is 400 `invalid_request`.
                 * @example 2027-01-01T00:00:00Z
                 */
                to?: components["parameters"]["StatsTo"];
                /**
                 * @description Ranking metric, always descending with id-ascending tie-break.
                 * @example playCount
                 */
                sort?: components["parameters"]["StatsSort"];
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Per-track play aggregates. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *           "title": "Track One",
                     *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *           "albumTitle": "Album One",
                     *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "albumArtistName": "The Artist",
                     *           "playCount": 12,
                     *           "lastPlayedAt": "2026-12-04T22:41:09Z",
                     *           "totalMsPlayed": 3528000,
                     *           "completedCount": 10,
                     *           "hasCover": true
                     *         }
                     *       ],
                     *       "from": null,
                     *       "to": null,
                     *       "generatedAt": "2026-12-05T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["TrackStatsList"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getAlbumStats: {
        parameters: {
            query?: {
                /**
                 * @description Window start (inclusive) over play-event start instants, ISO-8601 UTC.
                 * @example 2026-01-01T00:00:00Z
                 */
                from?: components["parameters"]["StatsFrom"];
                /**
                 * @description Window end (exclusive) over play-event start instants, ISO-8601 UTC. Must be after `from` when both are given, otherwise the request is 400 `invalid_request`.
                 * @example 2027-01-01T00:00:00Z
                 */
                to?: components["parameters"]["StatsTo"];
                /**
                 * @description Ranking metric, always descending with id-ascending tie-break.
                 * @example playCount
                 */
                sort?: components["parameters"]["StatsSort"];
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Per-album play aggregates. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *           "title": "Album One",
                     *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "albumArtistName": "The Artist",
                     *           "playCount": 34,
                     *           "lastPlayedAt": "2026-12-04T22:41:09Z",
                     *           "totalMsPlayed": 10080000,
                     *           "completedCount": 30,
                     *           "playedTrackCount": 9,
                     *           "hasCover": true
                     *         }
                     *       ],
                     *       "from": null,
                     *       "to": null,
                     *       "generatedAt": "2026-12-05T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["AlbumStatsList"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getArtistStats: {
        parameters: {
            query?: {
                /**
                 * @description Window start (inclusive) over play-event start instants, ISO-8601 UTC.
                 * @example 2026-01-01T00:00:00Z
                 */
                from?: components["parameters"]["StatsFrom"];
                /**
                 * @description Window end (exclusive) over play-event start instants, ISO-8601 UTC. Must be after `from` when both are given, otherwise the request is 400 `invalid_request`.
                 * @example 2027-01-01T00:00:00Z
                 */
                to?: components["parameters"]["StatsTo"];
                /**
                 * @description Ranking metric, always descending with id-ascending tie-break.
                 * @example playCount
                 */
                sort?: components["parameters"]["StatsSort"];
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Per-artist play aggregates. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "artistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "name": "The Artist",
                     *           "playCount": 34,
                     *           "lastPlayedAt": "2026-12-04T22:41:09Z",
                     *           "totalMsPlayed": 10080000,
                     *           "completedCount": 30,
                     *           "playedTrackCount": 9,
                     *           "hasImage": false
                     *         }
                     *       ],
                     *       "from": null,
                     *       "to": null,
                     *       "generatedAt": "2026-12-05T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["ArtistStatsList"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getYearInReviewStats: {
        parameters: {
            query?: {
                /**
                 * @description Calendar year in UTC; defaults to the server's current year.
                 * @example 2026
                 */
                year?: number;
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Year-in-review aggregate. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "year": 2026,
                     *       "from": "2026-01-01T00:00:00Z",
                     *       "to": "2027-01-01T00:00:00Z",
                     *       "playCount": 18234,
                     *       "totalMsPlayed": 5470200000,
                     *       "completedCount": 16000,
                     *       "uniqueTrackCount": 2400,
                     *       "uniqueAlbumCount": 310,
                     *       "uniqueArtistCount": 180,
                     *       "firstPlayedAt": "2026-01-02T09:00:00Z",
                     *       "lastPlayedAt": "2026-12-04T22:41:09Z",
                     *       "byMonth": [
                     *         {
                     *           "month": 1,
                     *           "playCount": 1500,
                     *           "totalMsPlayed": 450000000
                     *         },
                     *         {
                     *           "month": 2,
                     *           "playCount": 1420,
                     *           "totalMsPlayed": 426000000
                     *         },
                     *         {
                     *           "month": 3,
                     *           "playCount": 1380,
                     *           "totalMsPlayed": 414000000
                     *         },
                     *         {
                     *           "month": 4,
                     *           "playCount": 1460,
                     *           "totalMsPlayed": 438000000
                     *         },
                     *         {
                     *           "month": 5,
                     *           "playCount": 1520,
                     *           "totalMsPlayed": 456000000
                     *         },
                     *         {
                     *           "month": 6,
                     *           "playCount": 1610,
                     *           "totalMsPlayed": 483000000
                     *         },
                     *         {
                     *           "month": 7,
                     *           "playCount": 1580,
                     *           "totalMsPlayed": 474000000
                     *         },
                     *         {
                     *           "month": 8,
                     *           "playCount": 1490,
                     *           "totalMsPlayed": 447000000
                     *         },
                     *         {
                     *           "month": 9,
                     *           "playCount": 1440,
                     *           "totalMsPlayed": 432000000
                     *         },
                     *         {
                     *           "month": 10,
                     *           "playCount": 1560,
                     *           "totalMsPlayed": 468000000
                     *         },
                     *         {
                     *           "month": 11,
                     *           "playCount": 1620,
                     *           "totalMsPlayed": 486000000
                     *         },
                     *         {
                     *           "month": 12,
                     *           "playCount": 1654,
                     *           "totalMsPlayed": 496200000
                     *         }
                     *       ],
                     *       "topTracks": [
                     *         {
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *           "title": "Track One",
                     *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *           "albumTitle": "Album One",
                     *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "albumArtistName": "The Artist",
                     *           "playCount": 120,
                     *           "lastPlayedAt": "2026-12-04T22:41:09Z",
                     *           "totalMsPlayed": 35280000,
                     *           "completedCount": 100,
                     *           "hasCover": true
                     *         }
                     *       ],
                     *       "generatedAt": "2026-12-05T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["YearInReviewStats"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getPlaybackResume: {
        parameters: {
            query?: {
                /**
                 * @description Restrict to one client install.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05
                 */
                deviceId?: string;
                /**
                 * @description Restrict to one track, across devices.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11
                 */
                trackId?: string;
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Latest position per device/track pair. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "deviceId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05",
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *           "positionMs": 183000,
                     *           "msPlayed": 183000,
                     *           "completed": false,
                     *           "startedAt": "2026-12-05T09:58:12Z",
                     *           "receivedAt": "2026-12-05T09:58:13Z",
                     *           "source": "desktop"
                     *         }
                     *       ],
                     *       "generatedAt": "2026-12-05T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["PlaybackResumeList"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    login: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "email": "owner@example.com",
                 *       "password": "correct-horse-battery-staple",
                 *       "deviceId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05",
                 *       "deviceName": "Studio laptop",
                 *       "platform": "desktop"
                 *     }
                 */
                "application/json": components["schemas"]["LoginRequest"];
            };
        };
        responses: {
            /** @description Authenticated; tokens issued. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Cache-Control": components["headers"]["CacheControlAuth"];
                    Pragma: components["headers"]["PragmaNoCache"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIwMTk0ZDNmMi04ZjFhLTdjM2UtOWI2ZC0yYTRmNWM4ZTFhMDEifQ.signature",
                     *       "tokenType": "Bearer",
                     *       "expiresIn": 900,
                     *       "refreshToken": "3Jk9Qm2xT7vR1pLbN8sW4yHc5Fa0dGe6UoZiXrAt",
                     *       "refreshExpiresIn": 2592000,
                     *       "user": {
                     *         "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01",
                     *         "email": "owner@example.com",
                     *         "displayName": "Owner",
                     *         "createdAt": "2026-01-04T08:00:00Z",
                     *         "lastLoginAt": "2026-12-05T10:14:52Z"
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["AuthTokens"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["InvalidCredentials"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    refreshToken: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "refreshToken": "3Jk9Qm2xT7vR1pLbN8sW4yHc5Fa0dGe6UoZiXrAt"
                 *     }
                 */
                "application/json": components["schemas"]["RefreshRequest"];
            };
        };
        responses: {
            /** @description Rotated token pair. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Cache-Control": components["headers"]["CacheControlAuth"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIwMTk0ZDNmMi04ZjFhLTdjM2UtOWI2ZC0yYTRmNWM4ZTFhMDEifQ.signature2",
                     *       "tokenType": "Bearer",
                     *       "expiresIn": 900,
                     *       "refreshToken": "9Wd4Nc1sK6yQ0pXbH2vT8zRf5MlA3eGu7JoYiPqBn",
                     *       "refreshExpiresIn": 2592000,
                     *       "user": {
                     *         "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01",
                     *         "email": "owner@example.com",
                     *         "displayName": "Owner",
                     *         "createdAt": "2026-01-04T08:00:00Z",
                     *         "lastLoginAt": "2026-12-05T10:14:52Z"
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["AuthTokens"];
                };
            };
            400: components["responses"]["BadRequest"];
            /** @description Refresh token unknown, expired, revoked or reused. The body is always `invalid_grant`, with no detail that distinguishes the cases. */
            401: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Cache-Control": components["headers"]["CacheControlAuth"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "error": {
                     *         "code": "invalid_grant",
                     *         "message": "The refresh token is invalid. Log in again.",
                     *         "details": {},
                     *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0a"
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["Error"];
                };
            };
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    logout: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                /**
                 * @example {
                 *       "refreshToken": "9Wd4Nc1sK6yQ0pXbH2vT8zRf5MlA3eGu7JoYiPqBn",
                 *       "allDevices": false
                 *     }
                 */
                "application/json": components["schemas"]["LogoutRequest"];
            };
        };
        responses: {
            /** @description Revoked (or already invalid). No body. */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Cache-Control": components["headers"]["CacheControlAuth"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getCurrentUser: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The account. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Cache-Control": components["headers"]["CacheControlAuth"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01",
                     *       "email": "owner@example.com",
                     *       "displayName": "Owner",
                     *       "createdAt": "2026-01-04T08:00:00Z",
                     *       "lastLoginAt": "2026-12-05T10:14:52Z"
                     *     }
                     */
                    "application/json": components["schemas"]["User"];
                };
            };
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    listTracks: {
        parameters: {
            query?: {
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
                cursor?: components["parameters"]["CursorParam"];
                /**
                 * @description Sort field; prefix with `-` for descending. Ties are broken by id so cursors are stable. Null values sort last in ascending order.
                 * @example -addedAt
                 */
                sort?: components["parameters"]["SortTracks"];
                /** @description Only tracks from this album. */
                albumId?: components["parameters"]["FilterAlbumId"];
                /** @description Only tracks crediting this artist (track-level credits, not only the album artist). On `/albums` it filters by album artist. */
                artistId?: components["parameters"]["FilterArtistId"];
                /** @description Only tracks whose album belongs to this album artist. */
                albumArtistId?: components["parameters"]["FilterAlbumArtistId"];
                /** @description Only tracks in this canonical genre. */
                genreId?: components["parameters"]["FilterGenreId"];
                /**
                 * @description Only tracks with this codec (normalised, lowercase).
                 * @example flac
                 */
                codec?: components["parameters"]["FilterCodec"];
                /**
                 * @description Only tracks whose tag-extraction confidence matches. Backed by the MVP capability `tracks.filter.metadataConfidence`; also the rule behind the seeded "Needs review" collection (`GET /collections`).
                 * @example low
                 */
                metadataConfidence?: components["parameters"]["FilterMetadataConfidence"];
                /**
                 * @description Exact release year.
                 * @example 1992
                 */
                year?: components["parameters"]["FilterYear"];
                /** @description Inclusive lower bound for release year. */
                fromYear?: components["parameters"]["FilterFromYear"];
                /** @description Inclusive upper bound for release year. */
                toYear?: components["parameters"]["FilterToYear"];
                /**
                 * @description Only items added at or after this instant (ISO-8601 UTC).
                 * @example 2026-11-01T00:00:00Z
                 */
                addedAfter?: components["parameters"]["FilterAddedAfter"];
                /**
                 * @description Only items added strictly before this instant (ISO-8601 UTC).
                 * @example 2026-12-01T00:00:00Z
                 */
                addedBefore?: components["parameters"]["FilterAddedBefore"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page of tracks. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *           "title": "Xtal",
                     *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *           "albumTitle": "Selected Ambient Works 85-92",
                     *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "albumArtistName": "Aphex Twin",
                     *           "artists": [
                     *             {
                     *               "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *               "name": "Aphex Twin"
                     *             }
                     *           ],
                     *           "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *           "genreSlug": "ambient",
                     *           "genreName": "Ambient",
                     *           "trackNo": 1,
                     *           "discNo": 1,
                     *           "year": 1992,
                     *           "durationMs": 293000,
                     *           "codec": "flac",
                     *           "container": "flac",
                     *           "bitrateKbps": 812,
                     *           "bitrateMode": "lossless",
                     *           "sampleRateHz": 44100,
                     *           "channels": 2,
                     *           "fileSizeBytes": 30015488,
                     *           "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
                     *           "metadataConfidence": "high",
                     *           "playCount": 14,
                     *           "lastPlayedAt": "2026-12-01T20:11:03Z",
                     *           "addedAt": "2026-10-01T09:15:00Z",
                     *           "updatedAt": "2026-10-01T09:15:00Z",
                     *           "hasCover": true
                     *         },
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12",
                     *           "title": "Ageispolis",
                     *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *           "albumTitle": "Selected Ambient Works 85-92",
                     *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "albumArtistName": "Aphex Twin",
                     *           "artists": [
                     *             {
                     *               "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *               "name": "Aphex Twin"
                     *             }
                     *           ],
                     *           "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *           "genreSlug": "ambient",
                     *           "genreName": "Ambient",
                     *           "trackNo": 2,
                     *           "discNo": 1,
                     *           "year": 1992,
                     *           "durationMs": 340000,
                     *           "codec": "flac",
                     *           "container": "flac",
                     *           "bitrateKbps": 798,
                     *           "bitrateMode": "lossless",
                     *           "sampleRateHz": 44100,
                     *           "channels": 2,
                     *           "fileSizeBytes": 34172928,
                     *           "sha256": "9b1f4c0d7a2e5b8c3d6f1a0e9c8b7a6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b",
                     *           "metadataConfidence": "high",
                     *           "playCount": 0,
                     *           "lastPlayedAt": null,
                     *           "addedAt": "2026-10-01T09:15:00Z",
                     *           "updatedAt": "2026-10-01T09:15:00Z",
                     *           "hasCover": true
                     *         }
                     *       ],
                     *       "nextCursor": "eyJrIjoiMTk5MiIsImlkIjoiMDE5NGQzZjItOGYxYS03YzNlLTliNmQtMmE0ZjVjOGUxYTEyIiwicSI6ImVlYjc2YmUwOWQ5M2U1OTEifQ"
                     *     }
                     */
                    "application/json": components["schemas"]["Paginated_track"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getTrack: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The track. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *       "title": "Xtal",
                     *       "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *       "albumTitle": "Selected Ambient Works 85-92",
                     *       "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *       "albumArtistName": "Aphex Twin",
                     *       "artists": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "name": "Aphex Twin"
                     *         }
                     *       ],
                     *       "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *       "genreSlug": "ambient",
                     *       "genreName": "Ambient",
                     *       "trackNo": 1,
                     *       "discNo": 1,
                     *       "year": 1992,
                     *       "durationMs": 293000,
                     *       "codec": "flac",
                     *       "container": "flac",
                     *       "bitrateKbps": 812,
                     *       "bitrateMode": "lossless",
                     *       "sampleRateHz": 44100,
                     *       "channels": 2,
                     *       "fileSizeBytes": 30015488,
                     *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
                     *       "metadataConfidence": "high",
                     *       "playCount": 14,
                     *       "lastPlayedAt": "2026-12-01T20:11:03Z",
                     *       "addedAt": "2026-10-01T09:15:00Z",
                     *       "updatedAt": "2026-10-01T09:15:00Z",
                     *       "hasCover": true
                     *     }
                     */
                    "application/json": components["schemas"]["Track"];
                };
            };
            304: components["responses"]["NotModified"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    deleteTrack: {
        parameters: {
            query?: {
                /**
                 * @description Also delete the audio file and derived artwork from disk. Defaults to `false`, leaving the bytes in place (a later rescan re-indexes them).
                 * @example false
                 */
                deleteFiles?: components["parameters"]["DeleteFiles"];
            };
            header?: never;
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. Returns 404 when the track does not exist. */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    patchTrack: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "title": "Xtal (Remastered)",
                 *       "year": 1992,
                 *       "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41"
                 *     }
                 */
                "application/json": components["schemas"]["TrackPatch"];
            };
        };
        responses: {
            /** @description Updated track. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *       "title": "Xtal (Remastered)",
                     *       "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *       "albumTitle": "Selected Ambient Works 85-92",
                     *       "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *       "albumArtistName": "Aphex Twin",
                     *       "artists": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "name": "Aphex Twin"
                     *         }
                     *       ],
                     *       "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *       "genreSlug": "ambient",
                     *       "genreName": "Ambient",
                     *       "trackNo": 1,
                     *       "discNo": 1,
                     *       "year": 1992,
                     *       "durationMs": 293000,
                     *       "codec": "flac",
                     *       "container": "flac",
                     *       "bitrateKbps": 812,
                     *       "bitrateMode": "lossless",
                     *       "sampleRateHz": 44100,
                     *       "channels": 2,
                     *       "fileSizeBytes": 30015488,
                     *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
                     *       "metadataConfidence": "high",
                     *       "playCount": 14,
                     *       "lastPlayedAt": "2026-12-01T20:11:03Z",
                     *       "addedAt": "2026-10-01T09:15:00Z",
                     *       "updatedAt": "2026-12-05T10:20:00Z",
                     *       "hasCover": true
                     *     }
                     */
                    "application/json": components["schemas"]["Track"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    enrichTrack: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The cached track enrichment. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "source": "musicbrainz",
                     *       "musicbrainzId": "5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d",
                     *       "title": "Xtal",
                     *       "artistCredit": "Aphex Twin",
                     *       "lengthMs": 293000,
                     *       "firstReleaseDate": "1992-02-12",
                     *       "isrcs": [
                     *         "GBBPJ9200001"
                     *       ],
                     *       "tags": [
                     *         "ambient",
                     *         "electronic"
                     *       ],
                     *       "fetchedAt": "2026-12-14T10:17:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["TrackEnrichment"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    getTrackLyrics: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The cached lyrics for the track. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *       "source": "lrclib",
                     *       "instrumental": false,
                     *       "synced": true,
                     *       "plain": "Is this the real life?\nIs this just fantasy?",
                     *       "lines": [
                     *         {
                     *           "timeMs": 50,
                     *           "text": "Is this the real life?"
                     *         },
                     *         {
                     *           "timeMs": 6510,
                     *           "text": "Is this just fantasy?"
                     *         }
                     *       ],
                     *       "fetchedAt": "2026-12-31T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["TrackLyrics"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    refreshTrackLyrics: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The refreshed, cached lyrics. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *       "source": "lrclib",
                     *       "instrumental": false,
                     *       "synced": true,
                     *       "plain": "Is this the real life?\nIs this just fantasy?",
                     *       "lines": [
                     *         {
                     *           "timeMs": 50,
                     *           "text": "Is this the real life?"
                     *         },
                     *         {
                     *           "timeMs": 6510,
                     *           "text": "Is this just fantasy?"
                     *         }
                     *       ],
                     *       "fetchedAt": "2026-12-31T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["TrackLyrics"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    deleteTracks: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Client-generated UUIDv7 identifying the logical create operation. Retained 24 hours; replaying the same key with the same body returns the original response with `Idempotent-Replay: true`. Reusing a key with a different body returns 409 `conflict`.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ad0
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "trackIds": [
                 *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                 *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12"
                 *       ],
                 *       "deleteFiles": true
                 *     }
                 */
                "application/json": components["schemas"]["TracksDeleteRequest"];
            };
        };
        responses: {
            /** @description The ids that were deleted and the ids that were not in the index. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Idempotent-Replay": components["headers"]["IdempotentReplay"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "deleted": [
                     *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12"
                     *       ],
                     *       "missing": [
                     *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99"
                     *       ],
                     *       "deleteFiles": true
                     *     }
                     */
                    "application/json": components["schemas"]["TracksDeleteResult"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    streamTrack: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Byte range to serve. Only single ranges are supported (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`); multiple ranges return 200 with the full file.
                 * @example bytes=0-1048575
                 */
                Range?: components["parameters"]["RangeHeader"];
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Full file (no Range header, or Range covering the whole file). */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Accept-Ranges": components["headers"]["AcceptRanges"];
                    "Content-Type": components["headers"]["ContentTypeAudio"];
                    "Content-Length": components["headers"]["ContentLength"];
                    ETag: components["headers"]["ETag"];
                    "Cache-Control": components["headers"]["CacheControlMedia"];
                    "Content-Disposition": components["headers"]["ContentDispositionInline"];
                    "X-Berry-Audio-Source": components["headers"]["XBerryAudioSource"];
                    "X-Berry-Transcode-Profile": components["headers"]["XBerryTranscodeProfile"];
                    [name: string]: unknown;
                };
                content: {
                    "audio/*": string;
                    "application/octet-stream": string;
                };
            };
            /** @description Partial content for the requested byte range. */
            206: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Accept-Ranges": components["headers"]["AcceptRanges"];
                    "Content-Range": components["headers"]["ContentRange"];
                    "Content-Type": components["headers"]["ContentTypeAudio"];
                    "Content-Length": components["headers"]["ContentLength"];
                    ETag: components["headers"]["ETag"];
                    "Cache-Control": components["headers"]["CacheControlMedia"];
                    "X-Berry-Audio-Source": components["headers"]["XBerryAudioSource"];
                    "X-Berry-Transcode-Profile": components["headers"]["XBerryTranscodeProfile"];
                    [name: string]: unknown;
                };
                content: {
                    "audio/*": string;
                    "application/octet-stream": string;
                };
            };
            304: components["responses"]["NotModifiedMedia"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            416: components["responses"]["RangeNotSatisfiable"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    headTrackStream: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Byte range to serve. Only single ranges are supported (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`); multiple ranges return 200 with the full file.
                 * @example bytes=0-1048575
                 */
                Range?: components["parameters"]["RangeHeader"];
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Same headers as a full GET; no body. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Accept-Ranges": components["headers"]["AcceptRanges"];
                    "Content-Type": components["headers"]["ContentTypeAudio"];
                    "Content-Length": components["headers"]["ContentLength"];
                    ETag: components["headers"]["ETag"];
                    "Cache-Control": components["headers"]["CacheControlMedia"];
                    "X-Berry-Audio-Source": components["headers"]["XBerryAudioSource"];
                    "X-Berry-Transcode-Profile": components["headers"]["XBerryTranscodeProfile"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Same headers as a partial GET; no body. */
            206: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Accept-Ranges": components["headers"]["AcceptRanges"];
                    "Content-Range": components["headers"]["ContentRange"];
                    "Content-Length": components["headers"]["ContentLength"];
                    ETag: components["headers"]["ETag"];
                    "X-Berry-Audio-Source": components["headers"]["XBerryAudioSource"];
                    "X-Berry-Transcode-Profile": components["headers"]["XBerryTranscodeProfile"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            304: components["responses"]["NotModifiedMedia"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            416: components["responses"]["RangeNotSatisfiable"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    downloadTrack: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Byte range to serve. Only single ranges are supported (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`); multiple ranges return 200 with the full file.
                 * @example bytes=0-1048575
                 */
                Range?: components["parameters"]["RangeHeader"];
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Full file as an attachment. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Accept-Ranges": components["headers"]["AcceptRanges"];
                    "Content-Type": components["headers"]["ContentTypeAudio"];
                    "Content-Length": components["headers"]["ContentLength"];
                    ETag: components["headers"]["ETag"];
                    "Content-Disposition": components["headers"]["ContentDispositionAttachment"];
                    "Cache-Control": components["headers"]["CacheControlMedia"];
                    [name: string]: unknown;
                };
                content: {
                    "audio/*": string;
                    "application/octet-stream": string;
                };
            };
            /** @description Partial content, still as an attachment. */
            206: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Content-Range": components["headers"]["ContentRange"];
                    "Accept-Ranges": components["headers"]["AcceptRanges"];
                    "Content-Disposition": components["headers"]["ContentDispositionAttachment"];
                    [name: string]: unknown;
                };
                content: {
                    "audio/*": string;
                    "application/octet-stream": string;
                };
            };
            304: components["responses"]["NotModifiedMedia"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            416: components["responses"]["RangeNotSatisfiable"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getTrackCover: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Track UUIDv7. */
                trackId: components["parameters"]["TrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cover image bytes. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    "Cache-Control": components["headers"]["CacheControlCover"];
                    "Content-Length": components["headers"]["ContentLength"];
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                    "image/png": string;
                };
            };
            304: components["responses"]["NotModifiedMedia"];
            401: components["responses"]["Unauthorized"];
            /** @description Unknown track, or a track without cover art. */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "error": {
                     *         "code": "not_found",
                     *         "message": "This track has no embedded cover art.",
                     *         "details": {
                     *           "reason": "no_cover"
                     *         },
                     *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0b"
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["Error"];
                };
            };
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    listAlbums: {
        parameters: {
            query?: {
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
                cursor?: components["parameters"]["CursorParam"];
                /**
                 * @description Sort field; prefix with `-` for descending. `title` sorts by album title.
                 * @example -addedAt
                 */
                sort?: components["parameters"]["SortAlbums"];
                /** @description Only tracks crediting this artist (track-level credits, not only the album artist). On `/albums` it filters by album artist. */
                artistId?: components["parameters"]["FilterArtistId"];
                /**
                 * @description Exact release year.
                 * @example 1992
                 */
                year?: components["parameters"]["FilterYear"];
                /**
                 * @description Only items added at or after this instant (ISO-8601 UTC).
                 * @example 2026-11-01T00:00:00Z
                 */
                addedAfter?: components["parameters"]["FilterAddedAfter"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page of albums. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *           "title": "Selected Ambient Works 85-92",
                     *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "albumArtistName": "Aphex Twin",
                     *           "year": 1992,
                     *           "trackCount": 13,
                     *           "durationMs": 4201000,
                     *           "addedAt": "2026-10-01T09:15:00Z",
                     *           "hasCover": true
                     *         },
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a22",
                     *           "title": "Drukqs",
                     *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "albumArtistName": "Aphex Twin",
                     *           "year": 2001,
                     *           "trackCount": 30,
                     *           "durationMs": 9184000,
                     *           "addedAt": "2026-10-03T18:02:00Z",
                     *           "hasCover": true
                     *         }
                     *       ],
                     *       "nextCursor": null,
                     *       "total": 388
                     *     }
                     */
                    "application/json": components["schemas"]["Paginated_album"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getAlbum: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Album UUIDv7. */
                albumId: components["parameters"]["AlbumId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The album. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *       "title": "Selected Ambient Works 85-92",
                     *       "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *       "albumArtistName": "Aphex Twin",
                     *       "year": 1992,
                     *       "trackCount": 13,
                     *       "durationMs": 4201000,
                     *       "addedAt": "2026-10-01T09:15:00Z",
                     *       "hasCover": true
                     *     }
                     */
                    "application/json": components["schemas"]["Album"];
                };
            };
            304: components["responses"]["NotModified"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getAlbumCover: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Album UUIDv7. */
                albumId: components["parameters"]["AlbumId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Album cover bytes. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    "Cache-Control": components["headers"]["CacheControlArtistImage"];
                    "Content-Length": components["headers"]["ContentLength"];
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                    "image/png": string;
                    "image/webp": string;
                };
            };
            304: components["responses"]["NotModifiedMedia"];
            401: components["responses"]["Unauthorized"];
            /** @description Unknown album, or an album without a cached external cover. */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "error": {
                     *         "code": "not_found",
                     *         "message": "This album has no cached cover.",
                     *         "details": {
                     *           "resource": "album",
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *           "reason": "no_cover"
                     *         },
                     *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0f"
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["Error"];
                };
            };
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    enrichAlbum: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Album UUIDv7. */
                albumId: components["parameters"]["AlbumId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The cached album enrichment. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "source": "musicbrainz",
                     *       "musicbrainzId": "3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c",
                     *       "title": "Selected Ambient Works 85-92",
                     *       "artistCredit": "Aphex Twin",
                     *       "firstReleaseDate": "1992-02-12",
                     *       "primaryType": "Album",
                     *       "secondaryTypes": [],
                     *       "tags": [
                     *         "ambient",
                     *         "electronic"
                     *       ],
                     *       "fetchedAt": "2026-12-14T10:16:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["AlbumEnrichment"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    listArtists: {
        parameters: {
            query?: {
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
                cursor?: components["parameters"]["CursorParam"];
                /**
                 * @description Sort field; prefix with `-` for descending. `title` means the artist display name, because the frozen v1 sort vocabulary has no `name` value.
                 * @example title
                 */
                sort?: components["parameters"]["SortArtists"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page of artists. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "name": "Aphex Twin",
                     *           "sortName": "Aphex Twin",
                     *           "albumCount": 6,
                     *           "trackCount": 104,
                     *           "hasImage": true
                     *         },
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a32",
                     *           "name": "Autechre",
                     *           "sortName": "Autechre",
                     *           "albumCount": 4,
                     *           "trackCount": 61,
                     *           "hasImage": false
                     *         }
                     *       ],
                     *       "nextCursor": null,
                     *       "total": 214
                     *     }
                     */
                    "application/json": components["schemas"]["Paginated_artist"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getArtist: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Artist UUIDv7. */
                artistId: components["parameters"]["ArtistId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The artist. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *       "name": "Aphex Twin",
                     *       "sortName": "Aphex Twin",
                     *       "albumCount": 6,
                     *       "trackCount": 104,
                     *       "hasImage": true
                     *     }
                     */
                    "application/json": components["schemas"]["Artist"];
                };
            };
            304: components["responses"]["NotModified"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getRelatedArtists: {
        parameters: {
            query?: {
                /**
                 * @description Maximum related artists returned; `total` still counts every related artist.
                 * @example 4
                 */
                limit?: components["parameters"]["LimitRelatedArtists"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Artist UUIDv7. */
                artistId: components["parameters"]["ArtistId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Related artists in relevance order, at most `limit` items. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a32",
                     *           "name": "Autechre",
                     *           "sortName": "Autechre",
                     *           "albumCount": 4,
                     *           "trackCount": 61,
                     *           "hasImage": false
                     *         }
                     *       ],
                     *       "total": 3
                     *     }
                     */
                    "application/json": components["schemas"]["RelatedArtistList"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getArtistImage: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Artist UUIDv7. */
                artistId: components["parameters"]["ArtistId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Artist image bytes. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    "Cache-Control": components["headers"]["CacheControlArtistImage"];
                    "Content-Length": components["headers"]["ContentLength"];
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                    "image/png": string;
                    "image/webp": string;
                };
            };
            304: components["responses"]["NotModifiedMedia"];
            401: components["responses"]["Unauthorized"];
            /** @description Unknown artist, or an artist without a cached image. */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "error": {
                     *         "code": "not_found",
                     *         "message": "This artist has no cached image.",
                     *         "details": {
                     *           "resource": "artist",
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "reason": "no_image"
                     *         },
                     *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0f"
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["Error"];
                };
            };
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    enrichArtist: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Artist UUIDv7. */
                artistId: components["parameters"]["ArtistId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The cached artist enrichment. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "source": "musicbrainz",
                     *       "musicbrainzId": "f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f",
                     *       "name": "Aphex Twin",
                     *       "sortName": "Aphex Twin",
                     *       "type": "Person",
                     *       "area": "Cornwall",
                     *       "beginDate": "1971-08-18",
                     *       "endDate": null,
                     *       "disambiguation": null,
                     *       "tags": [
                     *         "ambient",
                     *         "electronic",
                     *         "idm"
                     *       ],
                     *       "fetchedAt": "2026-12-14T10:15:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["ArtistEnrichment"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    listGenres: {
        parameters: {
            query?: {
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
                cursor?: components["parameters"]["CursorParam"];
                /**
                 * @description Sort by genre display name; prefix with `-` for descending.
                 * @example title
                 */
                sort?: components["parameters"]["SortGenres"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page of genres. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *           "slug": "ambient",
                     *           "name": "Ambient",
                     *           "trackCount": 214
                     *         },
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a42",
                     *           "slug": "drum-and-bass",
                     *           "name": "Drum & Bass",
                     *           "trackCount": 389
                     *         }
                     *       ],
                     *       "nextCursor": null
                     *     }
                     */
                    "application/json": components["schemas"]["Paginated_genre"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    patchGenre: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Genre UUIDv7. */
                genreId: components["parameters"]["GenreId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "name": "Drum and Bass"
                 *     }
                 */
                "application/json": components["schemas"]["GenrePatch"];
            };
        };
        responses: {
            /** @description Updated genre. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a42",
                     *       "slug": "drum-and-bass",
                     *       "name": "Drum and Bass",
                     *       "trackCount": 389
                     *     }
                     */
                    "application/json": components["schemas"]["Genre"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    startSoulseekSearch: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "query": "Aphex Twin - Xtal"
                 *     }
                 */
                "application/json": components["schemas"]["SoulseekSearchRequest"];
            };
        };
        responses: {
            /** @description Search accepted; poll the search resource for results. */
            202: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Retry-After": components["headers"]["RetryAfterOptional"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "searchId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71",
                     *       "query": "Aphex Twin - Xtal",
                     *       "state": "running",
                     *       "results": [],
                     *       "truncated": false
                     *     }
                     */
                    "application/json": components["schemas"]["SoulseekSearch"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    getSoulseekSearch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Search id returned by `POST /soulseek/searches`.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71
                 */
                searchId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Current search state and normalised results. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "searchId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71",
                     *       "query": "Aphex Twin - Xtal",
                     *       "state": "complete",
                     *       "results": [
                     *         {
                     *           "id": "6f1c9a0b2d3e4f5061728394a5b6c7d8",
                     *           "username": "peer_one",
                     *           "filename": "01 Xtal.flac",
                     *           "folder": "Music\\Aphex Twin\\Selected Ambient Works 85-92",
                     *           "format": "flac",
                     *           "sizeBytes": 30015488,
                     *           "bitrateKbps": 812,
                     *           "durationMs": 293000,
                     *           "sampleRateHz": 44100,
                     *           "bitDepth": 16,
                     *           "lossless": true,
                     *           "freeUploadSlot": true,
                     *           "queueLength": 0,
                     *           "uploadSpeedBps": 1250000
                     *         }
                     *       ],
                     *       "truncated": false
                     *     }
                     */
                    "application/json": components["schemas"]["SoulseekSearch"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    listSoulseekDownloads: {
        parameters: {
            query?: {
                /**
                 * @description Maximum number of records to return (newest first).
                 * @example 50
                 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recent download records, newest first. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": []
                     *     }
                     */
                    "application/json": components["schemas"]["SoulseekDownloadList"];
                };
            };
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    createSoulseekDownload: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "searchId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71",
                 *       "resultId": "6f1c9a0b2d3e4f5061728394a5b6c7d8"
                 *     }
                 */
                "application/json": components["schemas"]["SoulseekDownloadRequest"];
            };
        };
        responses: {
            /** @description Download queued; poll the download record for progress. */
            202: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Retry-After": components["headers"]["RetryAfterOptional"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "downloadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72",
                     *       "status": "queued",
                     *       "progress": 0,
                     *       "searchId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71",
                     *       "resultId": "6f1c9a0b2d3e4f5061728394a5b6c7d8",
                     *       "username": "peer_one",
                     *       "filename": "01 Xtal.flac",
                     *       "folder": "Music\\Aphex Twin\\Selected Ambient Works 85-92",
                     *       "format": "flac",
                     *       "sizeBytes": 30015488,
                     *       "bytesTransferred": 0,
                     *       "bitrateKbps": 812,
                     *       "durationMs": 293000,
                     *       "sampleRateHz": 44100,
                     *       "bitDepth": 16,
                     *       "lossless": true,
                     *       "warnings": [],
                     *       "error": null,
                     *       "trackId": null,
                     *       "alreadyInLibrary": false,
                     *       "createdAt": "2026-12-31T10:00:00Z",
                     *       "finishedAt": null
                     *     }
                     */
                    "application/json": components["schemas"]["SoulseekDownload"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    getSoulseekDownload: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Download record id.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72
                 */
                downloadId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The download record. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SoulseekDownload"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    confirmSoulseekDownload: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Download record id.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72
                 */
                downloadId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Confirmation accepted; the import pipeline was enqueued. */
            202: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Retry-After": components["headers"]["RetryAfterOptional"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SoulseekDownload"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    cancelSoulseekDownload: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Download record id.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72
                 */
                downloadId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The cancelled download record. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SoulseekDownload"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    retrySoulseekDownload: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /**
                 * @description Download record id.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72
                 */
                downloadId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Retry queued; poll the record for progress. */
            202: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Retry-After": components["headers"]["RetryAfterOptional"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SoulseekDownload"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    initUpload: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Client-generated UUIDv7 identifying the logical create operation. Retained 24 hours; replaying the same key with the same body returns the original response with `Idempotent-Replay: true`. Reusing a key with a different body returns 409 `conflict`.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ad0
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "filename": "01 Xtal.flac",
                 *       "sizeBytes": 30015488,
                 *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
                 *       "contentType": "audio/flac",
                 *       "albumHint": {
                 *         "album": "Selected Ambient Works 85-92",
                 *         "albumArtist": "Aphex Twin",
                 *         "year": 1992
                 *       }
                 *     }
                 */
                "application/json": components["schemas"]["UploadInit"];
            };
        };
        responses: {
            /** @description Upload session created, or the original session replayed. */
            201: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Idempotent-Replay": components["headers"]["IdempotentReplay"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "uploadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81",
                     *       "status": "open",
                     *       "chunkSizeBytes": 8388608,
                     *       "chunkCount": 4,
                     *       "receivedBytes": 0,
                     *       "receivedChunks": [],
                     *       "alreadyExists": false,
                     *       "existingTrackId": null,
                     *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
                     *       "createdAt": "2026-12-05T10:21:00Z",
                     *       "expiresAt": "2026-12-07T10:21:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["UploadSession"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            409: components["responses"]["Conflict"];
            413: components["responses"]["PayloadTooLarge"];
            415: components["responses"]["UnsupportedCodec"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getUpload: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Upload session UUIDv7. */
                uploadId: components["parameters"]["UploadId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Current session state. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "uploadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81",
                     *       "status": "open",
                     *       "chunkSizeBytes": 8388608,
                     *       "chunkCount": 4,
                     *       "receivedBytes": 25165824,
                     *       "receivedChunks": [
                     *         0,
                     *         1,
                     *         2
                     *       ],
                     *       "alreadyExists": false,
                     *       "existingTrackId": null,
                     *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
                     *       "createdAt": "2026-12-05T10:21:00Z",
                     *       "expiresAt": "2026-12-07T10:21:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["UploadSession"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    cancelUpload: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Upload session UUIDv7. */
                uploadId: components["parameters"]["UploadId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cancelled (idempotent). No body. */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    uploadChunk: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Byte window of this chunk within the whole file, `bytes <start>-<end>/<total>`. `start` must equal `index * chunkSizeBytes` and `total` must equal the declared `sizeBytes`.
                 * @example bytes 0-8388607/30015488
                 */
                "Content-Range": components["parameters"]["UploadContentRange"];
            };
            path: {
                /** @description Upload session UUIDv7. */
                uploadId: components["parameters"]["UploadId"];
                /**
                 * @description Zero-based chunk index, `0 <= index < chunkCount`.
                 * @example 0
                 */
                index: components["parameters"]["ChunkIndex"];
            };
            cookie?: never;
        };
        /** @description Raw chunk bytes, at most `chunkSizeBytes` (8 MiB) except the last chunk. */
        requestBody: {
            content: {
                "application/octet-stream": string;
            };
        };
        responses: {
            /** @description Chunk stored (or already stored with identical bytes). No body. */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "X-Upload-Received-Bytes": components["headers"]["UploadReceivedBytes"];
                    "X-Upload-Next-Index": components["headers"]["UploadNextIndex"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            /** @description Chunk already stored with different bytes, or session not open. */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "error": {
                     *         "code": "conflict",
                     *         "message": "Chunk 2 is already stored with different content.",
                     *         "details": {
                     *           "reason": "chunk_already_stored",
                     *           "index": 2
                     *         },
                     *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0c"
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["Error"];
                };
            };
            413: components["responses"]["PayloadTooLarge"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    completeUpload: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Client-generated UUIDv7 identifying the logical create operation. Retained 24 hours; replaying the same key with the same body returns the original response with `Idempotent-Replay: true`. Reusing a key with a different body returns 409 `conflict`.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ad0
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path: {
                /** @description Upload session UUIDv7. */
                uploadId: components["parameters"]["UploadId"];
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                /**
                 * @example {
                 *       "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7"
                 *     }
                 */
                "application/json": components["schemas"]["CompleteUploadRequest"];
            };
        };
        responses: {
            /** @description Import job accepted for processing. */
            202: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Retry-After": components["headers"]["RetryAfter"];
                    "Idempotent-Replay": components["headers"]["IdempotentReplay"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "importId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a91",
                     *       "uploadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81",
                     *       "status": "queued",
                     *       "progress": 0,
                     *       "trackId": null,
                     *       "warnings": [],
                     *       "error": null,
                     *       "createdAt": "2026-12-05T10:24:00Z",
                     *       "startedAt": null,
                     *       "finishedAt": null
                     *     }
                     */
                    "application/json": components["schemas"]["ImportJob"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            /** @description Duplicate content, or the session is already completed. */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getImport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Import job UUIDv7. */
                importId: components["parameters"]["ImportId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Import state. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Retry-After": components["headers"]["RetryAfterOptional"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "importId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a91",
                     *       "uploadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81",
                     *       "status": "succeeded",
                     *       "progress": 100,
                     *       "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *       "warnings": [
                     *         {
                     *           "code": "year_missing",
                     *           "message": "No release year was found in the tags; the album year is unknown."
                     *         }
                     *       ],
                     *       "error": null,
                     *       "createdAt": "2026-12-05T10:24:00Z",
                     *       "startedAt": "2026-12-05T10:24:02Z",
                     *       "finishedAt": "2026-12-05T10:24:07Z"
                     *     }
                     */
                    "application/json": components["schemas"]["ImportJob"];
                };
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    listImports: {
        parameters: {
            query: {
                /**
                 * @description Import job UUIDv7s, comma-separated (`?ids=<id>,<id>`). One to 100, no duplicates; a request that breaks either rule is 400 `invalid_request` with `details.fields`.
                 * @example [
                 *       "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a91",
                 *       "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a92"
                 *     ]
                 */
                ids: components["parameters"]["ImportIds"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The requested import states that exist, in request order. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Retry-After": components["headers"]["RetryAfterOptional"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "importId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a91",
                     *           "uploadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81",
                     *           "status": "queued",
                     *           "progress": 0,
                     *           "trackId": null,
                     *           "warnings": [],
                     *           "error": null,
                     *           "createdAt": "2026-12-05T10:24:00Z",
                     *           "startedAt": null,
                     *           "finishedAt": null
                     *         },
                     *         {
                     *           "importId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a92",
                     *           "uploadId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a82",
                     *           "status": "succeeded",
                     *           "progress": 100,
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *           "warnings": [],
                     *           "error": null,
                     *           "createdAt": "2026-12-05T10:23:00Z",
                     *           "startedAt": "2026-12-05T10:23:02Z",
                     *           "finishedAt": "2026-12-05T10:23:07Z"
                     *         }
                     *       ]
                     *     }
                     */
                    "application/json": components["schemas"]["ImportJobList"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    createImport: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Optional but recommended on creating POSTs and on PATCH/DELETE retries; where the operation is naturally idempotent (uploads by index, item reorder) the server tolerates missing keys. Retained 24 hours.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ad1
                 */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKeyOptional"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "multipart/form-data": {
                    /**
                     * Format: binary
                     * @description Audio file to import.
                     */
                    file: string;
                    /** @description Optional pre-computed digest, for duplicate detection and verification. */
                    sha256?: string;
                    /** @description Free-text album name hint used when tags lack one. */
                    albumHint?: string;
                };
            };
        };
        responses: {
            /** @description Import job accepted. */
            202: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Retry-After": components["headers"]["RetryAfter"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "importId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a92",
                     *       "uploadId": null,
                     *       "status": "queued",
                     *       "progress": 0,
                     *       "trackId": null,
                     *       "warnings": [],
                     *       "error": null,
                     *       "createdAt": "2026-12-05T10:26:00Z",
                     *       "startedAt": null,
                     *       "finishedAt": null
                     *     }
                     */
                    "application/json": components["schemas"]["ImportJob"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            409: components["responses"]["DuplicateTrack"];
            413: components["responses"]["PayloadTooLarge"];
            415: components["responses"]["UnsupportedCodec"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    listPlaylists: {
        parameters: {
            query?: {
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
                cursor?: components["parameters"]["CursorParam"];
                /**
                 * @description Sort by name (`title`) or creation time (`addedAt`); prefix with `-` for descending.
                 * @example -addedAt
                 */
                sort?: components["parameters"]["SortPlaylists"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page of playlists. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *           "name": "Late night",
                     *           "description": "Slow, quiet, after midnight.",
                     *           "isSmart": false,
                     *           "rules": null,
                     *           "itemCount": 42,
                     *           "durationMs": 11284000,
                     *           "coverTrackIds": [
                     *             "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11"
                     *           ],
                     *           "createdAt": "2026-11-02T21:10:00Z",
                     *           "updatedAt": "2026-11-20T23:04:00Z"
                     *         },
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a52",
                     *           "name": "90s electronica",
                     *           "description": null,
                     *           "isSmart": true,
                     *           "rules": {
                     *             "all": [
                     *               {
                     *                 "field": "year",
                     *                 "op": "gte",
                     *                 "value": 1990
                     *               },
                     *               {
                     *                 "field": "year",
                     *                 "op": "lt",
                     *                 "value": 2000
                     *               },
                     *               {
                     *                 "field": "genre",
                     *                 "op": "eq",
                     *                 "value": "ambient"
                     *               }
                     *             ]
                     *           },
                     *           "itemCount": 118,
                     *           "durationMs": 30264000,
                     *           "coverTrackIds": [],
                     *           "createdAt": "2026-11-02T21:12:00Z",
                     *           "updatedAt": "2026-12-01T08:00:00Z"
                     *         }
                     *       ],
                     *       "nextCursor": null,
                     *       "total": 9
                     *     }
                     */
                    "application/json": components["schemas"]["Paginated_playlist"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    createPlaylist: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Client-generated UUIDv7 identifying the logical create operation. Retained 24 hours; replaying the same key with the same body returns the original response with `Idempotent-Replay: true`. Reusing a key with a different body returns 409 `conflict`.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ad0
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "name": "Late night",
                 *       "description": "Slow, quiet, after midnight.",
                 *       "isSmart": false
                 *     }
                 */
                "application/json": components["schemas"]["PlaylistCreate"];
            };
        };
        responses: {
            /** @description Playlist created. */
            201: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Idempotent-Replay": components["headers"]["IdempotentReplay"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *       "name": "Late night",
                     *       "description": "Slow, quiet, after midnight.",
                     *       "isSmart": false,
                     *       "rules": null,
                     *       "itemCount": 0,
                     *       "durationMs": 0,
                     *       "coverTrackIds": [],
                     *       "createdAt": "2026-12-05T10:30:00Z",
                     *       "updatedAt": "2026-12-05T10:30:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["Playlist"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getPlaylist: {
        parameters: {
            query?: never;
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Playlist UUIDv7. */
                playlistId: components["parameters"]["PlaylistId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The playlist. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *       "name": "Late night",
                     *       "description": "Slow, quiet, after midnight.",
                     *       "isSmart": false,
                     *       "rules": null,
                     *       "itemCount": 42,
                     *       "durationMs": 11284000,
                     *       "coverTrackIds": [
                     *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11"
                     *       ],
                     *       "createdAt": "2026-11-02T21:10:00Z",
                     *       "updatedAt": "2026-11-20T23:04:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["Playlist"];
                };
            };
            304: components["responses"]["NotModified"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    deletePlaylist: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Playlist UUIDv7. */
                playlistId: components["parameters"]["PlaylistId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. No body. */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    patchPlaylist: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Playlist UUIDv7. */
                playlistId: components["parameters"]["PlaylistId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "name": "Late night (v2)",
                 *       "description": "Slower than before."
                 *     }
                 */
                "application/json": components["schemas"]["PlaylistPatch"];
            };
        };
        responses: {
            /** @description Updated playlist. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *       "name": "Late night (v2)",
                     *       "description": "Slower than before.",
                     *       "isSmart": false,
                     *       "rules": null,
                     *       "itemCount": 42,
                     *       "durationMs": 11284000,
                     *       "coverTrackIds": [
                     *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11"
                     *       ],
                     *       "createdAt": "2026-11-02T21:10:00Z",
                     *       "updatedAt": "2026-12-05T10:32:00Z"
                     *     }
                     */
                    "application/json": components["schemas"]["Playlist"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    listPlaylistItems: {
        parameters: {
            query?: {
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
                cursor?: components["parameters"]["CursorParam"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /** @description Playlist UUIDv7. */
                playlistId: components["parameters"]["PlaylistId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page of items. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a61",
                     *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *           "position": 0,
                     *           "addedAt": "2026-11-02T21:13:00Z",
                     *           "track": {
                     *             "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *             "title": "Xtal",
                     *             "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *             "albumTitle": "Selected Ambient Works 85-92",
                     *             "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *             "albumArtistName": "Aphex Twin",
                     *             "artists": [
                     *               {
                     *                 "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *                 "name": "Aphex Twin"
                     *               }
                     *             ],
                     *             "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *             "genreSlug": "ambient",
                     *             "genreName": "Ambient",
                     *             "trackNo": 1,
                     *             "discNo": 1,
                     *             "year": 1992,
                     *             "durationMs": 293000,
                     *             "codec": "flac",
                     *             "container": "flac",
                     *             "bitrateKbps": 812,
                     *             "bitrateMode": "lossless",
                     *             "sampleRateHz": 44100,
                     *             "channels": 2,
                     *             "fileSizeBytes": 30015488,
                     *             "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
                     *             "metadataConfidence": "high",
                     *             "playCount": 14,
                     *             "lastPlayedAt": "2026-12-01T20:11:03Z",
                     *             "addedAt": "2026-10-01T09:15:00Z",
                     *             "updatedAt": "2026-10-01T09:15:00Z",
                     *             "hasCover": true
                     *           }
                     *         },
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a62",
                     *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12",
                     *           "position": 1,
                     *           "addedAt": "2026-11-02T21:13:05Z",
                     *           "track": {
                     *             "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12",
                     *             "title": "Ageispolis",
                     *             "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *             "albumTitle": "Selected Ambient Works 85-92",
                     *             "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *             "albumArtistName": "Aphex Twin",
                     *             "artists": [
                     *               {
                     *                 "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *                 "name": "Aphex Twin"
                     *               }
                     *             ],
                     *             "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *             "genreSlug": "ambient",
                     *             "genreName": "Ambient",
                     *             "trackNo": 2,
                     *             "discNo": 1,
                     *             "year": 1992,
                     *             "durationMs": 340000,
                     *             "codec": "flac",
                     *             "container": "flac",
                     *             "bitrateKbps": 798,
                     *             "bitrateMode": "lossless",
                     *             "sampleRateHz": 44100,
                     *             "channels": 2,
                     *             "fileSizeBytes": 34172928,
                     *             "sha256": "9b1f4c0d7a2e5b8c3d6f1a0e9c8b7a6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b",
                     *             "metadataConfidence": "high",
                     *             "playCount": 0,
                     *             "lastPlayedAt": null,
                     *             "addedAt": "2026-10-01T09:15:00Z",
                     *             "updatedAt": "2026-10-01T09:15:00Z",
                     *             "hasCover": true
                     *           }
                     *         }
                     *       ],
                     *       "nextCursor": null
                     *     }
                     */
                    "application/json": components["schemas"]["Paginated_playlistItem"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    addPlaylistItems: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Client-generated UUIDv7 identifying the logical create operation. Retained 24 hours; replaying the same key with the same body returns the original response with `Idempotent-Replay: true`. Reusing a key with a different body returns 409 `conflict`.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ad0
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path: {
                /** @description Playlist UUIDv7. */
                playlistId: components["parameters"]["PlaylistId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "trackIds": [
                 *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12",
                 *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a13"
                 *       ],
                 *       "position": 0
                 *     }
                 */
                "application/json": components["schemas"]["PlaylistItemsAdd"];
            };
        };
        responses: {
            /** @description Items appended. */
            201: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Idempotent-Replay": components["headers"]["IdempotentReplay"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *       "itemCount": 3,
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a63",
                     *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12",
                     *           "position": 0,
                     *           "addedAt": "2026-12-05T10:34:00Z",
                     *           "track": null
                     *         },
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a64",
                     *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a13",
                     *           "position": 1,
                     *           "addedAt": "2026-12-05T10:34:00Z",
                     *           "track": null
                     *         }
                     *       ]
                     *     }
                     */
                    "application/json": components["schemas"]["PlaylistItemMutation"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    replacePlaylistItems: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Playlist UUIDv7. */
                playlistId: components["parameters"]["PlaylistId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "itemIds": [
                 *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a62",
                 *         "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a61"
                 *       ]
                 *     }
                 */
                "application/json": components["schemas"]["PlaylistItemsReplace"];
            };
        };
        responses: {
            /** @description Reordered; positions are zero-based and contiguous. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *       "itemCount": 42,
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a62",
                     *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12",
                     *           "position": 0,
                     *           "addedAt": "2026-11-02T21:13:05Z",
                     *           "track": null
                     *         },
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a61",
                     *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *           "position": 1,
                     *           "addedAt": "2026-11-02T21:13:00Z",
                     *           "track": null
                     *         }
                     *       ]
                     *     }
                     */
                    "application/json": components["schemas"]["PlaylistItemMutation"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    removePlaylistItem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Playlist UUIDv7. */
                playlistId: components["parameters"]["PlaylistId"];
                /** @description Playlist item UUIDv7 (not a track id). */
                itemId: components["parameters"]["PlaylistItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Removed (idempotent). No body. */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    replayPlaylistMutations: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description Client-generated UUIDv7 identifying the logical create operation. Retained 24 hours; replaying the same key with the same body returns the original response with `Idempotent-Replay: true`. Reusing a key with a different body returns 409 `conflict`.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ad0
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "operations": [
                 *         {
                 *           "type": "create_playlist",
                 *           "clientId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1b01",
                 *           "playlist": {
                 *             "name": "Late night"
                 *           }
                 *         },
                 *         {
                 *           "type": "add_items",
                 *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1b01",
                 *           "trackIds": [
                 *             "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                 *             "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12"
                 *           ]
                 *         }
                 *       ]
                 *     }
                 */
                "application/json": components["schemas"]["PlaylistMutationReplay"];
            };
        };
        responses: {
            /** @description Batch applied, or the original response replayed for this key. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    "Idempotent-Replay": components["headers"]["IdempotentReplay"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "appliedCount": 2,
                     *       "results": [
                     *         {
                     *           "index": 0,
                     *           "type": "create_playlist",
                     *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *           "clientId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1b01",
                     *           "itemCount": 0,
                     *           "items": []
                     *         },
                     *         {
                     *           "index": 1,
                     *           "type": "add_items",
                     *           "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *           "clientId": null,
                     *           "itemCount": 2,
                     *           "items": [
                     *             {
                     *               "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a61",
                     *               "playlistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a51",
                     *               "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *               "position": 0,
                     *               "addedAt": "2026-12-05T10:34:00Z",
                     *               "track": null
                     *             }
                     *           ]
                     *         }
                     *       ]
                     *     }
                     */
                    "application/json": components["schemas"]["PlaylistMutationReplayResult"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    listCollections: {
        parameters: {
            query?: {
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
                cursor?: components["parameters"]["CursorParam"];
                /**
                 * @description Sort by name (`title`) or creation time (`addedAt`); prefix with `-` for descending. Built-in collections keep their seeded `createdAt`, so `addedAt` is stable for them.
                 * @example title
                 */
                sort?: components["parameters"]["SortCollections"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page of collections. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71",
                     *           "slug": "recently-added",
                     *           "name": "Recently added",
                     *           "description": "Everything added in the last 30 days.",
                     *           "isSmart": true,
                     *           "isBuiltIn": true,
                     *           "rules": {
                     *             "all": [
                     *               {
                     *                 "field": "addedAt",
                     *                 "op": "withinDays",
                     *                 "value": 30
                     *               }
                     *             ]
                     *           },
                     *           "trackCount": 41,
                     *           "coverTrackIds": [],
                     *           "createdAt": "2026-01-04T08:00:00Z",
                     *           "updatedAt": "2026-01-04T08:00:00Z"
                     *         },
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72",
                     *           "slug": "never-played",
                     *           "name": "Never played",
                     *           "description": "Indexed tracks with no recorded play event.",
                     *           "isSmart": true,
                     *           "isBuiltIn": true,
                     *           "rules": {
                     *             "all": [
                     *               {
                     *                 "field": "playCount",
                     *                 "op": "eq",
                     *                 "value": 0
                     *               }
                     *             ]
                     *           },
                     *           "trackCount": 1204,
                     *           "coverTrackIds": [],
                     *           "createdAt": "2026-01-04T08:00:00Z",
                     *           "updatedAt": "2026-01-04T08:00:00Z"
                     *         }
                     *       ],
                     *       "nextCursor": null
                     *     }
                     */
                    "application/json": components["schemas"]["Paginated_collection"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    listCollectionTracks: {
        parameters: {
            query?: {
                /**
                 * @description Page size. Values above 200 are rejected with `validation_failed`.
                 * @example 50
                 */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
                cursor?: components["parameters"]["CursorParam"];
                /**
                 * @description Sort field; prefix with `-` for descending. Ties are broken by id so cursors are stable. Null values sort last in ascending order.
                 * @example -addedAt
                 */
                sort?: components["parameters"]["SortTracks"];
                /** @description Only tracks in this canonical genre. */
                genreId?: components["parameters"]["FilterGenreId"];
                /**
                 * @description Exact release year.
                 * @example 1992
                 */
                year?: components["parameters"]["FilterYear"];
            };
            header?: {
                /**
                 * @description Weak ETag from a previous response. A match returns 304 with no body, which is the cheapest way to revalidate a cached list or detail.
                 * @example W/"7f3c9a21b84d0e5f"
                 */
                "If-None-Match"?: components["parameters"]["IfNoneMatch"];
            };
            path: {
                /**
                 * @description Collection UUIDv7, or a built-in `slug` for seeded collections.
                 * @example recently-added
                 */
                collectionId: components["parameters"]["CollectionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page of matching tracks. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a13",
                     *           "title": "Ptolemy",
                     *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *           "albumTitle": "Selected Ambient Works 85-92",
                     *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "albumArtistName": "Aphex Twin",
                     *           "artists": [
                     *             {
                     *               "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *               "name": "Aphex Twin"
                     *             }
                     *           ],
                     *           "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *           "genreSlug": "ambient",
                     *           "genreName": "Ambient",
                     *           "trackNo": 3,
                     *           "discNo": 1,
                     *           "year": 1992,
                     *           "durationMs": 403000,
                     *           "codec": "mp3",
                     *           "container": "mp3",
                     *           "bitrateKbps": 320,
                     *           "bitrateMode": "lossy",
                     *           "sampleRateHz": 44100,
                     *           "channels": 2,
                     *           "fileSizeBytes": 16128000,
                     *           "sha256": "7c2e9f1a4b8d3c6e0f5a2b9d8c7e6f1a4b3c2d9e8f7a6b5c4d3e2f1a0b9c8d7e",
                     *           "metadataConfidence": "low",
                     *           "playCount": 3,
                     *           "lastPlayedAt": "2026-11-30T19:02:00Z",
                     *           "addedAt": "2026-11-28T12:00:00Z",
                     *           "updatedAt": "2026-11-28T12:00:00Z",
                     *           "hasCover": true
                     *         }
                     *       ],
                     *       "nextCursor": null
                     *     }
                     */
                    "application/json": components["schemas"]["Paginated_track"];
                };
            };
            304: components["responses"]["NotModified"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    recordPlaybackEvent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "events": [
                 *         {
                 *           "eventId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ab1",
                 *           "deviceId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05",
                 *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                 *           "startedAt": "2026-12-05T09:58:12Z",
                 *           "msPlayed": 293000,
                 *           "completed": true,
                 *           "source": "desktop"
                 *         }
                 *       ]
                 *     }
                 */
                "application/json": components["schemas"]["PlaybackEventBatch"];
            };
        };
        responses: {
            /** @description Batch accepted; duplicates are ignored. */
            202: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "accepted": 1,
                     *       "duplicates": 0
                     *     }
                     */
                    "application/json": components["schemas"]["PlaybackEventResult"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    planLibraryOrganise: {
        parameters: {
            query?: {
                /**
                 * @description Maximum plan entries returned. The `summary` counters always describe the whole library; `truncated` marks a response that dropped entries.
                 * @example 100
                 */
                limit?: components["parameters"]["OrganiseLimit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The plan. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "generatedAt": "2026-12-10T09:12:00Z",
                     *       "summary": {
                     *         "tracks": 4312,
                     *         "moves": 128,
                     *         "unchanged": 4184,
                     *         "collisions": 3,
                     *         "blocked": 0
                     *       },
                     *       "truncated": false,
                     *       "entries": [
                     *         {
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "from": "inbox-import/01 Xtal.flac",
                     *           "to": "Aphex Twin/Selected Ambient Works 85-92/01 Xtal.flac",
                     *           "collision": null
                     *         },
                     *         {
                     *           "trackId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a32",
                     *           "from": "inbox-import/02 Tha.flac",
                     *           "to": "Aphex Twin/Selected Ambient Works 85-92/02 Tha (2).flac",
                     *           "collision": {
                     *             "kind": "case_insensitive",
                     *             "path": "Aphex Twin/selected ambient works 85-92/02 Tha.flac",
                     *             "suffix": 2
                     *           }
                     *         }
                     *       ]
                     *     }
                     */
                    "application/json": components["schemas"]["OrganisePlan"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    applyLibraryOrganise: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                /**
                 * @example {
                 *       "confirm": true
                 *     }
                 */
                "application/json": components["schemas"]["OrganiseApplyRequest"];
            };
        };
        responses: {
            /** @description The apply job was queued. */
            202: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "status": "queued",
                     *       "jobId": "0194d3f2-9b6d-7c3e-8f1a-2a4f5c8e1a31",
                     *       "queuedAt": "2026-12-10T09:13:02Z"
                     *     }
                     */
                    "application/json": components["schemas"]["OrganiseApplyAccepted"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
            503: components["responses"]["ServiceUnavailable"];
        };
    };
    startRadio: {
        parameters: {
            query: {
                /**
                 * @description Entity kind the seed id refers to.
                 * @example track
                 */
                seedType: "track" | "album" | "artist";
                /**
                 * @description Id of the seed track, album or artist.
                 * @example 0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11
                 */
                seedId: string;
                /**
                 * @description Maximum number of recommendations. Fewer are returned when the library or the play history cannot fill the list.
                 * @example 20
                 */
                limit?: components["parameters"]["LimitRecommendations"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Up to `limit` recommendations, seed excluded when it is a track. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "items": [
                     *         {
                     *           "track": {
                     *             "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a13",
                     *             "title": "Ptolemy",
                     *             "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *             "albumTitle": "Selected Ambient Works 85-92",
                     *             "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *             "albumArtistName": "Aphex Twin",
                     *             "artists": [
                     *               {
                     *                 "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *                 "name": "Aphex Twin"
                     *               }
                     *             ],
                     *             "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *             "genreSlug": "ambient",
                     *             "genreName": "Ambient",
                     *             "trackNo": 3,
                     *             "discNo": 1,
                     *             "year": 1992,
                     *             "durationMs": 403000,
                     *             "codec": "mp3",
                     *             "container": "mp3",
                     *             "bitrateKbps": 320,
                     *             "bitrateMode": "lossy",
                     *             "sampleRateHz": 44100,
                     *             "channels": 2,
                     *             "fileSizeBytes": 16128000,
                     *             "sha256": "7c2e9f1a4b8d3c6e0f5a2b9d8c7e6f1a4b3c2d9e8f7a6b5c4d3e2f1a0b9c8d7e",
                     *             "metadataConfidence": "high",
                     *             "playCount": 9,
                     *             "lastPlayedAt": "2026-12-01T20:11:03Z",
                     *             "addedAt": "2026-10-01T09:15:00Z",
                     *             "updatedAt": "2026-10-01T09:15:00Z",
                     *             "hasCover": true
                     *           },
                     *           "reason": "similar_to"
                     *         }
                     *       ]
                     *     }
                     */
                    "application/json": components["schemas"]["RecommendationList"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getForgottenFavourites: {
        parameters: {
            query?: {
                /**
                 * @description Maximum number of recommendations. Fewer are returned when the library or the play history cannot fill the list.
                 * @example 20
                 */
                limit?: components["parameters"]["LimitRecommendations"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Up to `limit` tracks, most-played first. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RecommendationList"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    getDiscoveryMix: {
        parameters: {
            query?: {
                /**
                 * @description Maximum number of recommendations. Fewer are returned when the library or the play history cannot fill the list.
                 * @example 20
                 */
                limit?: components["parameters"]["LimitRecommendations"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Up to `limit` never-played tracks. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    ETag: components["headers"]["ETag"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RecommendationList"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
    searchLibrary: {
        parameters: {
            query: {
                /**
                 * @description Search text, matched against track title, artist and album names.
                 * @example aphex
                 */
                q: string;
                /** @description Restrict result groups; defaults to all three. */
                types?: ("tracks" | "albums" | "artists")[];
                /**
                 * @description Maximum results per result group (tracks, albums, artists).
                 * @example 10
                 */
                limit?: components["parameters"]["LimitSearch"];
                /** @description Opaque cursor from the previous page's `nextCursor`. Operators are opaque and single-use per query: combining a cursor with a different `sort` or filter set returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`). */
                cursor?: components["parameters"]["CursorParam"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Grouped results; each group is capped by `limit`. A group absent from `types` comes back as an empty array. */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "query": "aphex",
                     *       "nextCursors": {
                     *         "tracks": "eyJrIjowLjM0NTY3OCwiaWQiOiIwMTk0ZDNmMi04ZjFhLTdjM2UtOWI2ZC0yYTRmNWM4ZTFhMTEiLCJxIjoiNGRiYTNhOTk3MWM4MTFkMSJ9",
                     *         "albums": null,
                     *         "artists": null
                     *       },
                     *       "tracks": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11",
                     *           "title": "Xtal",
                     *           "albumId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21",
                     *           "albumTitle": "Selected Ambient Works 85-92",
                     *           "albumArtistId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "albumArtistName": "Aphex Twin",
                     *           "artists": [
                     *             {
                     *               "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *               "name": "Aphex Twin"
                     *             }
                     *           ],
                     *           "genreId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41",
                     *           "genreSlug": "ambient",
                     *           "genreName": "Ambient",
                     *           "trackNo": 1,
                     *           "discNo": 1,
                     *           "year": 1992,
                     *           "durationMs": 293000,
                     *           "codec": "flac",
                     *           "container": "flac",
                     *           "bitrateKbps": 812,
                     *           "bitrateMode": "lossless",
                     *           "sampleRateHz": 44100,
                     *           "channels": 2,
                     *           "fileSizeBytes": 30015488,
                     *           "sha256": "4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7",
                     *           "metadataConfidence": "high",
                     *           "playCount": 14,
                     *           "lastPlayedAt": "2026-12-01T20:11:03Z",
                     *           "addedAt": "2026-10-01T09:15:00Z",
                     *           "updatedAt": "2026-10-01T09:15:00Z",
                     *           "hasCover": true
                     *         }
                     *       ],
                     *       "albums": [],
                     *       "artists": [
                     *         {
                     *           "id": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31",
                     *           "name": "Aphex Twin",
                     *           "sortName": "Aphex Twin",
                     *           "albumCount": 6,
                     *           "trackCount": 104,
                     *           "hasImage": true
                     *         }
                     *       ]
                     *     }
                     */
                    "application/json": components["schemas"]["SearchResults"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /** @description This server does not implement search (a v1 build older than M3). The `search` capability is absent or `features.search` is false. */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "error": {
                     *         "code": "not_found",
                     *         "message": "Search is not available on this server.",
                     *         "details": {
                     *           "reason": "search_not_implemented",
                     *           "milestone": "M3"
                     *         },
                     *         "requestId": "0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0f"
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["Error"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["InternalError"];
        };
    };
}

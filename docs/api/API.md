# BerryDisco HTTP API v1

Status: **normative contract, frozen for v1**. [`openapi.yaml`](./openapi.yaml) is the
machine-readable source; this document explains intent, conventions and client obligations.
When they disagree, one of them is a bug and both change in the same pull request.
## 1. Purpose and audience

This is the contract from which the desktop client is generated (Electron/TypeScript) and the
specification the Fastify server implements. It tells a client engineer
what to send, what can fail and what is safe to retry, and a server engineer the exact status
codes, headers and transitions. BerryDisco is single-user and self-hosted but routinely exposed
through a reverse proxy: "single-user" means one account behind strong authentication.
## 2. Base URL and environments

| Environment | Base URL | Notes |
| --- | --- | --- |
| Local development | `http://localhost:8080/api/v1` | No TLS; loopback or trusted LAN only. |
| Self-hosted | `https://{host}/api/v1` | TLS terminated by Caddy/Traefik; the API speaks HTTP on `:8080`. |

JSON is the only body format except binary chunks (`application/octet-stream`), multipart
imports and media bytes. A client stores one base URL per configured server.
## 3. Authentication
### 3.1 Tokens

| Token | Format | Lifetime | Storage | Rotation |
| --- | --- | --- | --- | --- |
| Access | HS256 JWT, `aud: berrydisco-client` | 900 s | Client memory only | Reissued by refresh |
| Refresh | 32 random bytes, base64url, opaque | 2592000 s (30 days) | Platform keystore | Rotated on every use |

Send the access token as `Authorization: Bearer <accessToken>` everywhere except `GET /health`,
`POST /auth/login` and `POST /auth/refresh`. Refresh tokens are stored server-side as SHA-256
hashes, bound to a client-generated `deviceId`; presenting a rotated token revokes the whole
token family (theft detection).
### 3.2 Login

`POST /auth/login` with `{email, password, deviceId?, deviceName?, platform?}` returns
`AuthTokens`. Every failure returns 401 `invalid_credentials`, whether or not the account
exists: no enumeration signal, no signup, no password reset endpoint. Five failed attempts per
15 minutes per IP plus account are allowed before 429 `rate_limited`.
### 3.3 Refresh rotation and uniform failure

`POST /auth/refresh` with `{refreshToken}` invalidates the presented token and returns a new
pair. It is deliberately **not idempotent**: retrying with the old token is indistinguishable
from replaying a stolen token and is treated as reuse. Every refresh failure - unknown, expired,
revoked or reused - returns 401 `invalid_grant` with no distinguishing detail, so a caller can
never tell whether detection fired. Reuse revokes the token family; a client signed out remotely
(for example by `logout` with `allDevices: true`) learns it on its next refresh through the same
code. Client rule: **any 401 from refresh wipes local tokens and shows the login screen.**
### 3.4 Logout and current user

`POST /auth/logout` with `{refreshToken?, allDevices?}` returns 204; `allDevices: true` revokes
every refresh token of the account, while access tokens stay valid until they expire (at most
900 s). `GET /auth/me` returns the account and is a cheap token-validity probe after a restart.
### 3.5 Login, rotation and reuse detection

```mermaid
sequenceDiagram
  autonumber
  participant C as Legit client
  participant A as API
  participant X as Attacker with R1
  C->>A: POST /auth/login {email, password, deviceId}
  A-->>C: 200 {accessToken (900 s), refreshToken R1 (30 d)}
  C->>A: POST /auth/refresh {refreshToken: R1}
  A->>A: rotate R1 -> R2, mark R1 rotated
  A-->>C: 200 {accessToken, refreshToken R2}
  X->>A: POST /auth/refresh {refreshToken: R1}
  A->>A: reuse detected, revoke family
  A-->>X: 401 invalid_grant
  C->>A: POST /auth/refresh {refreshToken: R2}
  A-->>C: 401 invalid_grant
  Note over C: wipe tokens, login screen
```
### 3.6 Access-token expiry from the client's perspective

```mermaid
sequenceDiagram
  autonumber
  participant H as HTTP layer
  participant M as Refresh mutex
  participant A as API
  H->>A: GET /albums (Bearer expired)
  A-->>H: 401 token_expired
  H->>M: acquire single-flight refresh
  alt no refresh in flight
    M->>A: POST /auth/refresh {R}
    A-->>M: 200 {accessToken, R'}
    M->>M: persist R' atomically
  else another request is already refreshing
    M-->>H: wait for the in-flight result
  end
  M-->>H: new access token
  H->>A: retry the request exactly once
  A-->>H: 200
  Note over H: a second 401, or any refresh 401, wipes tokens and routes to login
```
## 4. Conventions
### 4.1 Values

| Kind | Rule | Example |
| --- | --- | --- |
| Identifiers | UUIDv7, always a JSON string | `0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11` |
| Timestamps | ISO-8601 UTC with `Z` | `2026-12-05T10:15:00Z` |
| Durations | Integer milliseconds, suffix `Ms` | `durationMs: 293000` |
| Sizes | Integer bytes | `sizeBytes`, `fileSizeBytes`, `maxUploadBytes` |
| Fields | camelCase ASCII; `null`, never `""`, for unknown text | `albumArtistName`, `lastPlayedAt` |
| Enumerations | Lowercase snake or kebab values | `lossless`, `drum-and-bass` |
### 4.2 Transport headers

| Header | Direction | Rule |
| --- | --- | --- |
| `Authorization` | Request | `Bearer <accessToken>` on every authenticated call. |
| `X-Request-Id` | Response | On every response; log it and show it in error reports. |
| `Content-Type` | Both | `application/json` except binary and multipart. |
| `Idempotency-Key` | Request | Creating POSTs; UUIDv7, retained 24 h. |
| `Idempotent-Replay` | Response | `true` when replayed from a stored key. |
| `Retry-After` | Response | Seconds, on 429, 503 and while an import is queued or running. |
| `Deprecation`, `Sunset` | Response | Only when an operation or field is deprecated (Section 12). |
### 4.3 Conditional requests and caching

List and detail GETs return a weak `ETag` such as `W/"7f3c9a21b84d0e5f"`; treat it as opaque and
send it in `If-None-Match`. A match returns 304 with no body and the same ETag. A write changes
the ETag, so staleness is detectable without polling.

| Resource | `Cache-Control` |
| --- | --- |
| `/auth/*` | `private, no-store` |
| List and detail JSON | revalidate with ETag; do not invent TTLs |
| Audio (`/stream`, `/download`) | `private, max-age=0, must-revalidate` |
| Cover art | `private, max-age=86400` |
| `/health`, `/health/ready` | `no-store` |
### 4.4 Idempotency

`Idempotency-Key` is required on `POST /uploads`, `POST /uploads/{id}/complete`,
`POST /playlists`, `POST /playlists/{id}/items` and `POST /playlists/mutations`, and recommended on `POST /imports`. The
server stores the key and original response for 24 hours: replaying the same key with the same
body returns the original response plus `Idempotent-Replay: true`, while reusing it with a
different body returns 409 `conflict` (`details.reason: idempotency_key_payload_mismatch`).
Naturally idempotent operations (chunk PUT by index, reorder, deletes) need no key. Never key or
retry `POST /auth/refresh`.
### 4.5 Validation and unknown fields

Unknown **response** fields, `details` keys and capability strings must be ignored; that is how
v1 stays additive. Unknown **request body** fields are rejected with 422 `validation_failed` so
client bugs surface early. Unknown query parameters are ignored, and unknown enum values in
responses must map to a local fallback (`unknown`), never crash the client.
## 5. Errors

Every error except 304 and 416 uses one envelope:

```json
{"error":{"code":"not_found","message":"The requested track does not exist.",
  "details":{"resource":"track","id":"0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1aff"},
  "requestId":"0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0a"}}
```

`code` is stable and machine-readable; `message` is human-facing and may change; `details` is
structured context, never a stack trace; `requestId` matches `X-Request-Id`.

| Code | HTTP | Meaning | Client action |
| --- | --- | --- | --- |
| `invalid_request` | 400 | Malformed or contradictory parameters (bad sort, cursor/query mismatch, wrong range window). | Fix; do not retry unchanged. |
| `validation_failed` | 422 | Schema validation failed; `details.fields` lists paths. | Show field errors. |
| `unauthorized` | 401 | Missing, malformed or revoked access token. | Refresh once, retry once. |
| `token_expired` | 401 | Access token past its 900 s lifetime. | Refresh, retry once. |
| `invalid_credentials` | 401 | Login failed; account existence not revealed. | Generic message, back off. |
| `invalid_grant` | 401 | Any refresh failure: unknown, expired, revoked or reused. | Wipe tokens, login. Never retry. |
| `forbidden` | 403 | Reserved; no v1 operation returns it in a single-user model. | Treat as a hard failure. |
| `not_found` | 404 | Resource absent, expired upload session, or endpoint not implemented by this server. | Drop from cache or hide feature. |
| `conflict` | 409 | Smart-playlist mutation, upload already completed, idempotency key body mismatch. | Re-read state, then retry if appropriate. |
| `duplicate_track` | 409 | Digest already indexed; `details.existingTrackId`. | Link the existing track. |
| `payload_too_large` | 413 | Exceeds `maxUploadBytes`, or a chunk exceeds 8 MiB. | Reject locally. |
| `unsupported_codec` | 415 | Codec outside `limits.allowedCodecs`. | Reject with an explanation. |
| `file_damaged` | — | Async import failure (`ImportJob.error.code`): unrecoverable corrupt or damaged audio; non-retryable (ADR-0025). | Do not retry; the upload row shows Damaged. |
| `rate_limited` | 429 | Limit exceeded. | Wait `Retry-After`, then back off exponentially. |
| `internal_error` | 500 | Unhandled server error. | Retry once with backoff; report `requestId`. |
| `service_unavailable` | 503 | Dependency down, shutting down, or not ready. | Retry after `Retry-After`. |
| `import_failed` | 422 | Synchronous import rejection on `POST /imports`; async failures use `ImportJob.error`. | Show the reason. |
| `method_not_allowed` | 405 | Method not declared for this resource; `Allow` names the declared ones. | Do not retry; treat as a client bug. |

A 416 carries no JSON body: it returns `Content-Range: bytes */<size>` so media players recover.
A 304 has no body either.

A known method a path does not declare answers `405` with the `method_not_allowed` envelope and an
`Allow` header naming the declared methods; an unknown method answers the same. `OPTIONS` on any
path answers `200` with that `Allow` header and no body — this is the automatic preflight answer,
with or without an `Origin` header, before authentication.
## 6. Pagination, sorting and filtering

Cursor pagination only. `?limit=` defaults to 50 and is capped at 200; `?cursor=` is an opaque
base64url token from `nextCursor`; never construct, decode or reuse it with a different sort or
filter set, which returns 400 `invalid_request` (`details.reason: cursor_query_mismatch`).

```json
{"items":[],"nextCursor":"eyJrIjoiMTk5MiIsImlkIjoiMDE5NGQzZjItOGYxYS03YzNlLTliNmQtMmE0ZjVjOGUxYTEyIiwicSI6ImVlYjc2YmUwOWQ5M2U1OTEifQ"}
```

`total` appears **only** on albums, artists and playlists, where counting is cheap. Tracks,
genres, collections and search omit it; use `GET /server/stats` for library totals and never
simulate a total by paginating.

Sorting is `?sort=field` or `?sort=-field` for descending; ties break on id, which keeps cursors
stable; nulls sort last ascending. The vocabulary is closed:

| Endpoint | Allowed values |
| --- | --- |
| `/tracks`, `/collections/{id}/tracks` | `title`, `artist`, `album`, `year`, `durationMs`, `playCount`, `addedAt` |
| `/albums` | `title`, `artist`, `year`, `addedAt` |
| `/artists`, `/genres` | `title` (display name) |
| `/playlists`, `/collections` | `title`, `addedAt` |

Filtering uses explicit query parameters, never a query language; all filters combine with AND.
Tracks accept `albumId`, `artistId`, `albumArtistId`, `genreId`, `codec`, `metadataConfidence`,
`year`, `fromYear`, `toYear`, `addedAfter`, `addedBefore`; albums accept `artistId`, `year`,
`addedAfter`. `metadataConfidence=low` backs the seeded "Needs review" collection.

`GET /search` is the one endpoint whose page is grouped: `limit` caps each group (1–50, default
10) and the response carries `nextCursors` with one token per requested group instead of a
single `nextCursor`. Send a token back as `cursor` **with `types` restricted to its group** —
`types=tracks&cursor=…` — because the cursor is a position in that group's ranking; combining it
with two groups is 400 `invalid_request`. Ranking is Postgres `tsvector` over title, album and
artist names, accent-folded with `unaccent`, plus `pg_trgm` similarity, so a misspelling or a
missing accent still matches; the score is not exposed, only the order, and ties break on id.
The response echoes the normalised query (NFKC, lower-cased, inner whitespace collapsed).
The tracks group scores a bounded candidate set (at most 500 rows per candidate branch for
the exact, title and album branches, and up to 1 000 rows for the artist branch), so a group
whose candidate set is exhausted returns `nextCursor: null` even when more rows in the library
would match. Retention inside each branch is deterministic: the exact branch ranks by
`ts_rank` (ties on id) within its lowest-id 2 000-row margin, and the trigram branches keep
by `(distance, id)` with any boundary tie completed by id, so a tie straddling a cap cannot
make membership depend on the plan. A row beyond the exact margin can still be cut before
scoring however high its `ts_rank` would have ranked.
## 7. Upload protocol
### 7.1 Two-step and resumable

1. `POST /uploads` with `{filename, sizeBytes, sha256?, contentType?, albumHint?}` returns 201
   with `uploadId`, `chunkSizeBytes` (8388608), `chunkCount`, `receivedBytes`, `alreadyExists`
   and `existingTrackId`. If `alreadyExists` is true, stop.
2. `PUT /uploads/{uploadId}/chunks/{index}` with raw bytes and
   `Content-Range: bytes <start>-<end>/<total>` returns 204. Repeating a stored index with
   identical bytes is a no-op; different bytes return 409.
3. `POST /uploads/{uploadId}/complete` (optional `{sha256}`) returns 202 with an `ImportJob`.
4. Poll `GET /imports/{importId}`; while `queued` or `running` it returns `Retry-After: 1`.
   A client that is importing several files at once polls them in one request instead:
   `GET /imports?ids=<id>,<id>` (up to 100) returns `{items: [ImportJob]}` in request order.
5. `DELETE /uploads/{uploadId}` cancels and discards staged chunks.

Resume after a crash or restart with `GET /uploads/{uploadId}` -> `receivedChunks`; upload only
the missing indexes. Sessions expire after 48 hours of inactivity (404 on later use).

An import that fails after completion ends with `ImportJob.status: failed` and
`ImportJob.error.code`. `file_damaged` means the audio is corrupt or damaged and could not be
repaired (ADR-0025); it is non-retryable and the upload list shows that row as Damaged. A
pre-decode check rejects an over-limit duration, sample rate (> 768 kHz) or channel count (> 8)
as non-retryable `import_failed` before ffmpeg runs. Infrastructure failures during validation or
repair (missing `ffmpeg`, spawn error, timeout, external signal kill, filesystem error) are
retryable `import_failed`, never `file_damaged`; a validation timeout or signal kill never starts
a repair.

```mermaid
stateDiagram-v2
  state "open (accepting chunks)" as Open
  state "cancelled" as Cancelled
  state "expired" as Expired
  state "completed (import queued)" as Completed
  state "duplicate (409)" as Duplicate
  [*] --> Open: POST /uploads -> 201
  Open --> Open: PUT chunk -> 204 (retry-safe)
  Open --> Completed: POST /complete -> 202
  Open --> Cancelled: DELETE /uploads/{id} -> 204
  Open --> Expired: 48 h idle
  Open --> Duplicate: sha256 already indexed -> 409
  Completed --> [*]: import job runs separately
```
### 7.2 Deduplication

`tracks.sha256` is unique and is the digest of the bytes currently on disk. A digest known at
init returns 201 with `alreadyExists: true` and no bytes are needed; a digest only known at
completion makes `complete` return 409 `duplicate_track` with `details.existingTrackId`. Both mean
"already in the library"; neither creates a second track.

A tag edit rewrites the file, so the track's digest changes. The previous digest is kept in
`track_content_hashes`, and duplicate detection consults it, so re-uploading a copy taken *before*
the edit still resolves to the same track ([ADR-0015](../adr/0015-tag-writeback.md)). Clients must
therefore treat `Track.sha256` as immutable only between edits, never as a stable file id.
### 7.3 Limits

`server/info` advertises `limits.maxUploadBytes` (2 GiB in the reference configuration),
`limits.allowedCodecs` (`flac, mp3, m4a, aac, ogg, opus, wav, aiff`) and
`limits.maxTrackDurationSec` (4 hours). Oversized requests return 413, disallowed codecs 415.
ALAC, APE, WMA and DSD are rejected at import with `unsupported_codec` on a server whose
transcode cache is off. When `features.transcodeCache` is true (ADR-0021), the allow-list also
contains `wma`, `ape` and `dsf`, those files import, and `/stream` answers with a derivative once
the worker has produced it; the codec check at import never becomes a play-time failure.

There is no limit on how many files one import may contain: `POST /uploads` allows 3600 sessions
per hour and 64 open at once, so a folder of thousands of tracks is slow, never refused
(`API.md` §11, `SECURITY.md` §5.3). A client keeps its own ceiling low — two files in flight, one
session per file, nothing requested before `Retry-After` — because the limit that would otherwise
bite is its own request rate, not the server's.
### 7.4 curl walkthrough

The example imports a 20 MiB file: three chunks, 8 MiB + 8 MiB + 4 MiB.

```bash
BASE="$SERVER/api/v1"; TOKEN="$ACCESS_TOKEN"; FILE=track.flac
SIZE=$(stat -c%s "$FILE"); SHA=$(sha256sum "$FILE" | cut -d' ' -f1)
# 1. Init. The Idempotency-Key makes an interrupted init safe to retry.
curl -sS -X POST "$BASE/uploads" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -H "Idempotency-Key: $(uuidgen)" \
  -d "{\"filename\":\"$(basename "$FILE")\",\"sizeBytes\":$SIZE,\"sha256\":\"$SHA\",\"contentType\":\"audio/flac\"}"
# -> 201 {"uploadId":"0194...a81","chunkSizeBytes":8388608,"chunkCount":3,"alreadyExists":false}
UPLOAD_ID=0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81; CS=8388608
split -b "$CS" -d -a 3 "$FILE" /tmp/chunk.
# 2. Three chunks; start must equal index * chunkSizeBytes.
for i in 0 1 2; do
  start=$((i*CS)); end=$(( (i+1)*CS - 1 )); [ "$end" -ge "$SIZE" ] && end=$((SIZE-1))
  curl -sS -o /dev/null -w "chunk $i: %{http_code}\n" -X PUT \
    "$BASE/uploads/$UPLOAD_ID/chunks/$i" -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/octet-stream' \
    -H "Content-Range: bytes $start-$end/$SIZE" --data-binary @$(printf '/tmp/chunk.%03d' "$i")
done
# -> chunk 0: 204, chunk 1: 204, chunk 2: 204; resume with GET /uploads/$UPLOAD_ID
# 3. Complete; 409 duplicate_track means sha256 is already indexed.
curl -sS -X POST "$BASE/uploads/$UPLOAD_ID/complete" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -H "Idempotency-Key: $(uuidgen)" -d "{\"sha256\":\"$SHA\"}"
IMPORT_ID=0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a91
# 4. Poll until a terminal status, honouring Retry-After (1 s, then 5 s).
curl -sS "$BASE/imports/$IMPORT_ID" -H "Authorization: Bearer $TOKEN"
```

`POST /imports` is a single-request multipart convenience for scripts only: no resume, no
chunking, capped by the same limits; neither client may use it. A body that is not
`multipart/form-data` is 400 `invalid_request` (`details.reason: multipart_required`), and a file
larger than `limits.maxUploadBytes` is 413 `payload_too_large` with no session, no bytes and no
import job left behind.
## 8. Streaming and caching

`GET` and `HEAD /tracks/{trackId}/stream` serve the stored original, or a transcode-cache
derivative when the server advertises `transcode.cache` and one exists for this track (ADR-0021).
The response is otherwise identical, so a client keeps one URL, one `Range` implementation and one
ETag check.

| Header | Value | Purpose |
| --- | --- | --- |
| `Accept-Ranges` | `bytes` | Seek support is always advertised. |
| `Content-Type` | Container-derived, e.g. `audio/flac` | Never assume MP3. |
| `Content-Length` | Range length or file size | Byte accounting. |
| `Content-Range` | `bytes <start>-<end>/<size>` on 206 and 416 | Resume and recovery. |
| `ETag` | Weak, opaque, id + digest derived | Cheap revalidation. |
| `Cache-Control` | `private, max-age=0, must-revalidate` | Never serve a stale file after re-import. |
| `Content-Disposition` | `inline` on stream, `attachment` on download | Play versus save. |
| `X-Berry-Audio-Source` | `original` or `derivative` | Which bytes answered; a derivative has a different container and size. |
| `X-Berry-Transcode-Profile` | e.g. `aac-160`, present only on a derivative | Names the cache entry; ignore profiles you do not know. |

Only single ranges are supported: a multi-range request (`bytes=0-99,200-299`) is answered with
200 and the whole file, which is legal and keeps the handler simple. `HEAD` returns the same
headers and status (200 or 206) without a body.

| Request | Status | Key headers |
| --- | --- | --- |
| no `Range` | 200 | `Content-Length: 30015488`, `Accept-Ranges: bytes` |
| `Range: bytes=0-1048575` | 206 | `Content-Range: bytes 0-1048575/30015488`, `Content-Length: 1048576` |
| `Range: bytes=1048576-` | 206 | `Content-Range: bytes 1048576-30015487/30015488` |
| `Range: bytes=-65536` | 206 | Last 65536 bytes |
| `Range: bytes=999999999-` | 416 | `Content-Range: bytes */30015488`, no body |
| `If-None-Match: W/"7f3c9a21b84d0e5f"` | 304 | Matching ETag, no body |
| `Range` on `HEAD` | 206 | Headers only, no body |

`GET /tracks/{trackId}/download` returns the same bytes with `Content-Disposition: attachment`
and an RFC 5987 `filename*`; it is how a client materialises a local copy. **It always
returns the original**, never a derivative: it is the "give me the file I own" route.
`GET /tracks/{trackId}/cover` returns `image/jpeg` or `image/png`, supports `If-None-Match`, and
returns 404 `details.reason: no_cover` when the track has no art - render a placeholder, never
retry. `GET /artists/{artistId}/image` returns the cached artist photo as `image/jpeg`,
`image/png` or `image/webp`, with a weak `ETag` derived from its SHA-256 and the same
`Cache-Control: private, max-age=86400`; `If-None-Match` answers 304 and an absent artist,
metadata row, digest or file answers 404 `not_found` with `details.reason: no_image` - render a
placeholder, never retry. Every payload that carries an artist, a track, an album or an aggregate
carries the matching presence flag — `Artist.hasImage`, `ArtistStat.hasImage`, `Track.hasCover`,
`Track.hasExternalCover`, `AlbumStat.hasCover`, `AlbumStat.hasExternalCover`,
`TrackStat.hasCover`, `TrackStat.hasExternalCover`, `Album.hasCover` and `Album.hasExternalCover`
— so a client requests the media route only when it can answer 200 and falls back to its monogram
placeholder otherwise. `hasCover` is the embedded artwork (`/tracks/{trackId}/cover`);
`hasExternalCover` is the cached enrichment cover for the track's album
(`/albums/{albumId}/cover`, ADR-0029) and is how list responses — which omit `enrichment` — carry
that fact. The client resolves a track's artwork in that order: embedded, external, monogram.
ALAC, APE, WMA and DSD are rejected at import (`unsupported_codec`) unless the server's
transcode cache is enabled; with `TRANSCODE_ENABLED` the worker produces
`derived/transcode/{sha256}/{profile}.{ext}`, the stream serves it, and a play that arrives before
it exists gets the original bytes plus `X-Berry-Audio-Source: original` while the job is queued.
### 8.1 Tag edits and file write-back

`PATCH /tracks/{trackId}` returns 200 with the edited `Track` immediately and sets
`tagWriteStatus: "pending"`. The worker then rewrites the file's embedded tags from the committed
row, atomically (temporary file in the same directory, `fsync`, `rename`), without touching the
path or the filename. Poll `GET /tracks/{trackId}` until the status settles:

| `tagWriteStatus` | `tagWriteError` | Meaning for the client |
| --- | --- | --- |
| `none` | `null` | Imported and never edited; the file's tags are whatever the file had. |
| `pending` | `null` (or the last transient code) | Queued. Show the edit; show a subtle "saving" state, no spinner that blocks the UI. |
| `running` | `null` | Writing. Same as `pending` for rendering. |
| `written` | `null` | The file and the index agree; a rescan reproduces the edit. |
| `failed` | `read_only`, `disk_full`, `file_missing`, `verify_failed`, `duplicate_content`, `ebusy` | The index has the edit, the file does not. Offer retry; do not claim the file was changed. |
| `unsupported` | `unsupported_container`, `id3_version`, `fragmented_mp4` | The container cannot be tagged in place in v1; the edit stays in the index only. Say so once, do not retry. |

Edits are written for MP3 (ID3v2.3/v2.4), FLAC (Vorbis comments) and non-fragmented M4A/MP4
(`ilst`). OGG/Opus, WAV, AIFF, APE, WMA, DSF and raw AAC are refused with `unsupported`. The
response carries no new status code: an edit that will not reach the file is still a 200, because
the index edit succeeded.

### 8.2 Deleting tracks

`POST /tracks/delete` is the batch form and the one the clients use: one selected set is one
confirmation and one request, capped at 200 ids. `DELETE /tracks/{trackId}` stays for a single
row and for scripts. Both take `deleteFiles`, and both answer the same way about a track that is
already gone: the single form returns 404, the batch form puts the id in `missing` and deletes the
rest, because a stale client cache must not fail a removal the user already confirmed (ADR-0007).

The index is the only thing the request touches by default: playlist items and play events
cascade away with the row, and an album that loses its last track loses its row, but the audio
file stays on disk and a rescan re-indexes it. `deleteFiles=true` unlinks the audio file and its
derived artwork, which no scan can undo — which is why `DESIGN.md` §6.3 requires a typed
confirmation before a client sends it, and why the flag is per request rather than a server
setting.

### 8.3 Organising the library

`GET /library/organise/plan` computes the rename diff into ADR-0005's canonical tree
(`{AlbumArtist}/{Album}/{disc-}{NN} {Title}.{ext}`) and **touches nothing**: no file is created,
renamed or moved, and no row changes. Each entry is `from` → `to`; `collision` is non-null when the
canonical name was taken and a ` (2)` suffix (then ` (3)`, up to ` (50)`) was chosen instead;
a track that still collides at ` (50)` is reported as `blocked` and appears in no entry, so the
highest suffix a plan can carry is the `suffix: maximum 50` the schema declares.
Paths are compared case-insensitively over the whole relative path, because SMB, NTFS and default
APFS volumes treat `Song.flac` and `song.flac` as one file; a file that differs from its canonical
path only by case counts as `unchanged` rather than being renamed to nothing on the volume it is
already on. `summary` describes the whole library; `entries` is capped by `limit` (≤ 500) and
`truncated` says so.

`POST /library/organise/apply` is a separate operation and the only one that moves files. Its body
is `{"confirm": true}` — missing or false is `422 validation_failed` — and it answers `202` with the
pg-boss `jobId`; the worker computes the plan again, reserves each destination with an exclusive
create so a differently-cased sibling cannot be overwritten, renames, and updates `tracks.file_path`.
Nothing moves on the request path, so browse and streaming stay responsive. The dry-run is advisory:
the worker re-checks the disk, so a file the index does not know about makes a track take a suffix
that the dry-run did not predict. Re-running is safe and settles to a no-op.

The dry-run reads the index only. Its plan is deterministic for a given index (ordered by track id),
and the worker uses the same planner (`packages/fs/src/organise.ts`), so the two cannot disagree
about the tree or the policy. Client behaviour: show the diff and its collision count, ask for an
explicit confirmation, then poll nothing — there is no organise job resource in v1; the worker's
`library.organise.done` log line carries the counts.

### 8.4 Playlist mutation batch replay

`POST /playlists/mutations` applies a batch of playlist edits in order and exactly once per
idempotency key (ADR-0007). A client sends `{operations: [...]}` (1–100 operations) and gets one
result per operation. Gate on the `playlists.mutations.replay` capability; a server without it
answers 404 like any unimplemented operation. The desktop client edits playlists online-only and
does not call this route; the route stays in the contract as a stable batch API.

Each operation mirrors one online endpoint: `create_playlist` (`POST /playlists` body),
`patch_playlist` (`PATCH /playlists/{id}` body), `add_items` (`POST .../items` body),
`replace_items` (`PATCH .../items` body), `remove_item` and `delete_playlist`. Operations
apply **in array order, in one transaction**: either every operation applies or none does, and
a failure answers with that operation's error (404 unknown playlist, 409 smart-playlist or
non-permutation reorder, 422 unknown track; the error's `details.index` names the failing
operation) and leaves no partial state. Correct the batch and resend it: a failed batch
stores no key, so the corrected batch may reuse the same key or a new one.

Idempotency is the same mechanism as every creating POST (§4.4), applied to the batch as a
whole: the `Idempotency-Key` header is required, retained 24 hours. Reconnect code that retries
a delivery it cannot confirm — the response was lost, the client was killed mid-flight — resends
the byte-identical batch under the same key (the same JSON, including field order: the server
hashes the body as serialised) and receives the original response plus
`Idempotent-Replay: true`; nothing is applied twice — even when two deliveries overlap,
because the key is claimed inside the batch transaction, so the concurrent duplicate waits
and replays instead of applying — so a playlist created in a batch produces
exactly one server playlist. The same key with a different body is 409
`idempotency_key_payload_mismatch`. Discard the batch only on a 200 response (original
or replayed).

A playlist created in the batch has no server id yet, so `create_playlist` may carry a
client-generated `clientId` (UUIDv7). Later operations in the same batch use that value in
place of `playlistId`; each result returns the resolved server `playlistId` and echoes
`clientId` (null for non-create operations), so the client replaces its temporary ids from the
response. `itemCount` in each result is the playlist's count after that operation; `items`
carries the affected items for `add_items` and `replace_items` and is empty otherwise.

One limit is inherent: `replace_items` and `remove_item` name server item ids, so they can only
reorder or remove items that existed before the batch. Items added earlier in the same batch
get their server ids in the replay response; a reorder placed behind them applies on the next
sync. Smart playlists reject item operations exactly as online (409 `smart_playlist_read_only`)
and roll the batch back.

## 9. Server info and capability gating

Call `GET /server/info` after login and cache it for the session. Gate behaviour on
`capabilities`, never on `version` or `apiVersion`. The MVP advertises `playlists.reorder` and
`collections.smart`; `search`, `library.organise`, `stats.detail`, `playback.resume` and
`recommendations` are served by current servers, and a server implementing the batch replay also
advertises `playlists.mutations.replay` (§8.4); `transcode.cache` is M4 and opt-in.
`soulseek` is advertised only while `SOULSEEK_ENABLED=true` (opt-in, off by default, ADR-0031)
and `features.soulseek` mirrors it; with the flag off every `/soulseek/*` route answers 404
`not_found` with `details.reason: soulseek_disabled` before spending quota.
`enrichment.musicbrainz` is advertised while the server runs with `ENABLE_ENRICHMENT` enabled (the
ADR-0026 default; the worker backfills automatically per ADR-0027); `ENRICHMENT_CONTACT` defaults
to the project URL when empty and an explicit contact must be a non-placeholder, single-line
printable-ASCII value of at most 200 characters after trim. `features.externalEnrichment` mirrors
the flag. The flag is checked before the shared enrich rate-limit bucket, so with
`ENABLE_ENRICHMENT=false` `features.externalEnrichment` is `false`, the three enrich operations
answer 404 `not_found` with `details.reason: enrichment_disabled` on every call without spending
quota, and no client may wait for the capability. `lyrics` is advertised while the server runs
with `ENABLE_LYRICS` enabled (the default; ADR-0032) and `features.lyrics` mirrors it; lyrics are
fetched on demand from LRCLIB (primary, synced LRC + plain text) with lyrics.ovh as the plain
fallback and cached in `track_lyrics`. With `ENABLE_LYRICS=false` the capability is absent,
`features.lyrics` is `false`, both lyrics operations answer 404 `not_found` with
`details.reason: lyrics_disabled` on every call before spending quota, and no client may wait for
the capability. The background worker and the enrich lookups
send only stored names of the selected entity: an artist's stored name; an album's stored title
and credited artist; a track's stored title and credited artist (no album title). The transcode
cache, recommendation surfaces and enrichment are advertised independently: any can be on while
the others are off.

| Capability | Meaning |
| --- | --- |
| `auth.refresh-rotation` | Rotating refresh tokens with family revocation. |
| `upload.chunked` | Two-step resumable upload. |
| `upload.resume` | `GET /uploads/{id}` and `receivedChunks`. |
| `upload.dedupe` | sha256 duplicate detection. |
| `stream.range` | Range requests, 206 and 416. |
| `stream.etag` | ETag revalidation on media. |
| `media.cover` | Cover-art endpoint. |
| `library.patch` | Tag editing of the index. |
| `library.patch.tag-writeback` | `PATCH /tracks/{id}` also rewrites the file's embedded tags; `Track.tagWriteStatus` reports the outcome. Absent on a server that only edits the index. |
| `library.delete` | Track deletion, single (`DELETE /tracks/{id}`) and batch (`POST /tracks/delete`), including `deleteFiles`. |
| `tracks.filter.metadataConfidence` | Backs the "Needs review" collection. |
| `playlists.reorder` | Playlist CRUD, item reorder by full permutation. |
| `playlists.mutations.replay` | Batch replay: `POST /playlists/mutations` applies a batch of playlist edits in order, atomically, exactly once per `Idempotency-Key` (§8.4). |
| `collections.smart` | Rule-based collections with a closed field/operator enum. |
| `playback.events` | Playback telemetry ingestion. |
| `search` | `GET /search`: ranked, grouped, typo-tolerant full-text search (M3). |
| `stats.detail` | Listening aggregates derived from play events: `GET /server/stats/tracks`, `/albums`, `/artists`, `/year-in-review`. |
| `playback.resume` | `GET /server/playback`: latest position per device/track for multi-device resume. |
| `library.organise` | `GET /library/organise/plan` and `POST /library/organise/apply` exist; the apply moves files. Absent on a server without the action. |
| `transcode.cache` | ALAC/APE/WMA/DSD are accepted and streamed through the derivative cache; `features.transcodeCache` is true and `limits.allowedCodecs` lists `wma`, `ape`, `dsf` (ADR-0021). Absent on a server with the cache off. |
| `enrichment.musicbrainz` | External metadata enrichment from MusicBrainz with the Deezer + Wikipedia/Wikidata fallback (ADR-0024, ADR-0028, ADR-0029; enabled by default per ADR-0026, automatic background backfill per ADR-0027): `ENABLE_ENRICHMENT` on by default, `ENABLE_ENRICHMENT=false` disables every provider; the worker fills `metadata_enrichments` automatically and the three POST routes are manual refresh; result returned on detail reads; endpoints answer 404 `not_found` when disabled. |
| `lyrics` | On-demand song lyrics from public keyless providers — LRCLIB primary (synced LRC + plain text), lyrics.ovh fallback (plain text) — cached in `track_lyrics` (ADR-0032): `ENABLE_LYRICS` on by default, `ENABLE_LYRICS=false` disables the providers, both routes answer 404 `not_found` with `details.reason: lyrics_disabled`; `GET /tracks/{trackId}/lyrics` is a cache read and a miss enqueues one `lyrics.fetch` job (`details.reason: lyrics_pending`). |
| `recommendations` | `GET /recommendations/radio`, `/forgotten` and `/discovery`; every row carries a `reason` (see §15). |
| `soulseek` | Opt-in Soulseek acquisition through an operator-run slskd companion (ADR-0031): async search, durable downloads, validation through the import pipeline, advisory suspected-lossy confirmation. Advertised only when `SOULSEEK_ENABLED=true`; absent otherwise (see §16). |
`features` duplicates the coarse decisions as booleans (`uploadResume`, `dedupeBySha256`,
`rangeStreaming`, `transcodeCache`, `smartCollections`, `playbackEvents`, `search`, `statsDetail`,
`multiDeviceResume`, `externalEnrichment`, `recommendations`, `totp`, `soulseek`, `lyrics`) so a UI can hide a screen
without parsing strings. `features.externalEnrichment` is true only when `ENABLE_ENRICHMENT` is
on (the default) and the `enrichment.musicbrainz` capability is advertised; it is `false` with
`ENABLE_ENRICHMENT=false`. `features.soulseek` is true only when `SOULSEEK_ENABLED=true` and the
`soulseek` capability is advertised. `features.lyrics` is true only when `ENABLE_LYRICS` is on
(the default) and the `lyrics` capability is advertised; it is `false` with
`ENABLE_LYRICS=false`. Ignore unknown capabilities and feature keys.

The `stats.detail` rankings aggregate `play_events` at read time over an optional `[from, to)`
window on event starts, ranked by `playCount` (default), `lastPlayedAt` or `totalMsPlayed`
descending. The artist identity is the credited performer (`track_artists`), falling back to
the album artist when a track has no credit — the same identity `Track.artists` exposes — and a
play on a twice-credited track counts once for each artist. `GET /server/stats/year-in-review`
returns one UTC calendar year (current year by default) with monthly buckets and the ten most
played tracks. `GET /server/playback` returns the latest event per `(deviceId, trackId)` pair
(filterable by either), newest first; `positionMs` is the client-reported offset when the event
carried one (an additive field on `POST /playback/events`), otherwise `msPlayed`. A `completed`
row is a finished listen, not a resume offer.
## 10. Endpoint reference

Every row links to its `operationId` in `openapi.yaml`. `Auth` = `Bearer` means the header is
required. `x-berry-milestone` names the milestone an operation belongs to; a server built before
that milestone answers 404 for it, so clients gate the call on the matching capability instead of
on `version`. `GET /search` carries `x-berry-milestone: M3` and is served by this server.

| Tag | operationId | Method and path | Auth | Purpose |
| --- | --- | --- | --- | --- |
| Auth | [`login`](./openapi.yaml) | `POST /auth/login` | None | Exchange email and password for a token pair. |
| Auth | [`refreshToken`](./openapi.yaml) | `POST /auth/refresh` | None | Rotate the refresh token; any failure is `invalid_grant`. |
| Auth | [`logout`](./openapi.yaml) | `POST /auth/logout` | Bearer | Revoke one refresh token, or every device. |
| Auth | [`getCurrentUser`](./openapi.yaml) | `GET /auth/me` | Bearer | The single account behind the token. |
| Server | [`getHealth`](./openapi.yaml) | `GET /health` | None | Liveness only; no dependency checks. |
| Server | [`getReadiness`](./openapi.yaml) | `GET /health/ready` | Bearer | Database, queue and storage checks; 503 when degraded. |
| Server | [`getServerInfo`](./openapi.yaml) | `GET /server/info` | Bearer | Capabilities, limits and feature flags. |
| Server | [`getServerStats`](./openapi.yaml) | `GET /server/stats` | Bearer | Library counters plus M4 audio-analysis progress (`featuresAnalyzedCount`, `featuresPendingCount`, `featuresFailedCount`); detail is on the next four rows. |
| Server | [`getTrackStats`](./openapi.yaml) | `GET /server/stats/tracks` | Bearer | Per-track play aggregates over a `[from, to)` window, ranked. |
| Server | [`getAlbumStats`](./openapi.yaml) | `GET /server/stats/albums` | Bearer | Per-album play aggregates over the same window. |
| Server | [`getArtistStats`](./openapi.yaml) | `GET /server/stats/artists` | Bearer | Per-artist aggregates (credited artist, album-artist fallback). |
| Server | [`getYearInReviewStats`](./openapi.yaml) | `GET /server/stats/year-in-review` | Bearer | One UTC calendar year's totals, monthly buckets and top tracks. |
| Library | [`listTracks`](./openapi.yaml) | `GET /tracks` | Bearer | Filtered, cursor-paginated track index. |
| Library | [`getTrack`](./openapi.yaml) | `GET /tracks/{trackId}` | Bearer | One track with ETag revalidation. |
| Library | [`enrichTrack`](./openapi.yaml) | `POST /tracks/{trackId}/enrich` | Bearer | Manual refresh of MusicBrainz metadata for one track on the automatic system; cached result (on by default, 404 when disabled). |
| Lyrics | [`getTrackLyrics`](./openapi.yaml) | `GET /tracks/{trackId}/lyrics` | Bearer | Cached lyrics with parsed synced lines; a cache miss enqueues one fetch and answers 404 `lyrics_pending` (ADR-0032). |
| Lyrics | [`refreshTrackLyrics`](./openapi.yaml) | `POST /tracks/{trackId}/lyrics/refresh` | Bearer | Manual lyrics refresh from LRCLIB → lyrics.ovh; 404 no match, 503 upstream failure, 10/min per account. |
| Library | [`patchTrack`](./openapi.yaml) | `PATCH /tracks/{trackId}` | Bearer | Edit title, artist, album, numbering, year, genre; the edit is written into the file (see §8.1). |
| Library | [`deleteTrack`](./openapi.yaml) | `DELETE /tracks/{trackId}` | Bearer | Delete the row; `?deleteFiles=false` by default. |
| Library | [`deleteTracks`](./openapi.yaml) | `POST /tracks/delete` | Bearer | Delete up to 200 rows in one request; unknown ids come back in `missing` (see §8.2). |
| Media | [`streamTrack`](./openapi.yaml) | `GET /tracks/{trackId}/stream` | Bearer | Original bytes with Range, ETag and 206/416. |
| Media | [`headTrackStream`](./openapi.yaml) | `HEAD /tracks/{trackId}/stream` | Bearer | Same headers, no body. |
| Media | [`downloadTrack`](./openapi.yaml) | `GET /tracks/{trackId}/download` | Bearer | Same bytes as an attachment. |
| Media | [`getTrackCover`](./openapi.yaml) | `GET /tracks/{trackId}/cover` | Bearer | Embedded cover art, 304-capable. |
| Media | [`getArtistImage`](./openapi.yaml) | `GET /artists/{artistId}/image` | Bearer | Cached artist photo, 304-capable; 404 `no_image` when absent. |
| Media | [`getAlbumCover`](./openapi.yaml) | `GET /albums/{albumId}/cover` | Bearer | Cached external album cover, 304-capable; 404 `no_cover` when absent. |
| Browse | [`listAlbums`](./openapi.yaml) | `GET /albums` | Bearer | Albums with `total`, filterable by artist and year. |
| Browse | [`getAlbum`](./openapi.yaml) | `GET /albums/{albumId}` | Bearer | Album metadata and counts. |
| Browse | [`enrichAlbum`](./openapi.yaml) | `POST /albums/{albumId}/enrich` | Bearer | Manual refresh of MusicBrainz metadata for one album on the automatic system; cached result (on by default, 404 when disabled). |
| Browse | [`listArtists`](./openapi.yaml) | `GET /artists` | Bearer | Artists with album and track counts. |
| Browse | [`getArtist`](./openapi.yaml) | `GET /artists/{artistId}` | Bearer | One artist. |
| Browse | [`getRelatedArtists`](./openapi.yaml) | `GET /artists/{artistId}/related` | Bearer | Related artists ranked by shared genres (2 points) and shared album credits (1 point); deterministic, no cursor, empty rather than a fallback. |
| Browse | [`enrichArtist`](./openapi.yaml) | `POST /artists/{artistId}/enrich` | Bearer | Manual refresh of MusicBrainz metadata for one artist on the automatic system; cached result (on by default, 404 when disabled). |
| Browse | [`listGenres`](./openapi.yaml) | `GET /genres` | Bearer | Canonical genres after alias normalisation. |
| Browse | [`patchGenre`](./openapi.yaml) | `PATCH /genres/{genreId}` | Bearer | Rename a genre; the slug is immutable. |
| Uploads | [`initUpload`](./openapi.yaml) | `POST /uploads` | Bearer | Open a session; 201 with chunk size and dedupe hints. |
| Uploads | [`getUpload`](./openapi.yaml) | `GET /uploads/{uploadId}` | Bearer | Session state and `receivedChunks` for resume. |
| Uploads | [`uploadChunk`](./openapi.yaml) | `PUT /uploads/{uploadId}/chunks/{index}` | Bearer | Raw bytes with `Content-Range`; 204, retry-safe. |
| Uploads | [`completeUpload`](./openapi.yaml) | `POST /uploads/{uploadId}/complete` | Bearer | Verify chunks, enqueue import; 202. |
| Uploads | [`cancelUpload`](./openapi.yaml) | `DELETE /uploads/{uploadId}` | Bearer | Discard the session and staged chunks. |
| Uploads | [`createImport`](./openapi.yaml) | `POST /imports` | Bearer | Single-shot multipart import for scripts. |
| Uploads | [`getImport`](./openapi.yaml) | `GET /imports/{importId}` | Bearer | Poll status, progress, warnings and error. |
| Uploads | [`listImports`](./openapi.yaml) | `GET /imports?ids=` | Bearer | The same states for up to 100 jobs in one request, in request order. |
| Playlists | [`listPlaylists`](./openapi.yaml) | `GET /playlists` | Bearer | Manual and smart playlists with `total`. |
| Playlists | [`createPlaylist`](./openapi.yaml) | `POST /playlists` | Bearer | Create a manual or smart playlist. |
| Playlists | [`getPlaylist`](./openapi.yaml) | `GET /playlists/{playlistId}` | Bearer | Playlist metadata and rules. |
| Playlists | [`patchPlaylist`](./openapi.yaml) | `PATCH /playlists/{playlistId}` | Bearer | Rename or change smart rules. |
| Playlists | [`deletePlaylist`](./openapi.yaml) | `DELETE /playlists/{playlistId}` | Bearer | Delete a playlist; tracks are untouched. |
| Playlists | [`listPlaylistItems`](./openapi.yaml) | `GET /playlists/{playlistId}/items` | Bearer | Items in playlist order, hydrated with tracks. |
| Playlists | [`addPlaylistItems`](./openapi.yaml) | `POST /playlists/{playlistId}/items` | Bearer | Append or insert tracks. |
| Playlists | [`replacePlaylistItems`](./openapi.yaml) | `PATCH /playlists/{playlistId}/items` | Bearer | Reorder by a full permutation of item ids. |
| Playlists | [`removePlaylistItem`](./openapi.yaml) | `DELETE /playlists/{playlistId}/items/{itemId}` | Bearer | Remove one item and close the gap. |
| Playlists | [`replayPlaylistMutations`](./openapi.yaml) | `POST /playlists/mutations` | Bearer | Replay a batch of playlist edits once, in order, atomically (§8.4). |
| Collections | [`listCollections`](./openapi.yaml) | `GET /collections` | Bearer | Seeded and user smart collections. |
| Collections | [`listCollectionTracks`](./openapi.yaml) | `GET /collections/{collectionId}/tracks` | Bearer | Evaluate rules into a track page. |
| Playback | [`recordPlaybackEvent`](./openapi.yaml) | `POST /playback/events` | Bearer | Batch play events; dedupe on `(deviceId, eventId)`. |
| Playback | [`getPlaybackResume`](./openapi.yaml) | `GET /server/playback` | Bearer | Latest position per device/track for multi-device resume. |
| Organise | [`planLibraryOrganise`](./openapi.yaml) | `GET /library/organise/plan` | Bearer | Dry-run rename diff; moves nothing (see §8.3). |
| Organise | [`applyLibraryOrganise`](./openapi.yaml) | `POST /library/organise/apply` | Bearer | Explicit `confirm`, enqueues the worker; 202. |
| Recommendations | [`startRadio`](./openapi.yaml) | `GET /recommendations/radio` | Bearer | Up to `limit` rows from a track, album or artist seed; a track seed never appears (see §15). |
| Recommendations | [`getForgottenFavourites`](./openapi.yaml) | `GET /recommendations/forgotten` | Bearer | Played at least once, untouched for 30 days, most-played first. |
| Recommendations | [`getDiscoveryMix`](./openapi.yaml) | `GET /recommendations/discovery` | Bearer | Never-played tracks near the genres and album artists you play most. |
| Search | [`searchLibrary`](./openapi.yaml) | `GET /search` | Bearer | Ranked full-text search over tracks, albums and artists; one cursor per group. |
| Soulseek | [`startSoulseekSearch`](./openapi.yaml) | `POST /soulseek/searches` | Bearer | Start an asynchronous Soulseek search through the slskd companion; 202 (§16). |
| Soulseek | [`getSoulseekSearch`](./openapi.yaml) | `GET /soulseek/searches/{searchId}` | Bearer | Poll search state and normalised results (§16). |
| Soulseek | [`listSoulseekDownloads`](./openapi.yaml) | `GET /soulseek/downloads` | Bearer | Recent download records, newest first (§16). |
| Soulseek | [`createSoulseekDownload`](./openapi.yaml) | `POST /soulseek/downloads` | Bearer | Queue one search result for download and validated import; 202 (§16). |
| Soulseek | [`getSoulseekDownload`](./openapi.yaml) | `GET /soulseek/downloads/{downloadId}` | Bearer | One download record by id. |
| Soulseek | [`confirmSoulseekDownload`](./openapi.yaml) | `POST /soulseek/downloads/{downloadId}/confirm` | Bearer | Add a suspected-lossy download to the library anyway; 202. |
| Soulseek | [`cancelSoulseekDownload`](./openapi.yaml) | `POST /soulseek/downloads/{downloadId}/cancel` | Bearer | Cancel an active download or discard an awaiting-confirmation one. |
| Soulseek | [`retrySoulseekDownload`](./openapi.yaml) | `POST /soulseek/downloads/{downloadId}/retry` | Bearer | Retry a failed or cancelled download; 202. |
## 11. Rate limits

Limits apply per account, IP or session as noted. 429 responses carry `Retry-After` in seconds;
503 may too. Honour it and apply exponential backoff with jitter; never retry a 429 immediately.

| Scope | Limit | Window | Basis |
| --- | --- | --- | --- |
| `POST /auth/login` | 5 failed attempts | 15 min | IP + account |
| `POST /auth/login` (burst) | 30 | 1 min | client IP |
| `POST /auth/refresh` | 60 | 1 h | token family |
| Authenticated JSON reads | 600 | 1 min | account |
| `POST /uploads` | 3600 | 1 h | account |
| `POST /imports` | 60 | 1 h | account |
| Open upload sessions | 64 | at once | account |
| Chunk `PUT` | 1200 | 1 h | upload session |
| `GET /imports/{id}` | 600 | 1 h | import job |
| `GET /imports?ids=` | 7200 | 1 h | account |
| Stream, download, cover, artist image | 600 | 1 min | account |
| `POST /tracks/delete` | 60 | 1 min | account |
| `POST /playback/events` | 60 batches | 1 min | device |
| `GET /health` | 60 | 1 min | client IP |
| `GET /health/ready` | 60 | 1 min | account |
| `GET /search` | 120 | 1 min | account |
| `GET /library/organise/plan` | 30 | 1 min | account |
| `POST /library/organise/apply` | 6 | 1 min | account |
| `POST /artists/{artistId}/enrich`, `POST /albums/{albumId}/enrich`, `POST /tracks/{trackId}/enrich` | 10 | 1 min | account |
| `POST /tracks/{trackId}/lyrics/refresh` | 10 | 1 min | account |
| `POST /soulseek/searches` | 30 | 1 min | account |
| `POST /soulseek/downloads` | 60 | 1 min | account |

The two `POST /auth/login` rows are separate mechanisms: a burst bucket before the password is
verified, and the failed-attempt lockout in Postgres ([SECURITY §5.3](../SECURITY.md)). `GET /metrics`
is outside this JSON contract (§13) and carries its own per-IP buckets, restated in SECURITY
§5.3. `GET /health/ready` requires a bearer token and is budgeted per account; only `GET /health`
is unauthenticated and per client IP.

Chunk `PUT`s and `GET /imports/{id}` are budgeted per session or per job and do **not** consume the
600/min read window, so a long import does not starve the reads the interface needs. The batch poll
`GET /imports?ids=` is the form a transferring client uses, so it is scoped the same way and
budgeted per account: 7200 requests per hour is two a second, which is one tick of the desktop
scheduler carrying up to 100 jobs, not one budget per job. Exceeding the
open-session cap answers `429 rate_limited` with `details.reason: too_many_open_sessions` and a
`Retry-After` of 30 s; a slot frees within seconds because the client that filled it either
completes or `DELETE`s its session. The three enrich routes share one 10/min per-account bucket;
the 11th enabled call in the minute answers `429 rate_limited` with a positive integer
`Retry-After` in 1–60 s. With `ENABLE_ENRICHMENT=false` the flag is checked first and every call
answers 404 `not_found` (`details.reason: enrichment_disabled`), never 429.
`POST /tracks/{trackId}/lyrics/refresh` has its own 10/min per-account bucket with the same
`Retry-After`; with `ENABLE_LYRICS=false` the flag is checked first and every call answers 404
`not_found` (`details.reason: lyrics_disabled`), never 429. `GET /tracks/{trackId}/lyrics` is an
ordinary authenticated JSON read under the 600/min window: it never calls a provider, and a cache
miss only enqueues one deduplicated `lyrics.fetch` job. The artist image route
shares the cover-art 600/min per-account bucket; it is not a separate bucket.

Enrichment responses are additive within v1 (ADR-0028, ADR-0029): `ArtistEnrichment` may carry
`description`, `descriptionSource`, `wikipediaUrl`, `aliases`, `genres`, `members`, `links`,
`popularity` and `image`; `AlbumEnrichment` may carry `genres`, `links` and `cover`;
`TrackEnrichment` may carry `genres`. All three may carry `deezerId`; `source` is `musicbrainz`
or `deezer` and `musicbrainzId` is null on a Deezer-only row. Fields added by ADR-0028/ADR-0029
are optional so older cached rows still decode; `GET /artists/{artistId}/image` serves
`ArtistEnrichment.image` and `GET /albums/{albumId}/cover` serves `AlbumEnrichment.cover`
(`contentType` and `sha256`, with `source`). The lookup tries MusicBrainz first and falls back to
Deezer when MusicBrainz has no match or is unavailable (strict normalised name matching), with
Wikipedia/Wikidata (English, then Spanish) for the biography; an album cover route shares the
cover-art 600/min per-account bucket.
## 12. Versioning and deprecation

- The path is frozen at `/api/v1`; only additive changes are allowed within v1: new optional
  request fields, response fields, capabilities, enum values and endpoints.
- Removing or renaming a field, changing a status code's meaning, or changing a default requires
  `/api/v2`. There is no `/api/v1.1`.
- Clients must ignore unknown response fields, `details` keys, capabilities and enum values;
  otherwise every additive release is a breaking change.
- Deprecations carry `Deprecation: true` and a `Sunset` HTTP date, are marked `deprecated: true`
  in `openapi.yaml`, and get at least 90 days or one client release, whichever is longer. Removal
  happens in v2, never inside v1, and v1 stays supported for at least 12 months after v2 ships.
- `x-berry-milestone` names the milestone an operation belongs to, not a promise that every
  server serves it: a server built before that milestone returns 404, and clients gate on the
  capability.
## 13. What is not in v1

| Area | Status | Notes |
| --- | --- | --- |
| No device list | M3, **not shipped** | Only `logout` with `allDevices` manages sessions; there is no per-device revoke endpoint. |
| Recommendation audio features | M4 | The three `/recommendations/*` surfaces rank from stored metadata and play history and state a `reason` on every row (§15). The `track_features` side is populated by the worker, but no surface ranks on it yet, so `similar_to` does not mean "sounds like". |
| Transcode cache | M4, opt-in | `features.transcodeCache` gates it (ADR-0021). Off by default: those codecs are rejected at import. On: the worker produces `derived/transcode/{sha256}/{profile}.{ext}` and `/stream` serves it; `/download` stays original. |
| TOTP second factor | post-v1 | Designed, not implemented; `features.totp` is false. |
| Prometheus `/metrics` | ops, off by default | Not part of this JSON contract: Prometheus text on the same port, `METRICS_ENABLED=true` plus `METRICS_TOKEN` (401 without it), route absent while off. Metric names: [`OBSERVABILITY.md`](../ops/OBSERVABILITY.md) §6. |
| Other omissions | n/a | No scan trigger, no `?ids=` batch fetch of library entities (`GET /imports?ids=` polls import jobs only), no album/playlist ZIP downloads, and no offline or embedded-tag lyrics: lyrics are the cached public-provider answer of [ADR-0032](../adr/0032-lyrics.md), synced when LRCLIB has them and plain only otherwise. |
| Web UI, multi-user, sharing | product non-goals | Not API work at any milestone. |

A milestone name in this table records where an item was scheduled, not that a milestone delivered it: no device list shipped with M3/M4, and no open plan currently carries it. Recording a destination for it is an owner decision, as `PRODUCT_SPEC.md` §6.1 requires. Lyrics were scheduled for M4, did not ship with it, and later shipped as an owner-requested post-1.0 slice ([ADR-0032](../adr/0032-lyrics.md)).
## 14. Client integration checklist

The desktop client must implement all of this before shipping.

1. **Token storage.** Access token in memory; refresh token in the platform keystore (`safeStorage` in Electron main). Never `localStorage`, logs or renderer-visible objects. Persist `deviceId` and reuse it.
2. **Refresh single-flight.** One mutex per process, shared by every request path including the Electron upload worker and all windows. Concurrent 401s wait for the in-flight refresh; never issue parallel refreshes, which look like reuse.
3. **401 policy.** Only `token_expired` triggers refresh-and-retry, exactly once. Any refresh 401 (`invalid_grant`) wipes both tokens and routes to login. Never retry or queue a refresh.
4. **Error envelope.** Parse `code` before `message`, render translated copy per code, attach `requestId` to bug reports, and hide raw server messages in production UI.
5. **Idempotency.** Generate a UUIDv7 key per logical create and keep it until success or app restart; treat 409 `conflict` on replay as a state-resync signal. For a batch of playlist edits, generate one key per batch and keep the batch byte-identical until it is acknowledged (§8.4).
6. **Resumable upload.** Persist `uploadId`, `filename`, `sizeBytes` and `sha256` before the first chunk. On startup, `GET /uploads/{uploadId}` and upload only indexes missing from `receivedChunks`; retry a chunk with the same `Content-Range`. Honour `alreadyExists` and `duplicate_track`.
7. **Upload progress.** Derive progress from acknowledged chunks (204), not bytes written to the socket. Show import progress from `GET /imports/{id}` — or `GET /imports?ids=` when more than one file is importing — and honour `Retry-After`.
8. **Range playback.** Seek with `Range`, expect 206 and `Content-Range`, clamp on 416, and use `HEAD` to probe length and type. Never download a whole file to start playback and never assume `audio/mpeg`.
9. **ETag revalidation.** Store the ETag beside every cached page and detail row; send `If-None-Match` and keep the cached body on 304. ETags are opaque, per-URL and short-lived.
10. **Cursor pagination.** Follow `nextCursor` until `null`; never construct a cursor, persist one across a filter change, or assume `total` exists. Use `limit=200` for bulk hydration.
11. **Capability gating.** Fetch `/server/info` after login, cache for the session, ignore unknown capabilities and keys, and hide M3/M4 surfaces when the capability is absent. Never branch on `version`.
12. **Playback telemetry.** Batch ten events or thirty seconds, generate a stable `eventId` per play, retry with backoff, and accept that duplicates are counted, not rejected. Never block the player on telemetry. Report `positionMs` (the playhead offset) with each event so `GET /server/playback` can offer a cross-device resume position; events without it resume at `msPlayed`.
13. **Clock and backoff.** Parse timestamps as UTC (`Z`), send UTC, tolerate +/-60 s skew, and use exponential backoff with jitter for 429, 500, 502, 503 and network errors, capped at 60 s. Reads may serve stale cache; playlist writes are online-only through the single-edit routes, and `POST /playlists/mutations` is available for a client that needs to replay a batch (§8.4).

## 15. Recommendations

The M4 surfaces. They are additive to v1, gated by the `recommendations` capability and
`features.recommendations`, and derived on read: no table, no model, no external service. Sections
1–14 keep their numbering because other documents link to them by number.

| Surface | Request | Rows |
| --- | --- | --- |
| Radio | `GET /recommendations/radio?seedType=track\|album\|artist&seedId=…` | Up to `limit` (default 20, maximum 50). A `track` seed never appears; an `album` or `artist` seed is a similarity source, not a ban. |
| Forgotten favourites | `GET /recommendations/forgotten` | Played at least once, last play older than 30 days, most-played first, oldest play breaking ties. |
| Discovery | `GET /recommendations/discovery` | Never played, nearest the genres and album artists the account plays most (recency-weighted), newest addition first within a match. |

Every row is `{track, reason}`. `reason` is one of `similar_to`, `because_you_play` and
`rediscover`, and the client states it: a list that cannot explain its order is a list the owner
will not trust with the library ([ADR-0012](../adr/0012-recommendations-approach.md)).

Ranking is deterministic for a given library and history:

1. **Similarity** (`similar_to`) — same album, then same album artist, then same genre,
   then release year within ±10. For a track seed whose `track_features` row is `done`, the
   candidates those predicates produce are ordered first by cosine similarity over the stored
   512-dim embedding (same analysis window only; unscored candidates last, then the metadata
   order, then id), and the metadata order decides alone when the seed track has no comparable
   `done` row. Album and artist seeds keep the metadata order. The row shape is unchanged
   (ADR-0012 signal 1, 2026-12-10).
2. **Listening history** (`because_you_play`) — the recency-weighted play score
   `Σ exp(-Δt / 30 days)`, highest first.
3. **Untouched** (`rediscover`) — never played, or not played for 30 days, least recently played
   first.

Each stage is queried with its own `LIMIT` and the rows are merged and de-duplicated in memory, so
answering 20 rows never scans a whole play history into the response.

Cold start degrades instead of failing. With no play history, radio fills from metadata and labels
the fill `rediscover`, Discovery returns the newest never-played tracks as `rediscover`, and
Forgotten favourites returns an empty list — an unplayed track is not forgotten. In an empty
library Forgotten favourites and Discovery answer `200` with `{items: []}`; radio answers `404`
instead, because its seed id is required input and a library with no tracks contains none. A seed
id the library does not contain answers `404 not_found`; an unknown `seedType` or missing `seedId`
answers `400 invalid_request`.

## 16. Soulseek acquisition (opt-in, ADR-0031)

This surface is off by default (`SOULSEEK_ENABLED=false`): `/server/info` omits the `soulseek`
capability and `features.soulseek` is false, every `/soulseek/*` operation answers 404
`not_found` with `details.reason: soulseek_disabled` before spending its rate-limit bucket, and
the worker runs no Soulseek queue or sweep. When enabled, the server talks to an operator-run
slskd companion (`SOULSEEK_BASE_URL`, `SOULSEEK_API_KEY`); an unreachable companion answers 503
`service_unavailable` with `details.reason: soulseek_unavailable`. The desktop never calls slskd
directly and gates the Downloads page on both the capability and the feature flag.

**Search is asynchronous.** `POST /soulseek/searches` with `{query}` (1–200 characters, trimmed)
returns 202 with `{searchId, query, state: "running", results: [], truncated}` and `Retry-After: 1`.
Poll `GET /soulseek/searches/{searchId}`; `state` becomes `"complete"` when the network search
times out (about 15 seconds of quiet) and `results` grows while running. Each result is one
downloadable audio file filtered to `limits.allowedCodecs` and `limits.maxUploadBytes`,
de-duplicated on `(username, remote filename, size)` and deterministically ordered (free upload
slot first, lossless before lossy, higher bitrate, shorter queue, larger file, then username and
file name), capped at 200; `truncated` says whether matches were filtered out or cut by the cap.
`id` is a deterministic 32-hex hash of `(username, remote filename, size)`; `filename` is the
sanitised base name and `folder` the sanitised remote directory. Remote paths are never returned
for use as a path and never trusted by the server. A search id the companion does not know
answers 404 `not_found`.

**Download is a durable server record.** `POST /soulseek/downloads` with `{searchId, resultId}`
re-resolves `resultId` against the companion's stored search (a client cannot supply a remote
path or size), checks free space (409 `conflict` with `details.reason: insufficient_storage`) and
the ten-active-download cap (429 `rate_limited` with `details.reason: too_many_active_downloads`
and `Retry-After: 30`), and creates a record. If an active record already exists for that result,
the same record is returned with 202. Download records are read from `GET /soulseek/downloads`
(newest first, `limit` 1–200, default 50) and `GET /soulseek/downloads/{downloadId}`; poll while
any record is in an active state (`queued`, `downloading`, `validating`,
`awaiting_confirmation`, `importing`).

A record moves through those states to `succeeded`, `failed` or `cancelled`:

- `queued` → `downloading`: the worker asks slskd to download the file; `bytesTransferred` and
  `progress` update while the peer queues or transfers it.
- `validating`: the completed file is moved into server staging and checked for the peer-reported
  size, allowed container/codec by magic bytes, duration/sample-rate/channel limits, full ffmpeg
  decode (with the same silent FLAC repair as an upload) and sha256 duplicate detection. A
  failure ends `failed` with a stable `error.code` (`download_failed`, `size_mismatch`,
  `unsupported_codec`, `file_damaged`, `track_too_long`, `sample_rate_too_high`,
  `channels_unsupported`, `import_failed`, `confirmation_expired`, `internal_error`), a message,
  and no track or library file.
- `awaiting_confirmation`: a lossless file that passed validation but whose spectrum suggests a
  lossy source. `warnings` carries `{code: "suspected_lossy_source", message, detectedCutoffHz}`;
  nothing is indexed yet. `POST /soulseek/downloads/{downloadId}/confirm` (202) continues to
  `importing`; `cancel` discards it; an unanswered record expires after 48 hours with
  `confirmation_expired`.
- `importing`: the file became a synthetic upload and `import.upload` job (the existing pipeline,
  including dedupe, indexing, metadata and enrichment); `progress` mirrors the import job. On
  success the record is `succeeded` with `trackId` and `alreadyInLibrary` true when the digest
  already existed (the existing track is returned and no second file is written).
- `POST /soulseek/downloads/{downloadId}/cancel` (200) cancels a queued/downloading/validating/
  awaiting-confirmation record, asks slskd to cancel its transfer and removes staged bytes; an
  already cancelled record is returned unchanged; `importing`, `succeeded` and `failed` answer 409
  `conflict`. `POST /soulseek/downloads/{downloadId}/retry` (202) resets a `failed` or `cancelled`
  record to `queued`; any other state answers 409.

Rate limits: `POST /soulseek/searches` 30/min per account and `POST /soulseek/downloads` 60/min
per account; the remaining Soulseek reads and actions share the authenticated 600/min read window.

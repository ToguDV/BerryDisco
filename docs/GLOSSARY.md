# Glossary

Domain vocabulary for BerryDisco. Use these words with these meanings in code, docs, UI copy,
and commit messages. Where a word is overloaded in the wider music-software world, the note
explains what we deliberately chose.

## Library and catalogue

| Term | Meaning here | Note |
| --- | --- | --- |
| **Library** | The whole set of tracks the server knows about, plus their metadata. One library per server, because one user. | Navidrome/Plex speak of "music libraries" per folder; we do not model multiple libraries. |
| **Library root** | `<DATA_DIR>/library`, the directory that contains the original audio files. | Stored paths are relative to it. |
| **Track** | One audio file and its metadata. The primary entity; everything else is a grouping of tracks. | Not "song" in code. UI may say "song" if the copy calls for it. |
| **Album** | A release grouping tracks, identified by `(albumArtist, title, year)` when tags are present. | Compilations have one album and many track artists. |
| **Album artist** | The artist credited for the release as a whole. | A first-class artist, never merged into "artist". |
| **Artist credit** | An artist's participation on a specific track, with an optional role (`main`, `featured`, `remixer`, `composer`). | Many-to-many; do not collapse to a single string. |
| **Genre** | A canonical classification with a stable slug, plus aliases. | Normalised (`drum-and-bass`); never a free-text column on the track. |
| **Smart collection** | A saved set of rules evaluated into a track query; stored as `playlists` with `isSmart = true` and `rules` JSONB. | Not a separate table or concept in the UI. See ADR-0006. |
| **Playlist** | A manually ordered list of tracks owned by the user. | Smart collections and playlists share a UI surface but not a storage shape. |
| **Duplicate** | Two files with the same SHA-256. | The same song in FLAC and MP3 is **not** a duplicate; it is two tracks. |
| **Needs review** | A collection of tracks whose metadata confidence is `low`. | A workflow, not a status column on the track. |
| **Enrichment** | Facts fetched from MusicBrainz for one artist, album or track automatically in the background worker (or by an explicit refresh), with Deezer as the strict-name fallback for facts, artist photos, album covers and popularity and Wikipedia/Wikidata (English, then Spanish) for biographies, cached in `metadata_enrichments` and shown beside stored tags. | Enabled by default (`ENABLE_ENRICHMENT`, ADR-0024, ADR-0026, ADR-0027, ADR-0028, ADR-0029); provider recorded beside the data (`source`, `deezerId`, `descriptionSource`, `popularity`); background lookup with retry windows in `metadata_enrichment_attempts`; artist photos and album covers are content-addressed under `derived/enrichment/artist/` and `derived/enrichment/album/` and served by `GET /artists/{artistId}/image` and `GET /albums/{albumId}/cover`; display-only, never written to tags or files, never fetched in the import transaction. |
| **Lyrics** | A track's lyric text fetched on demand from public keyless providers — LRCLIB primary (synced LRC + plain text), lyrics.ovh fallback (plain text) — cached in `track_lyrics` and shown in the Now Playing lyric view and live subtitle. | On by default (`ENABLE_LYRICS`, ADR-0032); display-only, never written to tags or files; `not_found` suppression 30 days and `unavailable` 15 minutes live in `track_lyrics_attempts`; cascade-deleted with the track. |
| **Metadata confidence** | `high` (tags complete), `medium` (some fallback), `low` (filename heuristics used). | Drives the "Needs review" collection. |
| **Organise library** | The explicit, opt-in action that renames/moves files to the canonical tree. | Off by default; never runs implicitly. See ADR-0005. |
| **Scan** | Indexing files already on disk under a configured library root, without moving them. | Distinct from **import** (bytes arriving). |
| **Rescan** | Rebuilding the index from the filesystem; the recovery path when the database is lost. | Play history is not recoverable this way. |

## Files and media

| Term | Meaning here | Note |
| --- | --- | --- |
| **Original** | The uploaded file exactly as received, byte for byte. | Never rewritten, except by an explicit tag-write action (M3+). |
| **Derived** | Any file the server produces: cover thumbnails, transcoded audio, waveforms. Disposable. | Lives in `<DATA_DIR>/derived`, keyed by content hash. |
| **Inbox** | Staging directory for in-flight and recently completed uploads. | GC'd after 48 h; not a library location. |
| **Chunk** | A slice of an upload (8 MiB default), addressed by index for resumability. | Idempotent per index. |
| **Upload session** | The server-side record of a resumable upload: expected size, received bytes, hash. | Expires after 48 hours of inactivity. |
| **Import job** | The worker task that turns a completed upload (or a scan) into tracks. | Has its own status and warnings; not the same as the upload. |
| **Direct play** | Serving the original file as-is because the client can decode it. | The default and fastest path. |
| **Transcode** | Converting to a client-compatible format. A cached derivative in M4, never a live proxy in the MVP. | `ffmpeg`, keyed by `(sha256, profile)`. |
| **Range request** | HTTP `Range: bytes=…` used for seek and progressive start. | 206 or 416; proxied unbuffered, never gzip'd. |
| **TTFB** | Time to first byte of a stream. | Target < 300 ms on LAN. |
| **Sidecar** | A file next to the audio carrying extra data (e.g. `.lrc` lyrics, `.jpg` cover). | Read, never written by the MVP. |

## Playback and analytics

| Term | Meaning here | Note |
| --- | --- | --- |
| **Play event** | An append-only record that a track was played: when, how long, from which device, completed or skipped. | The raw material for stats and recommendations. |
| **Skip** | A play event where `msPlayed / durationMs < 0.25`. | Derived at query time; not a stored flag. |
| **Session** | A listening stretch: events from one device with gaps < 30 min. | Used for co-listening signals. |
| **Queue** | The client's ordered upcoming tracks. Client state, not server state in the MVP. | Server-side queue is not modelled. |
| **Resume point** | Last playback position per track, per device. | `GET /server/playback` in M3. |
| **Stats** | Aggregated play history: counts, top artists, listening time, library composition. | M3. Derived with SQL, no counter columns. |
| **Recommendation** | A suggested track or collection with an explicit `reason` (`similar_to`, `because_you_play`, `rediscover`). | M4; see ADR-0012. |

## API and client

| Term | Meaning here | Note |
| --- | --- | --- |
| **Contract** | `docs/api/openapi.yaml`, hand-maintained; generated types and the desktop route table come from it (ADR-0014). | The single source for the desktop client. |
| **Capability** | A string in `GET /server/info` describing a feature the server supports (`upload.chunked`, `stats.v1`). | Clients feature-gate on capabilities, never on version comparison. |
| **Cursor** | Opaque pagination token encoding `(sortKey, id)`. | Not an offset; stable under inserts. |
| **Idempotency key** | Client-supplied header making a creating POST replay-safe for 24 h. | Required on uploads and playlist mutations. |
| **Access token** | 15-minute JWT held in memory by the client. | Never written to disk in the renderer. |
| **Refresh token** | 30-day opaque token, rotated on use, stored hashed server-side. | Reuse revokes the whole family. |
| **Token family** | The chain of rotated refresh tokens descended from one login. | Revoked together on reuse detection. |
| **Device** | A client installation identified by a stable `deviceId`, shown in the device list. | Not a browser session. |

## Operations

| Term | Meaning here | Note |
| --- | --- | --- |
| **Server** | The deployed BerryDisco backend (api + worker), as opposed to the client. | "Instance" is acceptable in user-facing copy. |
| **Operator** | The person running the deployment. Same human as the user in v1, but a different role. | Matters for docs tone and permissions. |
| **Ready** | `/health/ready`: DB reachable, queue reachable, data dir writable, schema compatible. | Liveness (`/health`) checks only the process. |
| **PUID / PGID** | Host UID/GID the container runs as, so bind-mounted files keep sane ownership. | Linux/NAS only. |
| **derived cache** | See **Derived**. Safe to delete at any time. | Rebuilt on demand. |
| **Restore drill** | Practising `pg_dump` + restic restore on a clean host. | Part of the release checklist. |

## Words we avoid

| Avoid | Use instead | Why |
| --- | --- | --- |
| "account", "workspace", "tenant" | "server", "library" | Implies multi-user, which this product explicitly is not. |
| "song" in code | "track" | A track is a file + metadata; a song is a cultural object. |
| "sync" for client reads | "cache", "revalidate" | There is no bidirectional sync (ADR-0007). |
| "cloud", "backup on our servers" | "your server", "your backup" | Nothing is hosted by us. |
| "AI-powered" | name the actual method ("audio features", "embedding similarity") | The method is the honest claim. |

# 0005 — Audio storage layout and streaming

- **Status:** Accepted
- **Date:** 2026-12-05
- **Affects:** `apps/api/src/routes/stream`, `apps/worker`, `deploy/`
- **Amended by:** [0021](0021-transcode-cache.md) (2026-12-10) — the transcode cache has a
  `media.derivative` job, a served derivative and an opt-in switch. The storage layout, the
  "cache, not a proxy path" rule and "originals never move" are unchanged.

## Context

Self-hosters care about their files. They already have a folder tree, they rsync it, they may
mount it in other players (Plex, VLC, a car stereo's USB stick). The database can be rebuilt;
the bytes cannot.

At the same time, playback must feel instant: tapping a track should produce sound in
< 300 ms on LAN, with seeking that does not download the whole file. Clients are Chromium
(Electron) and ExoPlayer (Android), which support MP3, AAC/M4A, FLAC, Opus, Vorbis, WAV —
but not ALAC, APE, WMA, or DSD.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Human-readable library tree + `derived/` cache, served with HTTP Range** | Files stay usable outside BerryDisco; rebuildable index; seeking free; no transcoding cost for the common case; `rsync`-friendly | Filenames must be sanitised; moving files outside the app desyncs the index (needs rescan) |
| B. Content-addressed blobs (`ab/cd/sha256`) | Immutable, dedup by construction, no path policy | Users cannot browse their own music; migration off BerryDisco is a tool; hardlinks/rsync workflows break |
| C. Live transcoding of everything to Opus/AAC | Uniform output, small bandwidth | CPU cost per listener; loses lossless; adds TTFB; Pi cannot keep up; pointless for already-compatible files |
| D. HLS/DASH segments | Adaptive bitrate, best mobile behaviour over poor networks | Segmenting + playlist management + disk churn; unnecessary for whole-file on-demand music |
| E. Store audio in Postgres `bytea` | Single backup unit | Terrible for 700 MB files, WAL bloat, no OS page cache for ranges |

## Decision

**Originals live under `data/library/{AlbumArtist}/{Album}/{trackNo:02d} {Title}.{ext}` with
sanitised names; `data/derived/` holds disposable derivatives (covers, later transcodes);
`data/inbox/` is staging for in-flight uploads. `GET /tracks/{id}/stream` serves the original
file with `Range`, `ETag`, `Accept-Ranges: bytes`.**

- Paths are stored **relative** to the library root and resolved through a single
  `resolveLibraryPath()` that rejects traversal and symlinks escaping the root.
- Import **never moves existing files** when scanning an existing library (in-place index);
  only uploaded files are placed in the canonical tree.
- Derivatives are keyed by content hash (`derived/cover/{sha256[0:2]}/{sha256}.jpg`), so
  re-importing the same album does not duplicate artwork.
- Transcoding is a **cache, not a proxy path** (M4): the worker produces
  `derived/transcode/{sha256}/{profile}.{ext}`, then the API either serves it or 302s to it.
  The implemented choice is "serves it" ([ADR-0021](0021-transcode-cache.md)).
  Until M4, unsupported codecs are rejected at import with `unsupported_codec` and the client
  shows a clear explanation — better than a silent failure at play time.
- Downloads (`/download`) and streams share the same path resolution but differ in
  `Content-Disposition` and caching headers.

## Consequences

**Positive**
- Users can `scp`, `rsync`, or mount the tree in another player at any time.
- Playback TTFB is disk-bound, not CPU-bound; a Pi 5 streams FLAC comfortably.
- A total DB loss is a rescan, not a data loss event (play history excluded).

**Negative / accepted costs**
- Tag edits in the client do **not** rewrite file names (BY DESIGN; renaming is an explicit
  "organise library" action in M3, off by default). We accept a mismatch between tags and
  filenames in exchange for never silently moving a user's files.
- ~~**M1 limitation:** `PATCH /tracks` updates the index only.~~ **Amended by
  [ADR-0015](0015-tag-writeback.md) (Proposed 2026-12-05, Accepted 2026-12-10):** `PATCH /tracks` now writes the tags
  into the file through a `tags.write` job, and the superseded `sha256` moves to
  `track_content_hashes` so dedupe identity survives the changed bytes. The rest of this ADR is
  unchanged: an edit still never renames or moves the file.
- Renaming/organising requires filesystem case-insensitivity handling (SMB/NTFS mounts) and a
  collision policy (` (2)` suffix). Documented, tested.
- No dedup across different encodings of the same song (only identical bytes dedupe via sha256).

**Follow-up**
- Enforce an extension + MIME allow-list at upload: `flac, mp3, m4a, aac, ogg, opus, wav, aiff`.
- Reject files > 2 GB and > 4 h duration with explicit error codes.
- Nightly `library.gc` job drops `derived/` entries with no owning track and reaps stale
  `inbox/` directories older than 48 h.
- Document the SMB/NFS caveat: filesystem must be case-sensitive or collisions are resolved by
  suffix, and `fsync` semantics on network mounts are weaker.

## Revisit if

Users routinely serve >5 concurrent streams (not a single-user scenario, but hosting for
friends appears on the roadmap horizon) or DSD/large multichannel support becomes a hard
requirement (then HLS + a dedicated transcode worker).

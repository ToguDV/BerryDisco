# 0015 — Tag write-back to audio files

- **Status:** Accepted (2026-12-10)
- **Date:** 2026-12-05
- **Affects:** `apps/worker` (`tags.write`), `apps/api/src/repositories/tracks.ts`,
  `packages/db` (migration 0005), `packages/contracts`, `docs/api`. **Not** `deploy/`: the writer
  is plain JavaScript, so the image and its dependencies are unchanged.
- **Amends:** [0005](0005-audio-storage-and-streaming.md) — the "M1 limitation" bullet that makes
  `PATCH /tracks` index-only.
- **Resolved:** the owner confirmed the behaviour through the 30-day dogfood, completed
  satisfactorily and recorded on 2026-12-10 (ROADMAP M2 owner record). The implementation and its
  tests are in the tree: `apps/worker/src/tags/` (ID3, FLAC and MP4 writers plus the atomic
  temp-file `write.ts`), `apps/worker/src/tag-write.ts`, `apps/api/test/integration/tags.test.ts`
  and `apps/worker/test/integration/tag-reaper.test.ts`. Tag write-back is therefore M1 scope as
  decided here, not an early M3 item.

## Context

`PATCH /tracks/{id}` edits the index. The file keeps its old tags, so a full rescan puts the old
values back and `PRODUCT_SPEC` P1 ("delete the database, rescan, get the same library") is false
for edited tracks. That was the largest product hole of M1: the user fixes a title, the worker
rescans, the fix disappears with no error.

The fix must not break the two invariants the storage design rests on ([ADR-0005](0005-audio-storage-and-streaming.md)):

1. **The filesystem is the payload.** A tag edit must survive `DELETE FROM tracks` + rescan.
2. **Files are never moved or renamed by an edit.** `tracks.file_path` is unchanged by this work.

It must also not break dedupe: `tracks.sha256` is `UNIQUE` and every import path (`import.upload`,
`import.scan`, `POST /uploads`) trusts it to answer "have I already got these bytes". Writing a tag
changes the bytes, so the stored digest stops matching the file on disk unless something is done.

`ffmpeg` is present on the development host but **not** in the runtime image: `deploy/Dockerfile`
installs only `ca-certificates`. There is no `FFMPEG_PATH` setting in `packages/config` in this
checkout, so no code path may assume ffmpeg exists.

## Options considered

### Writer

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Hand-written per-format writer** (chosen) | No new runtime dependency; no licence decision; byte-level control over what is preserved; ~600 lines for three containers; `music-metadata` (already a dependency) is an independent reader to verify the result | We own the format edge cases; MP4 sample-offset shifting is the risky part |
| B. `node-taglib-sharp` 6.0.3 | Mature TagLib# port, reads and writes MP3/FLAC/M4A/OGG | **LGPL-2.1-or-later** while [ADR-0013](0013-license.md) is still Open; it writes **in place** (`Abstractions.File` truncates and rewrites the existing path), so the temp-file + `rename()` guarantee would still have to be built around it; adds `iconv-lite`, `os-locale`, `uuid` |
| C. `ffmpeg -c copy` | Every container | Not in the runtime image: adding it is a deploy-topology change (AGENTS §2.7/§3) and ~80 MB; a muxer round-trip rewrites the whole file, so "preserve bytes we do not own" becomes "trust the muxer", and ALAC/APE inputs the product rejects could not be written |
| D. Keep it index-only | Zero risk | The product gap this ADR exists to close; contradicts P1 |

Choosing B would silently decide the licence question in ADR-0013 and still need our own atomic
layer, so it buys less than it appears to.

### Dedupe identity after the bytes change

| Option | Verdict |
| --- | --- |
| **A. Row digest is authoritative for the new bytes; old digests move to `track_content_hashes`** (chosen) | Re-import of the edited file matches `tracks.sha256`; re-import of a pre-edit copy matches the history row and resolves to the same track, so an old copy is still recognised instead of creating a second row |
| B. Keep the original digest forever, never update it | The row would claim a digest that no file has. `import.scan` skips a file whose `file_path` is known, so nothing breaks immediately, but `GET /stream` ETags lie and a re-import of the edited bytes creates a duplicate row |
| C. Hash only the audio payload | Requires a per-format definition of "audio payload" (MP3 frames live between two tags, MP4 samples are addressed by tables), cannot reuse the upload digest, and breaks `POST /uploads`' client-supplied `sha256` contract. Rejected |

## Decision

**`PATCH /tracks/{id}` stays the only route. It writes the index inside the request and enqueues a
`tags.write` job that rewrites the file's embedded tags from the committed row. `tracks.sha256`
becomes the digest of the current bytes; the previous digest is recorded in `track_content_hashes`
and still resolves to the same track.**

### 1. Formats

| Container | Written | Ownership set | Everything else |
| --- | --- | --- | --- |
| MP3, ID3v2.3/v2.4 | Yes | `TIT2`, `TPE1`, `TPE2`, `TALB`, `TRCK`, `TPOS`, `TYER` (2.3) / `TDRC` (2.4), `TCON` | Unknown frames kept verbatim; ID3v1 and APE trailers left untouched; ID3v2.2 → `unsupported` |
| FLAC | Yes (Vorbis comment block) | `TITLE`, `ARTIST`, `ALBUMARTIST`, `ALBUM`, `TRACKNUMBER`, `DISCNUMBER`, `DATE`, `GENRE` | Other comment fields (ReplayGain, MusicBrainz ids, encoder) kept in order; STREAMINFO, PICTURE, SEEKTABLE, PADDING kept; audio frames copied byte-for-byte |
| M4A / MP4 (non-fragmented) | Yes (`moov.udta.meta.ilst`) | `©nam`, `©ART`, `aART`, `©alb`, `trkn`, `disk`, `©day`, `©gen` | `covr` and freeform `----` items kept; `moof`/`mfra` (fragmented) → `unsupported` |
| OGG / Opus, WAV, AIFF, APE, WMA, DSF, raw AAC, MP4 with `moof` | **No** | — | `tag_write_status = 'unsupported'` with a stable code, never a silent success |

An unsupported file is **not** an edit failure: the index edit stands (the M1 behaviour) and the
client can say "this format cannot be tagged in place". `tag_write_status` and `tagWriteError` in
the `Track` object make the outcome observable.

### 2. Atomic write protocol

Always to a temporary file in **the same directory** as the target, then `rename()`:

1. `stat()` the target: size, mode, uid/gid. Refuse with `file_missing` if it is gone.
2. Create `.<basename>.berrydisco-<random>.tmp` with `O_WRONLY|O_CREAT|O_EXCL`, mode `0600`.
3. Plan the new bytes from a streaming reader (`read(start, length)`); only tag regions (64 MiB)
   and the MP4 `moov` box (128 MiB) are buffered. Audio bytes are copied in 256 KiB chunks, so
   memory stays O(tag) for a 700 MB FLAC.
4. Write, hashing the output as it is produced; `chmod` the temp file to the original mode;
   `chown` is attempted and `EPERM` is ignored (a non-root process cannot hand a file to another
   owner; the rename keeps the caller's ownership).
5. `fsync()` the temp file, verify it by reading the tags back with `music-metadata` and comparing
   to the row, delete it and fail with `verify_failed` if they differ.
6. `rename()` over the target (atomic on the same filesystem, so no `EXDEV`), then `fsync()` the
   directory best-effort; some network filesystems reject directory fsync and that is not fatal.
7. **mtime is the write time, not the original.** A file-sync tool must be able to see the change;
   preserving mtime would hide a same-size edit from rsync/Syncthing. `atime` is likewise not
   preserved. `tracks.updatedAt` already records the edit.

Never write in place, never touch the path, never create a second copy of the audio next to the
original. A concurrent `GET /stream` holds an open descriptor on the old inode and reads a
consistent old snapshot to EOF; a crash before `rename()` leaves the old file intact and an orphan
`*.tmp` that `library.gc` removes after one hour. Out of space (`ENOSPC`) or a read-only mount
(`EROFS`) fails the job; the temp file is unlinked and the row records `disk_full` or `read_only`.

### 3. Dedupe identity

`tracks.sha256` is the digest of the bytes currently on disk and is still `UNIQUE`. Migration
**0005** adds:

```sql
ALTER TABLE tracks
  ADD COLUMN tag_write_status text NOT NULL DEFAULT 'none'   -- none|pending|running|written|failed|unsupported
  ADD COLUMN tag_write_error text,                            -- stable code when failed/unsupported
  ADD COLUMN tag_write_revision integer NOT NULL DEFAULT 0,   -- bumped by every PATCH
  ADD COLUMN tag_write_sha256 text,                           -- digest the in-flight write will produce
  ADD COLUMN tag_write_at timestamptz,                        -- last successful write
  ADD COLUMN tag_write_claimed_at timestamptz;                 -- claim time, drives the gc reaper

CREATE TABLE track_content_hashes (
  sha256 text PRIMARY KEY,
  track_id uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  superseded_at timestamptz NOT NULL DEFAULT now()
);
```

The write commits in one transaction: insert the old digest into `track_content_hashes`, delete the
new digest from it (a write can legitimately return to an older value), and `UPDATE tracks SET
sha256 = $new, file_size = $size, tag_write_status = …`. Every duplicate lookup — `POST /uploads`,
`import.upload`, `import.scan`, `indexFile` — now asks `tracks.sha256` **or** `track_content_hashes`
through one helper (`findTrackIdByContentHash`), so the three cases behave as:

| Case | Result |
| --- | --- |
| Re-import of the same file after write-back | Matches `tracks.sha256`; `duplicate_track`, same `trackId`, no new row, uploaded copy discarded |
| Re-import of the pre-edit copy | Matches `track_content_hashes`; recognised as the same track, no new row, uploaded copy discarded (the on-disk file keeps the edited bytes) |
| Duplicate upload of the edited file | Matches `tracks.sha256`; `alreadyExists: true` on `POST /uploads`, no bytes transferred |

### 4. Where the write happens

`PATCH` commits the index and returns `200` with the `Track` (`tagWriteStatus: "pending"`) in the
same request; the file is written by a pg-boss job, never by the request handler.

- Queue `tags.write`, payload `{ trackId, revision }`, registered in `QUEUES` and therefore created
  by `startBoss` with the existing policy (3 retries, exponential backoff, 1 h expiry).
- The client polls `GET /tracks/{id}` (or its list) for `tagWriteStatus`. No new status code and no
  new endpoint; the two fields are additive inside v1.
- `tag_write_revision` is compared **after** the temp file is written and **before** the rename: if
  a newer `PATCH` landed, the temp file is discarded and the job fails as transient, so a slow
  write cannot overwrite newer values. The residual window is the `rename()` itself.
- Retryable: `EBUSY`, `EAGAIN`, `EINTR`, `ETXTBSY`, `EIO`, `EMFILE`, revision-superseded. Terminal:
  `EROFS`, `EACCES`/`EPERM` (`read_only`), `ENOSPC` (`disk_full`), `ENOENT` (`file_missing`),
  unsupported container, verification failure. Terminal errors stop the retries and set
  `tag_write_status`, so a read-only library produces one clear failure per edit, not a retry storm.
- Enqueue failure does not fail the request: the row is already `pending`, the API logs a warning,
  and `library.gc` re-enqueues rows whose `pending` state (or, for `running`, whose
  `tag_write_claimed_at`) is more than ten minutes old.
  The same sweep is the crash recovery for the window between `rename()` and the digest update: if
  `tag_write_sha256` is set and the file hashes to it, the row adopts it; if the file still hashes
  to `tracks.sha256`, the write did not happen and the job is re-sent.

### 5. Precedence

After a successful write the file's tags and the row agree, with one rule: **the file is the single
source of truth for tags; the row is a projection of it, plus a queue for pending writes.** A
rescan therefore keeps the edit because the edit is in the file. While a write is `pending` or
`failed`, the index value wins locally (the user sees their edit) and the rescan would restore the
file's value — the honest, observable state that `tagWriteStatus` exists to report.

## Consequences

**Positive**
- P1 becomes true for editable formats: `DELETE FROM tracks` + `import.scan` yields the edited
  library, not the pre-edit one.
- Dedupe identity survives tag writes; five years of re-uploads still produce one row.
- No new runtime dependency, no change to the image, no licence decision made by accident.

**Negative / accepted costs**
- We maintain ~600 lines of format code and their fixtures. An unknown MP4 layout (non-iTunes
  `meta`, encrypted `senc`, odd atom order) fails verification and is reported as `unsupported`
  rather than risking the file.
- Every edit rewrites the file, so mtime changes and file-sync tools see a new version. That is
  intended.
- Writing consumes the same disk as the file; `disk_full` is a real outcome and is reported, not
  retried forever.
- A digest history table grows by one row per edit that changes a tag. Trivial.
- Bytes written by an external tag editor after our write (i.e. outside BerryDisco) are not
  adopted until the file is re-imported; the row's digest then no longer matches the file until the
  next rescan, which is the pre-existing "the filesystem is authoritative" behaviour.

## Follow-up
- OGG/Opus (`VORBIS_COMMENT` packet) and WAV (`LIST/INFO`) are the next two formats; both fit the
  same plan/segment writer.
- An "organise library" action (M3) can reuse the writer for path changes; it must not reuse this
  atomic protocol for renames without a case-insensitive collision policy.
- Measure p95 write time for a 700 MB FLAC before claiming anything in the docs.

## Revisit if
A fourth container is needed, or a real file fails verification in a way that suggests the
hand-written writer is the limiting factor — then ADR-0013 must be settled first and
`node-taglib-sharp` becomes a candidate behind the same temp-file + `rename()` layer.

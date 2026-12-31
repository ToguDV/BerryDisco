# 0025 — Import integrity checks and silent FLAC repair

- **Status:** Accepted
- **Date:** 2026-12-14
- **Area:** Media
- **Affects:** `docs/api/openapi.yaml`, `docs/api/API.md`, `packages/contracts`, `apps/worker`,
  `apps/api`, `apps/desktop`
- **Amended by:** [0031](0031-soulseek-acquisition.md) (2026-12-31) — Soulseek downloads reuse
  this validation and FLAC repair before a file enters `import.upload`, with one advisory
  suspected-lossy spectral check that holds a download for user confirmation; upload validation
  is unchanged.

## Context

An upload is assembled from chunks and checked against its sha256 before the worker indexes it.
That proves the bytes arrived as sent, not that the audio stream decodes: a truncated FLAC, a
file with a corrupt frame or a damaged MP3 can pass size and checksum checks and then enter the
index as unplayable. The library already relies on `ffmpeg` in the runtime image (ADR-0021), so
validating the audio stream costs no new dependency.

The worker must also respect the product rule that existing library files are never rewritten
without an explicit action ([PRODUCT_SPEC](../product/PRODUCT_SPEC.md) P1). A damaged upload is
new bytes in the import path, so repairing it there is not a silent rewrite of an existing
library file; a rescan of existing files is a different action and must stay read-only.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. Validate with `ffmpeg -f null` only, without `-xerror` | Simple | `ffmpeg -f null` exits 0 on decoder errors, so corrupt files pass the check; rejected because it misses the failure it is meant to find |
| B. Validate, then lossy re-encode MP3/AAC when decoding fails | Could recover some damaged lossy files | Changes lossy audio irreversibly and degrades quality; the user did not ask for a transcode; a repaired lossy file is not the file that was uploaded |
| C. Repair during library rescan | Fixes existing files too | Rewrites the user's existing files without an explicit action, against P1; a scan becomes a mutating batch job |
| D. Validate with `-xerror`, then silently repair only FLAC by lossless re-encode and validate again | Catches corrupt audio before indexing; recovers decodable streams in the lossless format without quality loss; leaves lossy files alone; no new dependency | Adds decode CPU time to every import; a repair changes the digest and size; only FLAC can be repaired |

## Decision

**Option D: validate every upload after chunk assembly and checksum verification, before
indexing, and silently repair only FLAC when validation fails.**

1. **Validation.** After `detectAudio` and before decoding, `preflightTrackLimits()` reads the
   file's metadata with `skipCovers` and rejects an over-limit duration, sample rate (> 768 kHz)
   or channel count (> 8) as non-retryable `import_failed` (`track_too_long`,
   `sample_rate_too_high`, `channels_unsupported` messages) without spawning ffmpeg. Unparseable
   metadata is ignored so corrupt files still reach decode validation and repair; a metadata
   read timeout stays retryable `parse_timeout`. `parseTrack` uses the configured
   `maxTrackDurationSec` (default 14 400 s), not a hard-coded 4 h. The worker then runs the
   existing `ffmpeg` binary with a hardened spawn and this argument shape:

   ```text
   -nostdin -hide_banner -loglevel error -nostats -xerror \
     -protocol_whitelist file -f <demuxer from our own detection> \
     -threads <MEDIA_THREADS> -t <maxTrackDurationSec> \
     -i <absolute staged path> -map 0:a:0 -f null -
   ```

   The demuxer comes from our own container detection, not from the filename extension; decoder
   `-threads` (default 1) and `-t` (default 14 400 s) are placed before `-i` so they cap the
   decode. A non-zero exit, a signal or any decoder error means the file is corrupt. Healthy
   files are unaffected and are indexed as before. The spawn does not read stdin, uses the
   `file` protocol only, and writes no output file.
2. **Silent FLAC repair.** If validation fails for a non-infrastructure reason and the detected
   container/codec is FLAC, the worker attempts a lossless repair: it re-encodes the decodable
   stream to a temporary `.repaired-<uuid>.flac` beside the staged upload in
   `data/inbox/<uploadId>/` with:

   ```text
   -y -nostdin -hide_banner -loglevel error -nostats -protocol_whitelist file -f flac \
     -threads <MEDIA_THREADS> -t <maxTrackDurationSec> \
     -i <absolute staged path> -map 0 -map_metadata 0 -c:a flac \
     -threads <MEDIA_THREADS> -c:v copy -f flac <temporary output>
   ```

   The output is then validated with the same decode check (again capped). If valid, the
   temporary file is moved into `library/` through the normal indexing path and indexed with its
   new `sha256` and size; tags and the embedded cover are preserved by `-map_metadata 0` and
   `-c:v copy`. Any failure deletes the temporary file.
3. **Failure.** If repair fails, or validation fails for a non-FLAC format (there is no lossy
   re-encode of lossy formats), the import job fails with `error_code: file_damaged`. That code
   is non-retryable. The upload list shows the row as **Damaged** with a one-line message that
   the file is damaged and could not be repaired. Actual input decode/encode failures and a
   missing or empty repaired output with no infrastructure code are the only `DamagedFileError`
   outcomes.
4. **Rescan stays read-only.** Library rescan does not auto-repair existing library files. P1
   forbids rewriting a user's existing files without an explicit action.
5. **Infrastructure errors are not file damage.** Spawn errors (including `ENOENT` for a missing
   binary), validation/repair/recheck timeouts (the spawn's own wall-clock timer → `ETIMEDOUT`),
   external signal kills (including `SIGKILL`; `timedOut: false` with the signal, while
   `timedOut: true` is set only when the spawn timer fired), ffmpeg infrastructure stderr
   markers (`ENOSPC`, `EACCES`, `EROFS`, `EIO`, `ENOMEM`, `EMFILE`), and failed `stat`/SHA-256
   reads with a non-`ENOENT` filesystem error are `IntegrityUnavailableError`. `importUpload`
   maps that to retryable `import_failed`, never `file_damaged`. A validation timeout or signal
   kill never triggers the FLAC repair pass.
6. **No new dependency.** `ffmpeg` is already in the runtime image; this decision adds no
   package, no service and no container layer; `MEDIA_THREADS` (default 1) and
   `maxTrackDurationSec` (default 14 400 s) cap both ffmpeg passes while up to
   `WORKER_CONCURRENCY` imports run concurrently.

The trade-off accepted: every import pays a full decode pass (and a repair encode after a FLAC
failure) on the worker's CPU, in exchange for not indexing files that cannot be decoded and
recovering decodable FLAC streams without touching lossy formats or existing library files.

## Consequences

**Positive**

- Corrupt or truncated uploads fail before a `tracks` row exists, with a stable non-retryable
  `file_damaged` code the client can show as Damaged.
- Decodable FLAC streams recover losslessly, keeping tags and embedded artwork, and the repaired
  file is indexed with the digest and size of the bytes actually stored.
- No new dependency, package or service; the check reuses the existing `ffmpeg` runtime.
- Healthy files follow the original import path; infrastructure failures still retry as
  `import_failed` instead of being misclassified as damage.

**Negative / accepted costs**

- Import latency grows by one full decode per file, and a repair adds a full FLAC encode; large
  FLAC imports become more CPU-bound on the worker, with up to four concurrent imports each
  bounded by `MEDIA_THREADS` and `maxTrackDurationSec`.
- A repaired upload has a different `sha256` and size from the bytes the client sent; the client
  sees the stored track's new digest, and re-uploading the pre-repair bytes repairs them again to
  the same stored digest and dedupes against the existing track (same `trackId`, no second row or
  file).
- Only FLAC is repaired; a damaged MP3, AAC or other lossy upload ends in `file_damaged` and the
  user must re-upload a good copy. Silent repair has no separate "repaired" status in the list.
- Decoder strictness depends on the shipped `ffmpeg` version; a future upgrade can change which
  files are classified as damaged. Large corrupt files add decode work before failing.
- Existing damaged files in the library still require a future explicit repair action; rescan
  does not fix them.

**Follow-up work**

- ~~Add `file_damaged` to the contract's `ImportError.code` enum, update `docs/api/API.md` and
  regenerate types (done in the same change as this ADR).~~ **Done 2026-12-14.**
- ~~Implement the hardened spawn, demuxer handoff, temporary repaired file with atomic replace,
  and the `ENOENT` distinction in the worker import path.~~ **Done 2026-12-14** (plus
  `MEDIA_THREADS`/`-t` caps, preflight limit ordering and infrastructure classification).
- ~~Add tests for healthy files, corrupt FLAC repaired with preserved tags/cover and new digest,
  corrupt non-FLAC failing as `file_damaged` without retry, corrupt FLAC whose repair fails,
  and missing `ffmpeg` retrying as `import_failed`.~~ **Done 2026-12-14** (32 unit and 11
  integration cases, including timeout, external signal kill, ENOSPC and preflight limits).
- ~~Add the desktop error line and upload-row copy for `file_damaged` (Damaged, non-retryable).~~
  **Done 2026-12-14** (`UploadRowItem.test.tsx`, `lib/errors.test.ts`, `lib/upload-summary.test.ts`).

No open engineering follow-up remains for this slice; an explicit rescan repair action stays
under Revisit if.

## Revisit if

The `ffmpeg` binary is removed from the worker image, decode validation becomes too slow for the
reference host's import target, other lossless formats (ALAC, WAV/FLAC-in-container) need repair,
or operators need an explicit rescan repair action (a separate decision, because it rewrites
existing library files).

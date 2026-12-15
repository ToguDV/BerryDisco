# 0025 — Import integrity checks and silent FLAC repair

- **Status:** Accepted
- **Date:** 2026-12-14
- **Area:** Media
- **Affects:** `docs/api/openapi.yaml`, `docs/api/API.md`, `packages/contracts`, `apps/worker`,
  `apps/api`, `apps/desktop`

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

1. **Validation.** The worker runs the existing `ffmpeg` binary with a hardened spawn and this
   argument shape:

   ```text
   -nostdin -hide_banner -loglevel error -nostats -xerror \
     -protocol_whitelist file -f <demuxer from our own detection> \
     -i <absolute path> -map 0:a:0 -f null -
   ```

   The demuxer comes from our own container detection, not from the filename extension. A
   non-zero exit or any decoder error means the file is corrupt. Healthy files are unaffected and
   are indexed as before. The spawn does not read stdin, uses the `file` protocol only, and
   writes no output file.
2. **Silent FLAC repair.** If validation fails and the detected container/codec is FLAC, the
   worker attempts a lossless repair: it re-encodes the decodable stream to a temporary FLAC file
   with:

   ```text
   -map 0 -map_metadata 0 -c:a flac -c:v copy -f flac
   ```

   The output is then validated with the same decode check. If valid, the repaired file replaces
   the upload's staged file and is indexed with its new `sha256` and size; tags and the embedded
   cover are preserved by `-map_metadata 0` and `-c:v copy`.
3. **Failure.** If repair fails, or validation fails for a non-FLAC format (there is no lossy
   re-encode of lossy formats), the import job fails with `error_code: file_damaged`. That code
   is non-retryable. The upload list shows the row as **Damaged** with a one-line message that
   the file is damaged and could not be repaired.
4. **Rescan stays read-only.** Library rescan does not auto-repair existing library files. P1
   forbids rewriting a user's existing files without an explicit action.
5. **Infrastructure errors are not file damage.** An unavailable `ffmpeg` binary (spawn
   `ENOENT`) is an infrastructure error: the job fails with retryable `import_failed`, never
   `file_damaged`.
6. **No new dependency.** `ffmpeg` is already in the runtime image; this decision adds no
   package, no service and no container layer.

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
  FLAC imports become more CPU-bound on the worker.
- A repaired upload has a different `sha256` and size from the bytes the client sent; the client
  sees the stored track's new digest, and a pre-repair copy uploaded later is treated as a new
  file unless its digest matches the repaired file.
- Only FLAC is repaired; a damaged MP3, AAC or other lossy upload ends in `file_damaged` and the
  user must re-upload a good copy. Silent repair has no separate "repaired" status in the list.
- Decoder strictness depends on the shipped `ffmpeg` version; a future upgrade can change which
  files are classified as damaged. Large corrupt files add decode work before failing.
- Existing damaged files in the library still require a future explicit repair action; rescan
  does not fix them.

**Follow-up work**

- Add `file_damaged` to the contract's `ImportError.code` enum, update `docs/api/API.md` and
  regenerate types (done in the same change as this ADR).
- Implement the hardened spawn, demuxer handoff, temporary repaired file with atomic replace,
  and the `ENOENT` distinction in the worker import path.
- Add tests for healthy files, corrupt FLAC repaired with preserved tags/cover and new digest,
  corrupt non-FLAC failing as `file_damaged` without retry, corrupt FLAC whose repair fails,
  and missing `ffmpeg` retrying as `import_failed`.
- Add the desktop error line and upload-row copy for `file_damaged` (Damaged, non-retryable).

## Revisit if

The `ffmpeg` binary is removed from the worker image, decode validation becomes too slow for the
reference host's import target, other lossless formats (ALAC, WAV/FLAC-in-container) need repair,
or operators need an explicit rescan repair action (a separate decision, because it rewrites
existing library files).

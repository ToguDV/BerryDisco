# 0021 — Transcode cache: a `media.derivative` job, a served derivative, an opt-in switch

- **Status:** Accepted
- **Date:** 2026-12-10
- **Affects:** `docs/api/openapi.yaml`, `docs/api/API.md`, `packages/config`, `packages/db`,
  `packages/fs`, `apps/api/src/routes/stream.ts`, `apps/worker`, `deploy/Dockerfile`, `.env.example`
- **Amends:** [ADR-0005](0005-audio-storage-and-streaming.md) — the storage layout is unchanged
  (`derived/` stays disposable cache), and this ADR decides the missing half: who produces the
  transcode, what the API does with it, and when the server accepts the four codec families.

> **Client note (2026-12-14):** [0023](0023-desktop-only-client.md) removed the Android client.
> The cache decision is unchanged; the Android verification and client references below are the
> dated record of a client that is no longer shipped.

## Context

v1 rejects ALAC, APE, WMA and DSD at import with `unsupported_codec`
([PRODUCT_SPEC](../product/PRODUCT_SPEC.md) AC-21) because neither shipping client decodes them:
Chromium in Electron has no ALAC, APE, WMA or DSD decoder, and ExoPlayer has no APE or DSD. That
rejection is honest, but it means a user whose library is ALAC cannot use the product at all.

The M4 scope in [ROADMAP](../product/ROADMAP.md) already names the shape:
`derived/transcode/{sha256}/{profile}.{ext}`, a `media.derivative` queue, the API serving or
redirecting the derivative, and LRU eviction under a size cap. [ADR-0005](0005-audio-storage-and-streaming.md)
adds the binding constraint: transcoding is a **cache, never a proxy-only path**, so a play never
waits for ffmpeg. It also fixes the storage rule: originals never move, and derivatives are keyed
by content hash so re-importing the same bytes reuses the work.

Two things were genuinely undecided: whether import may accept those codecs at all (AC-21 says it
may not in M1 terms), and whether the API 302s to the derivative or serves it. A third, smaller
choice is how ffmpeg enters the deployment: the image is `node:22-bookworm-slim` and ships no
media binaries.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A — Live transcode on the stream path | No cache to size, no disk cost | TTFB becomes CPU-bound; a Pi cannot keep up; every seek restarts the encoder; ADR-0005 and D4 forbid it |
| B — Worker job writes `derived/transcode/{sha256}/{profile}.{ext}`, API **serves** it with the same Range/ETag machinery | One code path for original and derivative; `Range`, `304`, `416` and `HEAD` already work; no second authenticated URL to invent; clients keep one `streamTrack` call | The API owns two byte sources; `Content-Type` and size now depend on cache state |
| C — Same job, API **302-redirects** to a derivative URL | The API never opens the file; a reverse proxy could serve it | The redirect target needs its own auth story (or an unguessable token), both clients must follow redirects with a bearer header, and `Range` re-validation doubles the route surface |
| D — `ffmpeg-static` npm package instead of a distribution binary | One `pnpm install`, no apt layer, reproducible per lockfile | ~70 MB of committed binary per platform in the dependency tree, licensing review, and the desktop build already avoids native payloads it does not need |
| E — Accept the four codecs only through a manual CLI backfill, import keeps rejecting them | Smallest change to AC-21 | The user still cannot add an ALAC album, which is the milestone's whole point |

## Decision

**Option B, gated by `TRANSCODE_ENABLED` (default `false`).** The worker produces
`derived/transcode/{sha256}/{profile}.{ext}` from a `media.derivative` pg-boss job; the API serves
the derivative from `GET /tracks/{trackId}/stream` (and `HEAD`) when it exists, and the original
bytes otherwise. `GET /tracks/{trackId}/download` always returns the original, because that route
is the contract's "give me the file I own" surface.

The rules that come with it:

1. **Opt-in, not a silent behaviour change.** With `TRANSCODE_ENABLED=false` the server is exactly
   the v1 server: `wma`, `ape`, `dsf` stay outside `limits.allowedCodecs` and ALAC in `.m4a` is
   rejected at import with `unsupported_codec` (AC-21 unchanged). With it enabled, those
   extensions join the allow-list, `features.transcodeCache` becomes `true`, `transcode.cache`
   is advertised in `capabilities`, and an accepted track is enqueued for a derivative.
2. **One profile, chosen by input codec.** `aac-160` (AAC-LC, 160 kbit/s, `.m4a`, `audio/mp4`) is
   the only profile in this slice: both clients decode it, and it is ~1/8 of a DSD64 bitrate.
   The profile is part of the path so a second one is additive, but an unused profile table is
   speculative and is not shipped.
3. **The derivative never blocks a play.** A missing derivative is served as the original with an
   `x-berry-audio-source: original` header and the job is enqueued; the next play gets
   `x-berry-audio-source: derivative` plus `x-berry-transcode-profile`. AC-21's play-time
   behaviour is therefore intact until the derivative exists, which is what the milestone asked
   for.
4. **Bounded cache, LRU by mtime.** `TRANSCODE_CACHE_MAX_MB` (default 4096) caps the cache. Every
   successful read touches the derivative's mtime; after each product and during `library.gc`,
   the oldest files are removed until the total fits. A derivative whose `sha256` no track owns
   any more is an orphan and is reaped after an hour, like an orphan cover.
5. **ffmpeg is a runtime dependency of the worker image.** `deploy/Dockerfile` installs the
   distribution `ffmpeg`; `FFMPEG_PATH` overrides the binary and `MEDIA_THREADS` is passed as
   `-threads`. This job runs at `batchSize: 1`. Since ADR-0025 up to four concurrent imports also
   spawn ffmpeg decode validation and FLAC repair (each capped by `MEDIA_THREADS` and
   `maxTrackDurationSec`), so the single-flight derivative encode stays bounded beside them.

The trade-off accepted: enabling the cache changes import acceptance and doubles the audio bytes
on disk for the affected tracks, in exchange for those libraries becoming playable without a
live-transcode TTFB penalty.

## Consequences

**Positive**
- An ALAC/APE/WMA/DSD library is usable after one derivative per track; the second play is a
  file read, not an encode (ROADMAP M4 exit criterion 3).
- The cache is disposable by construction: delete `data/derived/transcode`, play again.
- No new stateful service, no new table, no schema migration ([ADR-0003](0003-postgres-only-state.md)).
- `Range`, `206`, `304` and `HEAD` work on derivatives without a second route.

**Negative / accepted costs**
- +~90 MB in the worker image, and ffmpeg's licensing/patent posture is the distribution's, not
  npm's; the image is the same for api and worker, so the API container carries the binary too.
- A derivative can be served with a stale `Content-Type` for one request after a re-import changes
  the original digest; the weak ETag carries the derivative digest, so clients revalidate.
- Enabling the switch is a binary compatibility change for a script that expected ALAC to fail.
  It is opt-in for that reason, and the capability string tells clients which mode they reached.
- The derivative is lossy for lossless inputs. A future `flac` profile can be added per track;
  nothing in the path assumes one.
- The derivative has been exercised through HTTP and byte-level checks (MP4 `ftyp`, `Range`
  against the derivative size) and through a real `ffmpeg`, not by playing it on a physical
  Android device; that verification is owner-deferred (2026-12-10) and must not be described as
  done.

**Follow-up work**
- Promote `TRANSCODE_ENABLED` to the default once a play of a derivative has been measured on the
  reference host (stream TTFB target in [TESTING](../qa/TESTING.md) §6) and the cache cap has been
  sized against a real ALAC library.
- ~~The clients map `limits.allowedCodecs` to picker extensions through a hand-written table in
  `apps/desktop/src/shared/codecs.ts` and `apps/mobile/src/features/upload/domain/codecAllowList.ts`;
  neither maps `wma`, `ape` or `dsf` yet, so those three cannot be selected from a client today
  (`.m4a`/ALAC can). Adding the mappings and their tests is client work, not a server change.~~
  **Done 2026-12-11** (A18): `codecs.ts`/`codecAllowList.ts` map alac/wma/ape/dsf and
  `codecs.test.ts` / `codecAllowList.test.ts` assert the advertised-only offer.
- Desktop and Android clients may offer the original download for a transcode-only track; the
  `/download` route already gives it to them.
- Audio analysis (`essentia.js`) shares the same "worker writes `derived/`" shape but is a separate
  ADR and a separate queue.

## Revisit if

A Pi 5 cannot produce a derivative fast enough to feel like a cache (>1× real time per track), the
cache cap cannot be made to fit a realistic ALAC library on a 2 GB VPS, or a client ships native
ALAC/APE/DSD decoding and the derivative becomes dead weight.

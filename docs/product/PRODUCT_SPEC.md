# Product Specification

> Status: **Accepted** (2026-12-05) · Scope: M0–M4 · Owner: product
>
> This document says **what** BerryDisco is and what it refuses to be. **How** it is built lives
> in [`../ARCHITECTURE.md`](../ARCHITECTURE.md); the HTTP contract lives in
> [`../api/API.md`](../api/API.md). Where this file and the architecture disagree, one of them is
> a bug and both change in the same pull request.

---

## 1. Vision

BerryDisco is a music server you run yourself, for one person, with the acquisition loop inside
the app instead of around it. You point a Docker Compose file at a disk, open the Electron
desktop client, upload audio from wherever the file happens to be, and play it back from the
library the server indexed. It is not a streaming service and not a homelab platform: it is the
shortest path between "I have this file" and "I am listening to it", with the library staying as
plain files on your own disk. Two things separate it from Navidrome — **upload from the client**
and, later, **play history that produces recommendations** — and the MVP ships only the first.

## 2. Problem statement

Navidrome builds its library by scanning folders that already exist on the server. That single
design choice produces a chain of behaviours, and the chain is what "clunky" means:

1. **Acquisition leaves the application.** To add music you download a file on one machine, find
   the server's music directory (SMB mount, `scp`, `rsync`), copy it there, then wait for a scan
   or trigger one. The gap between "I have this album" and "I can play it" is four manual steps
   across three tools, none of which knows about the others.
2. **There is no per-file feedback.** A scan is one aggregate operation. A file that fails to
   parse is skipped, and "skipped" is the whole error message: no file name in the UI, no error
   code, no retry, no way to tell a corrupt FLAC from a duplicate.
3. **Correcting metadata is a detour.** Tags are fixed with an external tag editor on the
   filesystem, and the server only notices on the next scan. Whether the fix propagated is
   unobservable from inside the app.
4. **History is recorded but not used.** Play counts and scrobbling exist (the exact surface
   varies by release; not verified for every version), but nothing in the server answers "what
   should I play next from the 12,000 tracks I already own". The library is a museum with a
   search box.

The product consequence is a specific list of behaviours, not a feeling:

| Behaviour | Navidrome | BerryDisco |
| --- | --- | --- |
| Add a file sitting on the laptop | Copy to server folder, then scan | Drag into the client; server reports per-file state |
| See why one file failed | Aggregate scan result | Row in the upload/import list with `error_code` |
| Resume an interrupted upload | Not applicable (no upload) | Resume from the last acknowledged chunk |
| Fix a wrong title | External tag editor, then rescan | Edit in the client, visible immediately (M3) |
| Ask "what next" | Manual browsing | Ranked from play history + audio features (M4) |

The owner tried Navidrome and left because of item 1. That is the bar.

## 3. Target user

### 3.1 Primary persona — the owner-operator

One person. One account. Full administrative control, and no interest in exercising it.

| Dimension | Detail |
| --- | --- |
| **Environment** | A NAS or a hobby VPS/Pi 5 running Docker Compose. Reverse proxy with TLS (Caddy or an existing Traefik). Possibly Tailscale instead of a public port. 1–2 GB RAM available for this stack. |
| **Library** | 2,000–50,000 files, 60 GB–1.5 TB (≈ 30 MB per FLAC; a 5 MB MP3 library of the same track count is ~10× smaller). Ripped CDs, Bandcamp/Bleep purchases, some voice memos that should not be there. Tags are 70% good, 20% patchy, 10% absent. |
| **Devices** | A laptop at work (headphones, 8 h/day) and a desktop at home, both running the same Electron client. No smart speaker, no car head unit, no browser client in the MVP. |
| **Skills** | Can write a `docker-compose.yml`, read a container log, open a terminal when told exactly what to type. Cannot debug a Postgres migration and will not learn. |
| **Patience** | Wants sound within 5 minutes of `docker compose up`. Will read one page of docs; will not read five. |
| **Budget** | Already pays for the server; will not pay a subscription for the client. |
| **Failure response** | If it breaks twice in a week, it is replaced by whatever worked before. There is no support ticket, no second chance. |

What this persona will not do: configure a message queue, mount an SMB share, run a scan
schedule in cron, hand-edit ID3 tags for 40 files, or accept "check the logs" as an answer.

### 3.2 Anti-persona — the family member or friend you would share with

Someone who wants to listen to your library without running anything. Deliberately out of scope
for the entire roadmap through M4.

Why, concretely: supporting them requires a second account, per-user playlists and play history,
per-user permissions on tracks, revocation that a non-owner can trigger, a sharing-link surface
with its own expiry/abuse rules, and a support relationship with someone who did not choose the
software. Every one of those contradicts the auth model in
[ADR-0004](../adr/0004-single-user-auth.md) (one account from env, no signup) and the "one
compose file, one backup" constraint in [ADR-0003](../adr/0003-postgres-only-state.md). The
honest answer to "can my partner use it?" is **run a second instance**; that stays true until a
new ADR says otherwise.

## 4. Jobs to be done

Format: *when … I want … so that …*. Ordering is priority.

1. **JTBD-1** When I have a new album as FLAC on my laptop, I want to drag it into the app and see
   each file's state, so that I do not have to think about folders, mounts, or SSH.
2. **JTBD-2** When I have a single track in a download folder or on a USB stick, I want to add it
   from the app and see where it landed, so that casual additions reach the library instead of a
   forgotten folder.
3. **JTBD-3** When an upload stalls at 60% on a bad connection, I want it to resume without
   re-sending the whole file, so that a 700 MB FLAC over a home uplink is viable at all.
4. **JTBD-4** When the tags are wrong or missing, I want to fix title/artist/album in the client
   and see the change immediately, so that I do not need a tag editor plus a rescan.
5. **JTBD-5** When I upload the same album twice, I want the server to tell me it is already
   there, so that five years of uploads does not produce duplicate albums.
6. **JTBD-6** When I sit down at work, I want to reach any track in three actions (browse, search,
   play), so that listening is faster than opening a streaming service.
7. **JTBD-7** When my library is large and old, I want it to surface what I have not played in
   months, so that 2k files do not become a museum. *(M3 stats, M4 recommendations — not MVP.)*
8. **JTBD-8** When I deploy on a fresh VPS, I want to be listening within five minutes, so that
   the setup cost does not exceed the value of the first album.

## 5. Product principles

Each principle has a consequence that can be tested. A principle without one is decoration.

| # | Principle | Testable consequence |
| --- | --- | --- |
| P1 | **The library is the user's data, not ours.** | Delete the database, run the rescan job against `data/library`, and the track/album/artist list is identical (play history excepted). Tag edits are written into the file's embedded tags for MP3 (ID3v2.3/2.4), FLAC and M4A/MP4 ([ADR-0015](../adr/0015-tag-writeback.md)); for the other allowed containers the edit stays in the index and `Track.tagWriteStatus = "unsupported"` says so, so the gap is observable rather than silent. Any feature that needs bytes to exist only in Postgres is rejected at review. |
| P2 | **Upload is a product path, not an admin script.** | Every accepted file reaches a terminal state (`succeeded`, `partial` or `failed`, with a stable `error_code` when it failed) visible in the client within 5 minutes on a LAN. A file with no terminal state after 5 minutes is a P1 bug, not an edge case. |
| P3 | **One user, one library, no tenancy.** | No endpoint in [`../api/openapi.yaml`](../api/openapi.yaml) accepts a user identifier, and no library query is scoped by user. A second account is a schema migration plus an ADR, not a config flag. |
| P4 | **One client: the Electron desktop app.** | The v1 client surface is the desktop app and nothing else; a second client, including a browser UI, is a scope change requiring a new ADR, and the CORS allow-list stays empty by default so no browser origin is served ([ADR-0023](../adr/0023-desktop-only-client.md)). |
| P5 | **Deterministic before clever.** | Every collection and genre bucket shipped before M4 is explainable by a stored tag or a stored rule; the UI can show *why* a track is there. No model runs in M1–M3; M4 adds features before it adds similarity. |

## 6. Scope by milestone

M0 is this documentation set; it ships nothing executable.

| Milestone | In scope | Deferred, with destination |
| --- | --- | --- |
| **M0 — Documentation** | Product spec, roadmap, architecture, ADRs, API contract, design system, ops/security/QA docs, mockups | Everything executable |
| **M1 — Backend MVP** | Fastify API + worker + Postgres in Compose; auth (account seeded from env at boot); upload → import pipeline; library read API (tracks/albums/artists/genres); playlists and smart collections (CRUD, item order, rule evaluation); Range streaming; play-event ingestion (no stats surface yet); CLI for password reset and library rescan; frozen `/api/v1` contract | The client (M2), text search (M3), stats surfaces (M3), transcoding (M4) |
| **M2 — Client MVP** | The Electron desktop client: server connect, login + refresh, single/folder upload with progress and resume, browse, play with seek and queue, playlist create/reorder and smart-collection rules form, batched play-event capture | Auto-update (M3), search (M3), stats surfaces (M3) |
| **M3 — Library UX** | Text search, play stats surfaces, resumable-upload polish, playback polish (shuffle/repeat), "organise library" (rename to canonical tree), multi-device resume between desktop installs; owner-requested post-1.0 slices shipped 2026-12-14: opt-in MusicBrainz metadata enrichment ([ADR-0024](../adr/0024-metadata-enrichment.md)) and upload-integrity validation with silent FLAC repair ([ADR-0025](../adr/0025-import-integrity-repair.md)) | Audio analysis (M4), transcoding (M4), recommendations (M4) |
| **M4 — Analysis and recommendations** | Audio feature extraction (`essentia.js`), transcode cache for ALAC/APE/WMA/DSD, recommendation surfaces built on features + play history | Anything that adds a stateful service; cloud enrichment as a default |
| **M5 — Acquisition (opt-in, post-M4)** | Server-side Soulseek search and download through an operator-run slskd companion, validated through the upload import pipeline with an advisory suspected-lossy confirmation (ADR-0031). Off by default (`SOULSEEK_ENABLED=false`); bundled as the `soulseek` compose profile or external | Sharing the library back to Soulseek peers; multi-provider acquisition; automatic quality thresholds; any request that downloads without the user choosing a result |

### 6.1 Deferral register

Every deferral names where the item went and why. "Later" is not a reason. Rows whose
Moved cell begins **Owner-only** in this section register the deferral decisions — one row
per item, blocked on something only the owner can supply (a device, a certificate, a
specification, owner data, a hardware run, or a visible-window run). Operational owner
blocks (branch protection, GHCR visibility, the security mailbox, public ACME/DNS, NAS mounts,
hosted-runner observation) are registered in the document that owns them; each carries a one-line
index row at the end of this table pointing at that document, which remains the precise record.
Other documents link to this section (§6.1) or to the owning document;
[TESTING §11.1](../qa/TESTING.md) is the cross-linking register on the QA side.

| Item | Moved | Reason |
| --- | --- | --- |
| Text search (`GET /search`) | M1 → M3, **shipped in the API and the desktop client** (2026-12-10) | Browse + cursor pagination + trigram filters cover the 2,000-track reference library of §10.1 (the 20k/60k-track numbers in [LOAD_TEST](../qa/LOAD_TEST.md) §7.5 are stress measurements). Search ranking needed tuning time that did not gate upload/play, so the path was reserved in the contract and M3 added it: ranked `tsvector` + `pg_trgm`, grouped results with one cursor per group. |
| Playlists and smart collections | **In the MVP** (promoted 2026-12-05) | Owner decision: a library without playlists is not a music app, and the schema was already designed for it. Cost accepted: ~1 week across M1/M2. Offline editing of playlists is not planned ([ADR-0023](../adr/0023-desktop-only-client.md)). |
| Play history surfaces and stats | Surfaces M1 → M3; capture from M2 | Stats screens with < 100 plays are noise, so the UI waits. But the *events* are cheap and idempotent (one batched endpoint, deduped on `(deviceId, eventId)` — [ADR-0007](../adr/0007-client-state-and-offline.md)), and waiting would throw away the M2 dogfood month — the exact data that should rank M3 work and seed M4 recommendations. Decision: capture from M2, surface in M3. If the M2 client slips, capture slips with it; no backfill is invented. |
| Recommendations | → M4 | Ranking a library of 200 tracks is meaningless. Needs M2 upload working and M3 play history, plus audio features for cold-start tracks ([ADR-0012](../adr/0012-recommendations-approach.md), accepted 2026-12-10; the three surfaces and the `track_features` backfill shipped, and ranking on the stored embedding closed 2026-12-10: track-seeded `similar_to` orders by cosine similarity over `track_features.embedding` within the metadata candidate set, falling back to metadata similarity when the seed track has no comparable `done` row — evidence `apps/api/test/integration/recommendations.test.ts` («ranks track-seeded similar_to by embedding cosine…»); command `TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_lane_gates pnpm vitest run apps/api/test/integration/recommendations.test.ts`). |
| Transcode cache (ALAC, APE, WMA, DSD) | → M4, **shipped opt-in** (2026-12-10) | Live transcoding costs CPU on a Pi and adds TTFB, so the cache stays behind `TRANSCODE_ENABLED` (off by default, [ADR-0021](../adr/0021-transcode-cache.md)). With the flag off, unsupported codecs are rejected at import with `unsupported_codec` — an honest failure instead of a silent one at play time ([ADR-0005](../adr/0005-audio-storage-and-streaming.md)). The client pickers offer `.wma`/`.ape`/`.dsf`/`.m4a` (ALAC) only when the server advertises those codecs in `allowedCodecs`, which it does only with the cache enabled. Closed 2026-12-11 (A18): `codecs.test.ts` (desktop) asserts the advertised-only offer and the fallback exclusion. |
| Multi-device resume | → M3, **shipped in the API and the desktop client** (2026-12-10) | Needs play events and per-device last-position. Both exist: `GET /server/playback` and the additive `positionMs` on the event; the desktop player offers another install's position as a one-shot toast that seeks. |
| Shuffle and repeat modes | → M3, **shipped in the desktop client** (2026-12-10) | MVP playback is queue + seek. Shuffle needs a seeded order and a definition of "previous" after a shuffle; both are specified in `design/DESIGN.md` §5.5 and implemented in `apps/desktop/src/renderer/src/store/player.ts` with the state machine's tests. |
| Auto-update (Electron) | → M3, **shipped in the desktop client** (2026-12-10) | M2 shipped an installer; the update channel and the rollback story are [ADR-0022](../adr/0022-desktop-auto-update.md). Builds stay unsigned (owner exception), so an update installs only after the explicit unsigned-build dialog. |
| Upload bandwidth cap (and client chunk tuning) | **Owner-only.** → post-1.0, **deferred by the owner** (2026-12-10) | Per-file retry shipped with the M3 upload engine: two files in flight and three attempts per network step (`UploadEngineOptions` in `apps/desktop/src/main/upload-engine.ts`, `MAX_ATTEMPTS = 3`), and the chunk size is the server's 8 MiB from the upload session, so there is no client-side chunk tuning left to do. A cap needs a specified setting — a rate, whether it is per client or per server, and what happens to a transfer already in flight — before there is anything to implement; a hard-coded client throttle would be an invented number. Nothing on the wire changes when it lands. |
| "Organise library" (rename files to canonical tree) | → M3, **shipped in the API and the desktop client** (2026-12-10) | Renaming user files is destructive, so the action is explicit: a dry-run plan, a typed confirmation, and the server never moves files it did not upload unless the user asked for the action ([ADR-0005](../adr/0005-audio-storage-and-streaming.md)). The desktop surface is the Organise page (`OrganisePage.tsx`): the dry run lists the capped plan's `from` → `to` entries and moves nothing, a zero-move plan shows `Library organised`, a failed plan or apply shows an error banner with Retry, and apply becomes available only after typing `ORGANISE` (`canApplyOrganise` in `lib/organise.ts`). The E2E journey `organise: the dry-run moves nothing and apply waits for the typed word` covers the gate. |
| Metadata enrichment (MusicBrainz / Deezer / Wikipedia / Wikimedia) | → M3, **shipped** (2026-12-14, enabled by default 2026-12-22, automatic background backfill 2026-12-22, artist biographies/photos 2026-12-22, Deezer/Wikipedia fallback 2026-12-22) | [ADR-0024](../adr/0024-metadata-enrichment.md), [ADR-0026](../adr/0026-enrichment-default-on.md), [ADR-0027](../adr/0027-automatic-enrichment.md), [ADR-0028](../adr/0028-artist-metadata-and-photos.md), [ADR-0029](../adr/0029-fallback-enrichment-providers.md): on by default (`ENABLE_ENRICHMENT=true`), `ENABLE_ENRICHMENT=false` omits the capability `enrichment.musicbrainz`, sets `features.externalEnrichment` to `false` and stops the worker sweep; `ENRICHMENT_CONTACT` falls back to the project URL when empty, and an explicit contact must be non-placeholder, single-line printable-ASCII and at most 200 characters after trim. The worker backfills the cache automatically (`enrichment.fetch`, with 30-day `not_found` / 15-minute `unavailable` attempt windows) and the three `POST /artists/{id}/enrich`, `/albums/{id}/enrich`, `/tracks/{id}/enrich` routes remain as manual refresh. MusicBrainz is primary; when it has no match or is unavailable, Deezer supplies fallback facts, artist photos, album covers and fans/albums counters on an exact normalised-name match (homonyms rejected), and Wikipedia/Wikidata (English, then Spanish) supplies a biography; provenance is stored beside the data (`source`, `deezerId`, `descriptionSource`, `popularity`, `image.source`, `cover.source`). Artist enrichment also adds a sanitised biography, aliases, genres, band members, safe links (stored, never fetched) and a cached photo served by `GET /artists/{artistId}/image`; album enrichment adds genres, links and a cached external cover served by `GET /albums/{albumId}/cover` (exact `image/jpeg`/`image/png`/`image/webp`, 2 MiB cap, magic-byte checked, GC-pruned). Nothing is fetched in the import transaction, no Cover Art Archive image is downloaded (its redirects leave the exact allow-list), and only MusicBrainz, Deezer (`api.deezer.com`, `cdn-images.dzcdn.net`), `en.wikipedia.org`, `es.wikipedia.org`, `www.wikidata.org` and Wikimedia image hosts (`upload.wikimedia.org`, `thumb.wikimedia.org`) run under [SECURITY §6.6](../SECURITY.md); transient upstream 429/5xx are retried up to 4 attempts with exponential backoff/`Retry-After` through the same limiter, and a 15-minute sweep timer retries unavailable lookups. |
| Upload integrity validation and silent FLAC repair | → M3, **shipped** (2026-12-14) | [ADR-0025](../adr/0025-import-integrity-repair.md): every assembled upload runs a metadata limit preflight and a hardened `ffmpeg` decode validation before indexing, capped by `MEDIA_THREADS`/`maxTrackDurationSec`; a repairable FLAC is losslessly repaired and re-indexed with its new digest while rescan stays read-only. Unrecoverable or non-FLAC corrupt files fail as non-retryable `file_damaged`; infrastructure failures (missing binary, timeout, signal kill, filesystem error) retry as `import_failed`. |
| Song lyrics (LRCLIB → lyrics.ovh, synced view in Now Playing) | → post-1.0, **shipped** (2026-12-31) | [ADR-0032](../adr/0032-lyrics.md): on-demand lookup (no library-wide backfill) from public keyless providers with a strict normalised name + duration match, cached in `track_lyrics` with 30-day `not_found` / 15-minute `unavailable` attempt windows and a dedicated 1 req/s outbound limiter; `ENABLE_LYRICS=true` by default (`false` removes the capability, `features.lyrics`, both routes and the `lyrics.fetch` queue); full synced lyric view plus a one-line live subtitle in the Now Playing overlay. Evidence: `apps/api/test/integration/lyrics.test.ts`, `apps/worker/test/integration/lyrics.test.ts`, `packages/lyrics/src/{lrc,providers,present}.test.ts`, `apps/desktop/src/renderer/src/components/NowPlayingLyrics.test.tsx` and `NowPlaying.test.tsx`. |
| TOTP second factor | → post-1.0 | Designed for in ADR-0004, disabled row shown in the UI. Single-user server behind TLS has a smaller threat surface than the work implies. |
| Prometheus `/metrics` | → M3, **shipped opt-in** (2026-12-10) | `METRICS_ENABLED=true` plus a mandatory `METRICS_TOKEN`; the route is not registered while the flag is off. Logs plus `/health/ready` are enough to operate one instance without it ([ADR-0011](../adr/0011-observability-and-backups.md)). |
| Read-only web player (PWA) | → beyond M4 | Competes for maintenance with the desktop client for a use case it already covers, and a browser surface changes the auth and CORS boundary ([ADR-0023](../adr/0023-desktop-only-client.md)). Open question in [`../ARCHITECTURE.md`](../ARCHITECTURE.md) §12. |
| Code signing and notarisation (macOS Developer ID, Windows certificate) | **Owner-only.** **deferred by the owner** (2026-12-10), M2 packaging | An acquisition problem, not an engineering one: there is no certificate for either platform, so every artefact ships unsigned (`mac.identity: null`, `notarize: false`). The status table lives in [`../ops/CI_CD.md`](../ops/CI_CD.md) §8.2 and the artefact rows in [`../qa/TESTING.md`](../qa/TESTING.md) §2 — no document may describe a build as signed, notarised or accepted by an OS installer until one is. |
| Visible-window first-paint timing (packaged desktop app) | **Owner-only.** Not scheduled; the hidden packaging smoke is closed evidence for launch only ([TESTING §7.4](../qa/TESTING.md)) | Exact missing thing: one visible-window run timing spawn → first paint on a reference machine. The owner must run it: ADR-0020 forbids visible windows in agent or unattended runs, and the hidden smoke seam never composites, so no agent-run number can close this. Registered from [TESTING §11.1](../qa/TESTING.md) |
| Pi 5 reference measurement | **Owner-only.** Secondary reference host (§10.1), not yet run | Exact missing thing: a Pi 5 (8 GB) run of the import/browse numbers in [TESTING §6](../qa/TESTING.md). This host has no Pi 5, and §10.1 forbids extrapolating the VPS/capped-stack numbers to it. Registered from [TESTING §11.1](../qa/TESTING.md) |
| Visual baselines on the bundled faces (A8) | **Owner-only.** Step (1) closed 2026-12-12: both token faces are bundled (`font-src 'self'`, OFL licence beside the file) and `visual.spec.ts` asserts the bundled Inter body and Bricolage Grotesque headings resolve. Steps (2)–(3) need a composited window an agent may not map (ADR-0020). A hosted `--project=visual` job is prohibited and will not be added ([TESTING §11.1](../qa/TESTING.md)) | Exact missing things: (2) all four baselines re-taken from one settled run on the bundled faces, (3) two consecutive `pnpm test:e2e:visual` runs at 0 px diff — both owner-run visible-window steps. Registered from [TESTING §11.1](../qa/TESTING.md) (A8) |
| Recommendation evaluation against real play history | **Owner-only.** M4 exit criterion 4 follow-up ([ROADMAP](ROADMAP.md)) | Exact missing thing: a copy of real `play_events` on the measuring host, split at the same week-8 boundary as the synthetic bench. The synthetic result is closed at fixture scale — 70.0 % completed-only (14/20) at week 8, `pnpm bench:recommendations` ([TESTING §6.2](../qa/TESTING.md)) — and describes generated listening, not the owner's. Registered from [TESTING §11.1](../qa/TESTING.md) |
| Capped analysis sweep (M4 exit 1) (A2) | **Open.** → open, M4 exit criterion 1 ([ROADMAP](ROADMAP.md)) | Exact missing thing: one completed capped sweep record in [TESTING §6.1](../qa/TESTING.md) — achieved tracks/min and ≥95 % coverage from `pnpm seed:real` at the documented 2 000-track scale under the `deploy/loadtest` overlay (sweep triggered by a worker restart). At the measured fixture rate (16.27 tracks/min under the cap) that run occupies the capped stack for ≈2 h of wall-clock time: it is open engineering time, not an owner-supplied credential or device, so it is registered Open here rather than Owner-only. The fixture-scale rate (40 tracks, §6.1) and the 12-track real-music quality sample are closed evidence but do not substitute for it, and exit criterion 1 is not claimed met until the record exists. The 20 000-track run recorded in [LOAD_TEST](../qa/LOAD_TEST.md) stays as a stress case, not the target. Registered from [TESTING §11.1](../qa/TESTING.md) (A2) |
| PUID/PGID on the production data directory (A25) | **Owner-only.** → open, [DEPLOYMENT §12.3](../ops/DEPLOYMENT.md) | Exact missing thing: on the owner's host, the operator-default mismatch (data dir `1000:1000`, container `--user 1001:1001` → `EACCES: permission denied, mkdir '/data/library'`, exit 1) and the matched-uid sequence (one fixture uploaded through `POST /uploads` → chunk `PUT` 204 → `complete` 202 → import `succeeded`, api+worker restart on the same data dir, `GET /tracks/{id}` still 200) against the production data directory. The 2026-12-11 scratch-local run is the local half only (DEPLOYMENT §12.3). Registered from [TESTING §11.1](../qa/TESTING.md) (A25) |
| restic `sftp:` backup/restore against the owner's target (A27) | **Owner-only.** → open, [DEPLOYMENT §12.5](../ops/DEPLOYMENT.md) | Exact missing thing: one `deploy/backup.sh` run against the owner's `sftp:` repository (init/backup/`check`) plus a restore of the library snapshot whose sha256 matches the backed-up track. The 2026-12-11 scratch-SFTP run (sha256-identical restore, DEPLOYMENT §12.3) is the local half only. Registered from [TESTING §11.1](../qa/TESTING.md) (A27) |
| Rollback on a real install (O3) | **Owner-only** — index row | Registered in [`../ops/DEPLOYMENT.md`](../ops/DEPLOYMENT.md) §12.8. Missing thing: a real installed upgrade rolled back and played from. |
| Case-insensitive volume behaviour (O5) | **Owner-only** — index row | Registered in [`../ops/DEPLOYMENT.md`](../ops/DEPLOYMENT.md) §12.8. Missing thing: a case-insensitive filesystem mount. |
| Clean-VPS first play in 5 minutes (O6) | **Owner-only** — index row | Registered in [`../ops/DEPLOYMENT.md`](../ops/DEPLOYMENT.md) §12.2/§12.8 and [ROADMAP](ROADMAP.md) M2 exit 3. Missing thing: a person on a clean VPS, three attempts. |
| Public ACME certificate (O7) | **Owner-only** — index row | Registered in [`../ops/DEPLOYMENT.md`](../ops/DEPLOYMENT.md) §12.8. Missing thing: a public domain with DNS and ports 80/443. |
| SMB/NFS NAS mounts (O8) | **Owner-only** — index row | Registered in [`../ops/DEPLOYMENT.md`](../ops/DEPLOYMENT.md) §6/§12.8. Missing thing: an SMB/NFS mount on the host. |
| GHCR package made public (O9) | **Owner-only** — index row | Registered in [`../ops/CI_CD.md`](../ops/CI_CD.md) §7. Missing thing: the package visibility setting, verifiable only by an anonymous pull. |
| v1.0.0 tag (O10) | **Owner-only** — index row | Registered in [`../ops/CI_CD.md`](../ops/CI_CD.md) §2/§10. Missing thing: the owner's release decision; its upgrade prerequisite is tracked by the upgrade smoke (DEPLOYMENT §12.8). |
| Branch protection settings (O11) | **Owner-only** — index row | Registered in [`../ops/CI_CD.md`](../ops/CI_CD.md) §6. Missing thing: the repository settings edit that requires the named checks. |
| Hosted-runner observation (O12) | **Owner-only** — index row | Registered in [`../ops/CI_CD.md`](../ops/CI_CD.md) §6. Missing thing: an observed hosted run of the jobs this host cannot run. |
| 50 rps browse measurement (O15) | **Owner-only** — index row | Registered in [`../qa/LOAD_TEST.md`](../qa/LOAD_TEST.md) §7.1. Missing thing: a load window above the shipped 600 reads/min rate limit, or an owner decision to raise it for a measurement. |
| Real security mailbox (O16) | **Owner-only** — index row | Registered in [`../SECURITY.md`](../SECURITY.md) §12. Missing thing: a monitored mailbox address the owner supplies. |
| Release-channel ADR (O19) | **Owner-only** — index row | Registered in [ROADMAP](ROADMAP.md) M2 exit 5. Missing thing: the owner's release-channel decision recorded as an ADR. |
| Live Soulseek network verification (A29) | **Owner-only.** → open, [TESTING §11.1](../qa/TESTING.md) | Exact missing thing: one real search plus one completed download and import through the `soulseek` compose profile on the owner's host with the owner's Soulseek account (no credentials belong in the repository). CI tests the flow against an injected fake companion; the live-network half is unverified until that run and is reported as an owner-run step, never claimed from fake tests. |

**Promotions** (owner decisions, recorded here because they change the acceptance surface, not just
a date): on 2026-12-05, **playlists and smart collections were promoted from M3 into the MVP**
(AC-26–AC-29), and **play-event capture moved from M3 to M2** (no stats UI until M3). Offline
editing of playlists, the one deferral that used to follow the playlist promotion, is gone with the
Android client: every playlist write is online-only in the desktop client
([ADR-0023](../adr/0023-desktop-only-client.md)), and the server keeps its batched
`POST /playlists/mutations` route with no client queueing for it.

**Tag write-back** was scheduled as M3 work because it changes the bytes and therefore the dedupe
identity. [ADR-0015](../adr/0015-tag-writeback.md) (Accepted, 2026-12-10, confirmed by the owner
through the M2 dogfood) implements it in M1 for MP3, FLAC and
M4A/MP4 with a superseded-digest history, which keeps P1 true without a second copy of the file.
It is M1 scope, not an early M3 item.

## 7. MVP feature set and acceptance criteria

MVP = M1 + M2. A criterion is only "met" when it is demonstrated on the reference environment
defined in §10.1, not on the developer's laptop. Errors use the envelope and codes from
[`../api/API.md`](../api/API.md) §3; no new endpoint is invented here — the contract is the
source of truth.

### 7.1 First-run server connect

- **AC-01** Given a fresh deployment and a client with no stored server, when the owner enters
  `https://music.example.tld` and taps Connect, then the client confirms reachability via
  `GET /api/v1/health` within 2 s on a 10 Mbit link, asks for credentials, and after login shows
  the server name, API version and `capabilities` from `/server/info` before opening the library.
- **AC-02** Given an unreachable host or a wrong port, when the owner connects, then the client
  fails within 5 s with the URL it tried and a retry action, stores nothing, and does not crash or
  leave a spinner running.
- **AC-03** Given a server whose `/server/info` contains capability keys the client does not know,
  when the client parses the response, then unknown keys are ignored and every known feature still
  works (forward compatibility: clients gate on capabilities, never on version strings).

### 7.2 Login and token refresh

- **AC-04** Given correct credentials, when the owner logs in, then the client holds the 15-minute
  access token in memory only, writes the refresh token to Electron `safeStorage` in the main
  process, and `GET /auth/me` returns the single account.
- **AC-05** Given an expired access token, when any request returns 401 once, then the client
  performs exactly one refresh, retries the original request, and the owner sees no error; ten
  concurrent 401s produce one refresh call, not ten.
- **AC-06** Given a refresh token revoked on another device, when the client refreshes, then it
  receives 401 `invalid_grant` — the same answer for unknown, expired, revoked and reused tokens,
  deliberately indistinguishable so a stolen-token replay cannot tell whether detection fired
  ([`../api/API.md`](../api/API.md) §3.3, [ADR-0004](../adr/0004-single-user-auth.md)) — wipes both
  tokens, lands on the login screen with an explicit message, and leaves no partially
  authenticated UI state. Replaying a rotated refresh token revokes the token family.

### 7.3 Upload: one FLAC and a folder of MP3s, with progress and resume

- **AC-07** Given a 40 MB FLAC, when the owner drops it on the upload surface, then per-file
  progress advances monotonically, the import reaches a terminal `succeeded` or `partial` within 60 s on a LAN, and the track is
  visible in the library without a manual refresh. (40 MB ≈ 6.4 s of transfer at 50 Mbit/s; the
  rest of the budget is decode validation, tag parsing, cover extraction and indexing.)
- **AC-08** Given a folder of 120 MP3s totalling 500 MB, when it is queued, then every file has a
  visible state (`queued`, `uploading`, `importing`, `done`, `failed`), at least two uploads run
  concurrently, aggregate progress equals bytes sent over bytes expected ±2%, and quitting and
  reopening the app resumes the queue instead of losing it.
- **AC-09** Given an upload killed at 60% (network drop or app quit), when it restarts, then it
  resumes from the last acknowledged chunk, total bytes transferred stay within 1.05× the file
  size, and the library contains exactly one copy of the track.
- **AC-10** Given a file above `limits.maxUploadBytes` (2 GiB) or above
  `limits.maxTrackDurationSec` (4 h), when it is selected, then the client refuses before sending
  any bytes, and if the limit is hit server-side anyway the response is 413 `payload_too_large`
  with `details.maxUploadBytes`; an over-long file is accepted for upload and rejected at import
  with the reason on the import record.

Uploads are also validated for corruption after chunk assembly and checksum verification, before
indexing ([ADR-0025](../adr/0025-import-integrity-repair.md)). A repairable FLAC is silently
repaired losslessly and imported with its new digest and size; an unrecoverable or non-FLAC
corrupt file fails as `file_damaged` (non-retryable) and the upload list shows the row as
**Damaged** with a one-line message and no Retry.

### 7.4 Duplicate detection

- **AC-11** Given bytes already in the library, when the same file is uploaded under a different
  filename, then the server returns `alreadyExists: true` with the existing track id, the client
  says "already in your library" with a link to it, and the library gains zero rows and zero files
  on disk (`tracks.sha256` is a unique constraint, not a convention).
- **AC-12** Given the same song in FLAC and MP3, when both are uploaded, then both are accepted and
  listed, because dedup is byte-identical only; the client may warn that title+artist already
  exists, but it must not block the upload or silently drop one.

### 7.5 Metadata review and correction

- **AC-13** Given an untagged file named `01 - Track 01.mp3`, when the import completes, then the
  track exists with `metadataConfidence: low`, filename-derived title, and is reachable through
  the "Needs review" filter; the same rules are expressible as a seeded smart collection now that the
  rules engine ships in the MVP. The owner can see which field was guessed.
- **AC-14** Given a track in the library, when the owner edits title, artist, album, year or track
  number, then the change is visible in list and detail within 2 s, survives a server restart, and
  does **not** rename the file on disk. Renaming is an explicit M3 action, never a side effect.

### 7.6 Library browse

- **AC-15** Given a 2,000-track library, when the client opens Tracks, Albums, Artists or Genres,
  then the first page returns with server-side p95 < 150 ms and the client reaches an interactive
  first page in < 500 ms; scrolling loads the next page via cursor without a scroll jump, and no
  list endpoint returns more than 200 items per page.
- **AC-16** Given an empty library, when any browse surface is opened, then it shows an empty state
  that names the next action (upload), not an error, a spinner, or "0 items". Given a library,
  then the sum of per-album track counts equals the number of tracks that have an album — no
  orphan albums from failed imports.
- **AC-17** Given text in a browse filter, when the MVP has no `/search` endpoint, then filtering is
  limited to the facet filters the contract exposes (genre, artist, album, codec) and the client
  does not fake substring search client-side over an unloaded library. Full-text search is
  acceptance scope for M3.

### 7.7 Playback with seek and queue

- **AC-18** Given a 5-minute FLAC, when the owner hits play, then the first audio frame is audible
  within 500 ms on LAN (server TTFB < 300 ms plus decode) and seeking to 50% produces audio within
  400 ms; seeking past the end advances to the next queue item instead of freezing.
- **AC-19** Given an album added to the queue, when playback runs, then order is disc then track
  number, next/previous and "play next" work, the queue survives navigation between library
  screens, and the currently playing track is identifiable in the UI. Shuffle and repeat modes
  are out of MVP scope (M3).
- **AC-20** Given the network drops mid-track, when playback continues from the buffer, then no
  crash occurs, the UI shows a reconnecting state, and playback resumes at the previous position
  when the server returns; if the buffer is exhausted the client pauses and offers retry.

### 7.8 Unsupported codec rejection

- **AC-21** Given a `.wma`, `.ape`, `.dsf` or ALAC-in-`.m4a` file, when it is uploaded to a server
  whose transcode cache is disabled (the default), then the server rejects it with
  `unsupported_codec`, the message names the detected codec and states that the cache is disabled
  (`TRANSCODE_ENABLED`), the file is not indexed and does not remain in `data/library`, and any
  staging copy in `data/inbox` is cleaned up. With the cache enabled (M4,
  [ADR-0021](../adr/0021-transcode-cache.md)) the file is accepted, indexed, and plays through
  `derived/transcode/{sha256}/{profile}.{ext}`; the original bytes are served by `/download` and,
  until the derivative exists, by `/stream` as well.

### 7.9 Import failure recovery

- **AC-22** Given the worker is stopped mid-import, when it starts again, then the job is retried at
  most 3 times with backoff, ends as `succeeded`, `partial` or `failed` with an `error_code`, and no `tracks` row
  points at a file that is not on disk; a staging file left behind is reaped after 48 h.
- **AC-23** Given a failed import visible in the client, when the owner retries, then the retry is
  idempotent on `sha256` — one row, one file — and the error message from the first attempt is
  replaced by the outcome of the retry, not appended to a growing log the owner must read.

### 7.10 Library size limits

- **AC-24** Given less than 2 GB or less than 5% free on the data volume, when an upload starts,
  then the server refuses before accepting the first chunk with an error envelope whose `details`
  state the free-space requirement (the contract has no dedicated code for this yet, see §11), and
  the client shows the requirement, rather than failing at 90% of a 1.5 GB file.
- **AC-25** Given a library at the supported ceiling (100,000 tracks, designed target from
  [ADR-0003](../adr/0003-postgres-only-state.md)), when browsing, then p95 stays under 400 ms —
  2.7× the 2k budget, which is the headroom accepted before the query design is revisited. The
  150 ms target in AC-15 is specified at 2,000 tracks. The documented envelope is ≤ 100,000
  tracks, ≤ 2 GB per file, ≤ 4 h per file, 8 accepted extensions.

### 7.11 Playlists and smart collections

- **AC-26** Given a manual playlist with 10 tracks, when the owner drags item 3 to position 1 and
  reloads the client, then the new order is served by the API, the permutation contains every item
  exactly once, and neither a track nor an item disappears.
- **AC-27** Given a smart playlist with `year >= 2010 AND genre = techno`, when a matching track is
  imported, then it appears on the next read without any background job; when a track is re-tagged
  so it no longer matches, it disappears. The active rules are visible in the client, and an
  invalid rule (unknown field, wrong value type) is rejected with `validation_failed` naming the
  field — it never returns an empty playlist silently.
- **AC-28** Given a playlist with 500 items, when the owner reorders it, then the API answers in
  under 300 ms, the client applies the new order optimistically, and a failed request restores the
  previous order with an explicit message (playlist edits are online-only in the MVP).
- **AC-29** Given a track that belongs to 3 playlists, when the track is deleted, then it is
  removed from all 3, each playlist's `itemCount` and `durationMs` are recalculated, and deleting a
  playlist itself deletes no tracks.
- **AC-30** Given 5 selected tracks in the desktop table, when the owner presses `Delete` and
  types `DELETE` in the confirm dialog, then exactly one `POST /tracks/delete` carries the 5 ids
  with `deleteFiles: true`, the rows leave every cached list, the audio files are gone after the
  request, and the queue no longer contains them. When the owner keeps the file instead, the row
  leaves the index, no file is unlinked, and a rescan brings the track back (ADR-0019).

The desktop Playlists page offers `From pattern`: presets by artist, genre, decade, format,
recently added and most played build a smart playlist's rules with the existing closed rule
vocabulary and the existing `POST /playlists` route. No new API endpoint or rule field exists for
patterns.

### 7.12 Soulseek acquisition (opt-in, post-M4)

- **AC-31** Given a server with `SOULSEEK_ENABLED=false`, when the owner opens the client, then `/server/info` omits the `soulseek` capability and `features.soulseek` is false, the Downloads section is hidden, and every `/soulseek/*` request answers 404 without spending its rate-limit bucket. Given `SOULSEEK_ENABLED=true` with a reachable slskd and non-placeholder `SOULSEEK_API_KEY`, then the capability and flag are advertised and the section appears.
- **AC-32** Given a text query, when the owner searches from the Downloads page, then the server starts an asynchronous search and the client polls it; results show file name, format, size, bitrate, duration, peer and availability, filtered to the server's allowed extensions and `MAX_UPLOAD_MB`, with unsupported or oversize results absent and normalised remote names never used as server paths. When slskd is unreachable the search answers 503 `service_unavailable` and the page shows a one-line error with Retry.
- **AC-33** Given a chosen search result, when the owner presses Download, then the server creates a durable download record and the worker downloads through slskd, validates the bytes with the same magic-byte, metadata-limit, full-decode and FLAC-repair pipeline as an upload, and only then indexes them through the import pipeline. A corrupt or rejected file fails the download with a stable error code (`file_damaged`, `unsupported_codec` or `import_failed`), leaves no track or library file, and the download row shows the reason so the owner can choose another result; a digest already in the library succeeds with the existing track and no second file.
- **AC-34** Given a completed lossless download whose spectrum suggests a lossy source, when validation passes, then the record stops in the confirmation state with a one-line advisory warning and no track is indexed; Add anyway imports it normally through the import pipeline, Discard cancels it, and an unanswered record expires after 48 h with no track. Active downloads show progress, can be cancelled, and a failed or cancelled download can be retried; the download queue survives a worker restart, and slskd never receives a mount of `data/library` and is configured with no shares.

### 7.13 Lyrics (post-1.0 slice, ADR-0032)

- **AC-35** Given a track whose lyrics are not cached, when the owner plays it (or opens Lyrics in Now Playing), then the server enqueues one deduplicated `lyrics.fetch` job, answers 404 `not_found` with the pending reason, and within the fetch window serves 200 `TrackLyrics` from the cached lyrics row with `lines` parsed from the synced LRC when LRCLIB has a strict name-and-duration match or plain-only text from lyrics.ovh; a second read never re-downloads, a no-match attempt is suppressed for 30 days and an unavailable attempt for 15 minutes, and with `ENABLE_LYRICS=false` both routes answer 404 `not_found` with the disabled reason before spending quota while the capability and `features.lyrics` are absent. Given synced lyrics, in the desktop Now Playing overlay the active line follows playback (highlighted, neighbours dimmed, auto-centred) and the current line appears as a one-line subtitle that opens the lyric view; plain-only lyrics render statically and no lyrics control renders without the capability.

## 8. Non-goals

Hard list. Adding one is a product change requiring an ADR, not a feature request.

- **No multi-user.** No second account, no roles, no per-user data.
- **No sharing links.** No public URLs, no expiring tokens, no "listen with a friend".
- **No social features.** No follows, no activity feed, no comments, no public profiles.
- **No podcasts or audiobooks.** Chapters, resume-at-timestamp, series metadata and long-file
  scrubbing are a different data model and a different listening pattern.
- **No web UI.** No browser player, no admin panel beyond the API and CLI. A browser client is a
  second client and needs its own ADR ([ADR-0023](../adr/0023-desktop-only-client.md)).
- **No live radio or stream URLs.** Internet radio needs a different playback path and no library
  row; it also breaks the "everything is a file you own" invariant.
- **No offline mode.** No downloaded library and no queued writes: every write needs the server,
  and an unreachable server is an error with a retry, not a queue
  ([ADR-0007](../adr/0007-client-state-and-offline.md)).
- **No cloud dependency.** No account with a third party, no hosted metadata service on the
  critical path, no object storage, no telemetry endpoint. Optional enrichment and lyrics use only
  open no-auth sources (MusicBrainz, English Wikipedia/Wikimedia; LRCLIB, lyrics.ovh) and never
  need a third-party credential (ADR-0028, ADR-0032). Optional Soulseek acquisition (ADR-0031) is an operator-run local
  companion, off by default, with no BerryDisco account and no library sharing; enabling it needs
  only the operator's own slskd deployment and Soulseek credentials.
- **No telemetry by default.** Crash reporting is opt-in and off; the server never phones home.
- **No plugin system, no themes, no scripting hooks.** One product, one configuration.

## 9. Competitive landscape

Claims are from public documentation and product behaviour at the time of writing. Where a claim
depends on a specific release or a paid tier, it is marked **not verified** rather than asserted.

| Product | Client upload | Self-hosted | Stats | Recommendations | Mobile quality | Target user |
| --- | --- | --- | --- | --- | --- | --- |
| **BerryDisco** (target) | Yes — chunked, resumable, from the desktop client | Yes, one Compose file | M3: play events, per-track/album/artist aggregates | M4: content features + history; collaborative not planned | None — desktop only ([ADR-0023](../adr/0023-desktop-only-client.md)) | Owner-operator with an existing file library |
| **Navidrome** | No — library is built by scanning server folders; no upload endpoint in the OpenSubsonic surface (**not verified** for every release) | Yes; single binary, embedded DB by default | Play counts, recently played, starred; scrobbling to Last.fm/ListenBrainz | No built-in recommender; relies on external scrobbling (**not verified** for recent releases) | Third-party Subsonic/OpenSubsonic clients (e.g. Symfonium, substreamer); quality varies by client | Self-hoster with a curated folder library and a Subsonic client already |
| **Jellyfin** | No for music — libraries are scanned; upload is not a documented music flow | Yes | Played/unplayed state; no music analytics | "Suggestions"/similar items exist but are video-first; music recommendations are weak in practice | Third-party clients (Finamp, Symfonium); usable but not the product's focus | Homelab video-first user who also has music |
| **Plex + Plexamp** | No client upload to a music library; media is added by scanning (**not verified** across all Plex apps) | Yes, but requires a plex.tv account for auth and discovery | Play history, play counts; Plex Dash is a paid tier | Yes — Plexamp's sonic analysis and DJ modes are its selling point (paid tier) | High; Plexamp is a mature, polished player | Consumer who wants a media app, not a file server |
| **Plexamp** (client only) | No | n/a — client of Plex Media Server | Via Plex | Via Plex sonic analysis | High | Same as Plex |
| **Spotify** | No — "Local Files" are played from the desktop, not uploaded to a server library | No | Recently played (limited window); yearly Wrapped; no full history export | Yes; the core of the product | High | Mass-market listener who does not own files |
| **Apple Music** | Yes, via iCloud Music Library matching/upload (subscription required, library cap documented by Apple) — but it uploads to Apple, not to your server | No | Limited; yearly Replay, no per-track analytics export | Yes | High | Consumer inside the Apple ecosystem |

What the table implies, stated plainly: **the only column where BerryDisco is structurally ahead
is client upload into a self-hosted library.** Plexamp beats it on polish and recommendation, and
Navidrome beats it on maturity and footprint. BerryDisco wins only if the acquisition loop matters
more than either — which is the bet in §2, and the reason M2 is the release that decides whether
this product has a reason to exist.

## 10. Success metrics

Single-user product: daily active users is a meaningless number (maximum 1). The metrics below are
either correctness gates or dogfooding evidence. Targets are for MVP exit (M2), unless stated.

### 10.1 Reference environment

All timing targets are measured on: 4 vCPU / 8 GB RAM VPS, 100 Mbit/s symmetric network, Docker
images already pulled, library of 2,000 tracks on local SSD-backed storage, desktop client on the
same LAN. A Raspberry Pi 5 (8 GB) run is reported separately as a secondary
figure: it is the realistic NAS, but its single-board CPU and SD/USB storage mean the VPS numbers
must not be assumed to hold — measure it, do not extrapolate.

| Metric | Target | Definition | How it is measured | When |
| --- | --- | --- | --- | --- |
| **Time to first play** | < 5 min median, < 10 min hard ceiling | `docker compose up -d` returns → first audio frame in the desktop client, following only `docs/ops/DEPLOYMENT.md` §2 | Stopwatch by a person who has not deployed it before; 3 attempts, take the median. Excludes writing `.env`. | M2 exit, repeated at each release |
| **Upload success rate** | > 99% per file | (`succeeded` + `partial`) / all terminal imports over a batch of ≥ 200 real files, excluding `unsupported_codec` and `payload_too_large` | Query `import_jobs` grouped by terminal status after a 200-file batch; failures inspected individually, not averaged away | M2 exit and every M3/M4 release |
| **Duplicate false positives** | 0 | Files rejected as duplicates whose `sha256` differs from the stored track | Re-upload 20 known-unique files under new names; assert 20 new tracks. The DB constraint makes a false positive a bug, not a rate. | M2 exit |
| **Re-upload duplicate rate** | Reported, no target | Duplicate hits / total uploads during dogfooding | `alreadyExists` responses / `POST /uploads` in server logs, counted per week | M2 onward; a rising rate means the client is re-queueing files |
| **Crash-free sessions** | > 99.5% (≤ 1 crash per 200 sessions) | Session = app launch → clean quit; a crash is an unhandled exit | Client writes a local session log; the owner exports it on request. Telemetry is off by default, so this is an opt-in/manual measurement over ≥ 100 sessions, not a dashboard. | M2 exit |
| **Library browse latency** | p95 < 150 ms @ 2k tracks (server) | 95th percentile of `GET /api/v1/tracks?limit=50` and the album/artist equivalents | Load generator against a fixture library at the documented ceiling of 600 authenticated reads per minute per account (10 rps — API §11 enforces it; 50 rps is 3 000 requests per window of `429`), 60 s measured after 10 s of warmup discarded, server-side timing from logs. Measured 2026-12-07: p95 27.9 ms at 8 rps under 1 CPU / 1 GB per container (`qa/LOAD_TEST.md`). Client-side target: < 500 ms to interactive first page. | M1 exit (server), M2 exit (client) |
| **Stream start latency** | TTFB < 300 ms on LAN | Time from request to first byte of `206 Partial Content` | Server log timing on 20 random tracks, median and p95 | M1 exit |
| **Import throughput** | > 40 tracks/min on Pi 5 | Files reaching `done` per minute in a 100-file batch | Timed batch on the secondary reference host | M1 exit |
| **"Would I stop using Spotify for my library"** | Yes, after 30 days; ≤ 2 days of off-library streaming per 30 | Binary self-report plus a usage log the owner keeps | 30-day dogfood at M2 exit: count days where a streaming service was used for music that exists in the library. n=1; this is a go/no-go gate, not a statistic. **Completed satisfactorily (owner, 2026-12-10); the figures are not recorded in this repository.** | M2 exit |

Why these and not "engagement": with one user, the only honest leading indicators are **does the
upload loop get used after week two** (count uploads per week; if it drops to zero, the
differentiator is not working) and **does the owner reopen the client without being prompted**
(count sessions per week). Both are read from logs, not from a tracking SDK.

## 11. Risks and open questions

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **AGPL-3.0 deters appliance vendors** ([ADR-0013](../adr/0013-license.md), accepted) | A NAS vendor that refuses AGPL cannot bundle the server; a hosted fork must publish its changes, which is the intent | Licensing is settled: AGPL-3.0-only for the whole repository ([`LICENSE`](../../LICENSE)). A commercial exception is negotiated with the copyright holders, never a silent relicense; revisit only if an integration becomes real. |
| **Metadata quality** — 10% of a real library has absent or wrong tags; users blame the product | "It filed my album under Unknown Artist" is the fastest way to lose the persona | Filename fallback, metadata confidence, a "Needs review" collection, in-client `PATCH`, and genre aliases ([ADR-0006](../adr/0006-metadata-and-classification.md)). MusicBrainz enrichment is enabled by default (`ENABLE_ENRICHMENT`, [ADR-0024](../adr/0024-metadata-enrichment.md), [ADR-0026](../adr/0026-enrichment-default-on.md)) and runs automatically in the background per [ADR-0027](../adr/0027-automatic-enrichment.md), adding open Wikipedia/Wikidata artist biographies and photos per [ADR-0028](../adr/0028-artist-metadata-and-photos.md) and falling back to Deezer (strict normalised-name match) for facts, artist photos, album covers and popularity when MusicBrainz has no match or is unavailable ([ADR-0029](../adr/0029-fallback-enrichment-providers.md)); it can be disabled with `ENABLE_ENRICHMENT=false` and never runs inside the import transaction. |
| **Hosting security** — the server is often on a public port | A single-user server with a weak password and no TLS is a file-disclosure incident | Caddy TLS profile in Compose, no insecure defaults (`JWT_SECRET` and `POSTGRES_PASSWORD` mandatory, boot refuses examples), Argon2id, login rate limits, upload allow-list, `no-new-privileges` ([`../SECURITY.md`](../SECURITY.md)). |
| **Scope creep** — every conversation suggests "just add" search/web/share/social | Misses M2 and ships nothing usable | Non-goals above are normative; deferral register says where each idea went; a new stateful service or endpoint family needs an ADR. Milestone exit requires every AC, no partial credit. |
| **Solo maintainer burnout** | Project stalls at 70%, which is worse than not starting | Fixed scope per milestone, M3/M4 explicitly negotiable after 1.0, effort estimates with 30% buffer ([`ROADMAP.md`](ROADMAP.md)), no external deadline, and a 1.0 that is useful without stats or recommendations. |
| **Codec coverage** — ALAC/APE/WMA/DSD libraries cannot play before M4 | A user with an ALAC library gets a rejection message on day one | Documented in the acceptance criteria (AC-21), named in the client message with the switch that enables it, and the allow-list is enforced at import so nothing silently disappears. M4 ships the opt-in transcode cache ([ADR-0021](../adr/0021-transcode-cache.md)): enabled, the same files import and play. |
| **Desktop-only reach** — no listening in transit, no adding music away from a computer | The commute is where casual listening happens, so the product cannot cover it | Accepted by the owner on 2026-12-14 ([ADR-0023](../adr/0023-desktop-only-client.md)); a second client is a scope change with its own ADR, not an M3/M4 item. |
| **Storage growth from derivatives** | `data/derived` grows without bound; disk fills silently | `library.gc` job reaps orphan derivatives and stale `inbox/` (48 h), and the transcode cache is capped by `TRANSCODE_CACHE_MAX_MB` with least-recently-used eviction ([ADR-0021](../adr/0021-transcode-cache.md)); AC-24 blocks uploads under 2 GB free. |

Open questions, tracked here until they get an ADR:

1. **ReplayGain timing** — read tags at import vs compute at analysis (M4). Leaning import-time for
   MP3/FLAC. Not a blocker for MVP; affects perceived loudness consistency.
2. **Scanning an existing library** — the MVP exposes a rescan CLI so the "rebuild the index from
   files" promise (P1) is testable, but folder *watching* and incremental scans are M3. Whether
   in-place libraries and uploaded libraries should share one canonical layout is unsettled; the
   current answer is yes, existing files are indexed where they are and never moved.
3. **Album identity for compilations** — `album_artist` is modelled, but "Various Artists" albums
   with inconsistent tags may still split. Decide after dogfooding 20 compilations.
4. **Second locale** — English only at MVP; the client keeps its copy in pure modules rather than in
   components, so a locale table is a file plus a lookup before a second locale is a refactor
   ([`../ARCHITECTURE.md`](../ARCHITECTURE.md) §10). No commitment on which locale is second.
5. **Storage-exhaustion error code** — `openapi.yaml` has no `Error.code` for "data volume full".
   The server answers `409 conflict` with `details.reason: insufficient_storage` and
   `details.freeBytes` (`apps/api/src/lib/uploads.ts`), which is what AC-24 needs; promoting the
   reason to its own `Error.code` would be a contract change, and AC-24 does not depend on it.

## 12. Glossary

Domain terms (library, upload, import, sidecar, smart collection, derived, inbox, track vs blob,
etc.) are defined once in [`../GLOSSARY.md`](../GLOSSARY.md). This document deliberately does not
redefine them; if a term is missing there, add it there, not here.

# 0007 — Client state, IPC custody, and offline rules

- **Status:** Accepted
- **Date:** 2026-12-05
- **Affects:** `apps/desktop`, `apps/mobile`

## Context

Two clients must show the same library, but they are built with different UI toolkits and have
different failure modes. The phone loses connectivity in a tunnel; the desktop is usually online
but may be left open for days with a stale view. Uploads are long-running operations that must
survive UI reloads, and tokens must never end up in a place where a single XSS-class bug hands
them over.

Without an explicit rule, the default outcome in a project like this is: each client grows its
own idea of "the library", drift appears, and reconciliation becomes the permanent bug backlog.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Server-authoritative; clients are read-through caches; writes are online-only (except an idempotent playlist queue in M3)** | One truth; no merge logic; deleting a track on one device is instantly coherent on the other; trivial to reason about | No offline writes in the MVP; the phone cannot tag-edit in a tunnel |
| B. Local-first with CRDTs (Automerge/Yjs) for the library | Offline writes, eventual consistency, impressive | Enormous complexity for a single user; conflicts on scalar fields (year, album) have no natural resolution; debugging is hard; payload size grows with history |
| C. Offline mutation queue with last-write-wins | Simple to implement, "feels offline" | Silent data loss on reorder/tag edits; requires idempotency anyway; users cannot tell what won |
| D. No client cache at all | Zero drift | Unusable offline, every scroll pays a round-trip, phone in a tunnel shows empty screens |

## Decision

**The server is the only source of truth. Clients cache reads and never invent library state.
Writes are online-only in the MVP. One exception arrives in M3: a persisted, replay-safe queue
for playlist edits only.**

Desktop (`apps/desktop`), three processes with hard boundaries:

- **main**: token custody (`safeStorage.encryptString`), refresh single-flight, resumable upload
  engine (file handles, chunk retries, survives renderer reload), auto-update, native dialogs,
  log bundle export.
- **preload**: a typed, allow-listed `contextBridge` API. No `ipcRenderer`, no `fs`, no
  `process` exposure. Channels are declared in `packages/contracts/ipc.ts` so main and renderer
  cannot drift.
- **renderer**: React, TanStack Query for server state (cache + revalidation + ETag), Zustand
  only for ephemeral player/UI state (queue, volume, panel open). No token in `localStorage`; no
  disk access.

Android (`apps/mobile`): Riverpod providers over feature-scoped repositories; `dio` generated
client; `drift` for the metadata cache and the *explicit* offline download list;
`just_audio` + `audio_service` for playback; `flutter_secure_storage` for tokens.

Offline semantics, stated once so both clients implement the same thing:

| Data | Offline behaviour |
| --- | --- |
| Library metadata (previously fetched) | Served from local cache, marked `staleSince`; cached lists are kept up to 30 days, then evicted |
| Album art | Cached by sha256; low-res variant always kept, high-res on demand |
| Audio | Playable only if explicitly downloaded (mobile) or if the stream URL is still reachable (desktop). No silent pre-buffering of whole albums |
| Downloads | Mobile-only, from M3 (the MVP is online streaming with a read-through cache); a `downloaded_tracks` table with state `queued|downloading|ready|failed`; deleting a download never touches the server |
| Writes (tag edit, delete, playlist) | Rejected with a clear "server unreachable" state and a Retry action. M3: playlist edits queue with `Idempotency-Key` and replay in order |
| Playback telemetry | Buffered locally (max 200 events / 7 days), flushed in batches of 10 or every 30 s, deduped server-side on `(deviceId, eventId)` |
| Session expiry | Refresh single-flight with a mutex; **any** 401 from `/auth/refresh` (expired, revoked, reused — the server does not distinguish, per [ADR-0004](0004-single-user-auth.md)) means wipe tokens and return to login. Copy for a remote sign-out comes from the device list, not from a special error code |

## Consequences

**Positive**
- No merge algorithm, no vector clocks, no "which device won?" support burden.
- Token custody has one owner per platform, which makes the security review short.
- Upload resilience is a main-process concern, so a user can navigate the library, or even
  reload the window, while a 2 GB file transfers.

**Negative / accepted costs**
- The phone cannot edit tags offline. Accepted for the MVP; the roadmap says so.
- TanStack Query + Drift + Riverpod means three caching layers to keep straight; the rule "cache
  is read-through, keyed by server id, dropped on 404" is documented in both codebases.
- IPC adds a serialisation boundary and a `packages/contracts/ipc.ts` to maintain. Worth it:
  it is the difference between a secure shell and a `nodeIntegration: true` shortcut.

**Follow-up**
- Contract tests for the IPC surface (`ipc.test.ts` in each side shares the same Zod schema).
- `deviceId` generated once per install and stored alongside tokens; used for telemetry dedupe
  and the device list in settings.
- Explicit "clear cache" action in both clients, plus an automatic eviction job.

## Revisit if

Users demand offline tag editing (then the playlist queue pattern generalises: per-entity
operation logs with server-side idempotency, still not CRDTs), or a web client appears and the
renderer becomes a browser tab with a different threat model.

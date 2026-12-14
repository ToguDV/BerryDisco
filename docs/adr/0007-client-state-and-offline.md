# 0007 — Client state, IPC custody, and offline rules

- **Status:** Accepted (2026-12-05); amended 2026-12-05 (§ Amendment), 2026-12-06 (Android stack), 2026-12-10 (server side of the playlist queue) and 2026-12-14 (Android client removed)
- **Date:** 2026-12-05
- **Affects:** `apps/desktop`

> **Amendment (2026-12-14):** **the Android half is removed; the desktop rules stand.**
> [0023](0023-desktop-only-client.md) deleted `apps/mobile`, so the offline download list, the
> persisted playlist mutation queue, the SQLite upload queue and `expo-secure-store` no longer
> exist. The desktop renderer remains online-only, keyed by server ids, with the refresh token in
> Electron `safeStorage` through the main process, and the server stays the only source of truth.
> The Android sections below are the dated record of a client that is no longer shipped; they are
> not requirements for the desktop app.

## Amendment (2026-12-05): what the clients actually ship

This ADR is normative ([`AGENTS.md`](../../AGENTS.md) §1), so the gap between the decision above
and the shipped clients is recorded here rather than discovered in review. The rules that hold
are unchanged: the server is the only source of truth, clients never invent library state, and
writes are online-only. What does *not* exist yet:

| Decision above | Shipped today |
| --- | --- |
| `drift` for the metadata cache and an explicit offline download list | No `drift` dependency, no metadata cache and no download list in `apps/mobile`. Reads live in memory per session (TanStack Query over the `ApiClient`); only cover art is cached on disk. Library metadata fetched earlier is **not** served while offline. |
| `downloaded_tracks` table with `queued\|downloading\|ready\|failed`; downloads from M3 | Not implemented: audio is streamed and there is no download state machine. `GET /tracks/{id}/download` exists server-side ([API](../api/API.md) §8); the client does not use it. |
| Persisted, replay-safe playlist-edit queue (M3) | **Implemented for the four void mutations** (`reorder`, `addTracks`, `removeItem`, `delete`) in `apps/mobile/src/features/playlists`: rows in the app's one SQLite database (`playlist_mutations`, schema version 3, next to `upload_tasks`), one `Idempotency-Key` per batch stored with the rows, replayed once at launch and on every foreground under that key against `POST /playlists/mutations`, discarded only on a 200 and only for the rows that request carried. A batch is sealed before it is sent (`playlist_mutations.sealed`), so an edit made after the send — or the tail past the batch ceiling of 100 — replays under a key of its own instead of riding one whose stored response would apply nothing. A create and a rename stay online-only: a create has no server id yet, and a rename's response is what the screen renders. Settings → Diagnostics shows the queue's depth while it is not empty. The SQLite statements themselves are unproven on a device (§8.4 of TESTING.md); the rules are tested against the in-memory queue of the same contract. |
| Playlist queue needs SQLite anyway | `expo-sqlite` is a dependency for **one** table: `upload_tasks` in `apps/mobile/src/features/upload/data/sqliteUploadQueue.ts` (was `sqflite_upload_queue.dart` before [ADR-0018](0018-react-native-client.md)), schema version 1, one row per file, one `UPDATE` per acknowledged chunk, plus the `(stage, created_at)` index. That is the upload resume path only (`ROADMAP.md` M2 exit criterion 4) — it holds no library metadata. |
| Contract tests for the IPC surface (`ipc.test.ts` in each side shares the same Zod schema) | Not written. The IPC surface exists (`apps/desktop/src/preload/index.ts` over `packages/contracts`, channels from `ipc.ts`), and the desktop has exactly **one** test file, `apps/desktop/src/renderer/src/components/RuleEditor.test.ts`, which does not touch IPC. A channel added on one side only is therefore caught by `pnpm typecheck`, not by a test. |
| Automatic cache eviction (30 days) and a "clear cache" action | Nothing is cached to evict; both are unimplemented. |

The rows above are the authoritative status until a later ADR replaces them; do not read the
decision table further down as a description of current behaviour.

### Amendment (2026-12-06): the Android stack is React Native

[ADR-0018](0018-react-native-client.md) replaced the Flutter client, so the Android paragraph of
the Decision names libraries that no longer exist. The rules are unchanged — server-authoritative
reads, online-only writes, tokens in the platform keystore — and so is the one durable table. What
`apps/mobile` ships today:

| Decision | Shipped today |
| --- | --- |
| Riverpod providers over feature-scoped repositories; `dio` generated client | TanStack Query for server state and Zustand for ephemeral state, over one hand-written `fetch` client (`src/api/client.ts`) typed by the generated OpenAPI types |
| `just_audio` + `audio_service` for playback | `expo-audio` behind the `AudioEngine` port (`src/features/player/data/expoAudioEngine.ts`); each track is registered with the Android media session through `setActiveForLockScreen`, which is what keeps the audio playing in the background |
| `flutter_secure_storage` for tokens | `expo-secure-store`, Keystore-backed, holding the refresh token only; the access token stays in `TokenGate` memory |

The offline semantics table further down is therefore a specification, not a description: the
durable client state is the `upload_tasks` queue and, from 2026-12-10, the `playlist_mutations`
queue in the same database. The negative consequence in this ADR that counts three caching layers
("TanStack Query + Drift + Riverpod") lapses with the two that went: one remains.

### Amendment (2026-12-10): mobile offline downloads ship

The download half of the table above is now implemented on Android, inside the same decision:
`src/features/downloads` holds a `download_tracks` SQLite table with the fixed
`queued|downloading|ready|failed` vocabulary, a serial engine that records a failure as a row, a
least-recently-used eviction policy with the currently playing track pinned, and a resolver that
prefers a `ready` local file over the stream. An album rebuilt from local rows is marked
`staleSince` and never gains a track the server did not return. Deleting a download deletes the
local file only. The behaviour on a physical device is **not** claimed: no Android device or
emulator has run it (owner deferral, 2026-12-10), and `TESTING.md` §8.2 names exactly which parts
are proven in Jest and which are not. The decision above is unchanged; this line records that its
download row is no longer a specification.

### Amendment (2026-12-10): the playlist queue and multi-device resume ship

Two rows of the table above are no longer accurate and are corrected here rather than edited in
place:

- **The persisted playlist queue exists** in `apps/mobile` (see the first table's row), which is the
  exception this ADR granted for M3. The rule is unchanged — the server is still the only source of
  truth, the queue replays under one `Idempotency-Key` and holds nothing but the user's own edits —
  and the two writes whose *response* the UI renders (create, rename) stay online-only.
- **Multi-device resume ships**: the mobile player asks `GET /server/playback?trackId=` after
  playback starts, ignores its own device and finished listens, and offers the position as one
  button; every telemetry record now carries `positionMs`, the additive field the contract reserved
  for exactly this.

### Amendment (2026-12-10): the server side of the playlist queue exists

`POST /playlists/mutations` (API §8.4) implements the replay contract this ADR anticipated:
a client sends its queued playlist edits as one ordered batch, the server applies them in a
single transaction under one `Idempotency-Key` (claimed inside that transaction, so a
concurrent duplicate delivery cannot apply twice either), and a duplicate delivery returns the stored
response instead of applying anything twice. A `create_playlist` operation may carry a
client-generated `clientId` that later operations in the same batch reference until the
server assigns the real id. The capability is `playlists.mutations.replay`.

Where the client stands: `apps/mobile` now persists that queue (see the amendment above and the
first table's row), so writes from the phone are online-only *except* the four void playlist
mutations. The endpoint is proven by server integration tests
(`apps/api/test/integration/playlist-mutations.test.ts`); the client's batch key, replay and
duplicate-delivery rules are proven by Jest against an in-memory queue implementing the same
contract (`apps/mobile/src/features/playlists/presentation/offlineQueue.test.ts`). Replay from a
physical Android device is deferred by the owner (2026-12-10) and is not claimed as tested
anywhere, and neither are the queue's SQLite statements.

One more row of the 2026-12-05 table is dated: **the IPC contract test is written.**
`apps/desktop/src/main/ipc.test.ts` (eleven cases) exercises every request/response and event
channel through the real preload module, refuses an untrusted sender on all of them and derives
the payload-channel set from the handlers, so a channel added on one side only is caught by a test
as well as by `pnpm typecheck`. The desktop also has twenty-three unit-test files as of
2026-12-10, not the one that row names (TESTING.md §2 is the current count).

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

Android (`apps/mobile`): TanStack Query for server state over one `fetch`-based `ApiClient` typed
by the generated OpenAPI types; Zustand for ephemeral player and auth state; `expo-sqlite` for the
`upload_tasks` queue; `expo-audio` behind the `AudioEngine` port for playback;
`expo-secure-store` for the refresh token ([ADR-0018](0018-react-native-client.md)).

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
- ~~TanStack Query + Drift + Riverpod means three caching layers to keep straight; the rule "cache
  is read-through, keyed by server id, dropped on 404" is documented in both codebases.~~
  **Amended 2026-12-06:** both clients now run TanStack Query over the same `ApiClient` contract, so
  there is one cache model and one statement of that rule (see the amendment above).
- IPC adds a serialisation boundary and a `packages/contracts/ipc.ts` to maintain. Worth it:
  it is the difference between a secure shell and a `nodeIntegration: true` shortcut.

**Follow-up**
- Contract tests for the IPC surface (`ipc.test.ts` in each side shares the same Zod schema) —
  not written; see the amendment.
- `deviceId` generated once per install and stored alongside tokens; used for telemetry dedupe
  and the device list in settings.
- Explicit "clear cache" action in both clients, plus an automatic eviction job.

## Revisit if

Users demand offline tag editing (then the playlist queue pattern generalises: per-entity
operation logs with server-side idempotency, still not CRDTs), or a web client appears and the
renderer becomes a browser tab with a different threat model.

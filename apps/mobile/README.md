# BerryDisco — Android client

Flutter client for the BerryDisco server. Phase 1 delivered connecting to a server, signing in,
session restore, and browsing tracks, albums, artists and genres. Phase 2a adds the upload
pipeline, batched playback telemetry, authenticated cover art and the error surfaces. The player
and playlists are phase 2b and are not here yet.

## Generate

Both generators read the repository's normative sources. Neither output is edited by hand
(AGENTS.md §2.9).

```bash
# Design tokens: design/tokens.json -> lib/design/tokens.g.dart (and the desktop CSS)
cd ../.. && pnpm tokens

# HTTP client: docs/api/openapi.yaml -> lib/api/**   (ADR-0016)
cd apps/mobile
dart run swagger_parser                                   # write
dart run swagger_parser --check -f swagger_parser.yaml    # verify only
```

`swagger_parser.yaml` needs no Java and no `build_runner`: the configuration uses a standalone
Dio client with plain DTOs.

## Verify

No emulator is used on the development host; these three commands are the evidence.

```bash
flutter analyze --fatal-infos
flutter test
flutter build apk --debug
```

The first Gradle build downloads the distribution and dependencies. `android/gradle.properties`
caps Gradle at 1.5 GB of heap, two workers and no parallel projects so the build cannot exhaust a
small host.

## Layout

| Path | Owns |
| --- | --- |
| `lib/api/` | Generated client (ADR-0016). Never edited. |
| `lib/core/` | Dio and the single-flight refresh interceptor, the keystore-backed secret store and device identity, non-visual config, the error taxonomy mapped from the contract's `code` values (`errors/`), the authenticated cover pipeline and its disk cache (`media/`). |
| `lib/design/` | `tokens.g.dart` (generated) plus the theme and shared widgets built from it, including the monogram/cover widget and the one failure banner. |
| `lib/features/<name>/` | `data` (repository over the generated client), `domain` (entities, pure logic), `presentation` (Riverpod controllers and screens). |

Feature folders that exist: `auth`, `library`, `settings`, `upload`, `telemetry`.

## Upload pipeline

The client does what `docs/api/API.md` §7 and §14 prescribe: `POST /uploads` → `PUT` only the
missing chunk indexes → `POST /uploads/{id}/complete` → poll `GET /imports/{id}`.

**Where the work runs.** In a long-lived engine owned by the app, not by a screen
(`features/upload/domain/upload_engine.dart`, started by `UploadService` in `app.dart`). A
navigation, a rotation or a widget rebuild cannot cancel a transfer because none of them owns one.

**Why not a second Dart isolate.** The transfer has to use the same access token and the same
single-flight refresh as every other request ([ADR-0004](../../docs/adr/0004-single-user-auth.md),
`API.md` §14 item 2). A background isolate would own a second copy of the refresh token, and two
rotations of one token are exactly the reuse signal that revokes a token family. So the loop stays
in the app isolate and `flutter_foreground_task` raises the process priority with an ongoing
notification — `ForegroundUploadKeepAlive` starts the service with **no** task handler, which the
plugin supports, so there is no second isolate and no second token owner.

**Where the state lives.** SQLite (`features/upload/data/sqflite_upload_queue.dart`, table
`upload_tasks`), one row per file: absolute path, size, the `Idempotency-Key` of the open, the
server `uploadId`, the chunk size it dictated, the acknowledged indexes, the import id, the
terminal code. One UPDATE per acknowledged chunk, so the index and the byte count always move
together. Nothing about a queued upload lives in memory.

**What "resume" means.** The row is a hint; `GET /uploads/{id}` is the truth. On restart the engine
inspects the session, replaces the persisted index list with the server's `receivedChunks`, and
sends only the rest. A row whose digest is no longer on the server (`404`) re-creates the session
exactly once and restarts from byte 0, because the staged bytes are gone. A kill between
`complete`'s `202` and the local commit is recovered from the `409 upload_already_completed` reply,
which carries the `importId`.

**Testing the resume without a device.** `test/features/upload/upload_queue_resume_test.dart` runs
the real SQLite queue through `sqflite_common_ffi`: it enqueues, stops the engine mid-chunks,
closes the database (a process kill), reopens it with a *new* engine over the same file, and
asserts that the second run sends only the missing index — never byte 0. A second case kills the
engine *inside* a `PUT`, so the local row is one chunk behind the server, and proves the server's
list wins.

**Limits and refusals.** The engine pre-checks `limits.maxUploadBytes` from `GET /server/info` and
fails the file with `payload_too_large` before the first request (AC-10). A file whose size changed
since it was queued fails with a local `file_changed` code instead of uploading the wrong bytes.

**Not here yet.** There is no upload screen and no file picker: `UploadService.enqueue` takes
paths, and the per-file state (`queued`, `hashing`, `uploading`, `importing`, `done`, `duplicate`,
`failed`) is already what `design/DESIGN.md` §4 screen 9 and §5.4 ask for. The picker, the sheet
and the notification's cancel action belong to whoever builds the upload surface.

## Playback telemetry

`features/telemetry`: one endpoint, no UI. `PlayTelemetry.record` is synchronous (the player calls
it from a lifecycle callback), the buffer flushes at ten events or thirty seconds
(`ApiConfig.telemetryBatchSize` / `telemetryFlushInterval`), and `app.dart` flushes it on
`AppLifecycleState.paused`. Retries reuse the event ids created at record time, so the server's
`(deviceId, eventId)` dedupe makes a timeout a no-op; a deterministic `400`/`422` drops the batch
instead of poisoning the buffer, and a `503` keeps it with exponential backoff. The buffer is
bounded at 200 events / seven days (ADR-0007) and lives in memory only: losing a few plays is
acceptable, a blocked player is not (`ARCHITECTURE.md` §9).

The player calls `ref.read(playTelemetryProvider).record(PlayEventDraft(...))`. There is nothing
else to wire.

## Cover art

`core/media` fetches artwork through the bearer-authenticated client — never an unauthenticated
`Image.network`, which the contract would reject with `401` — and caches it on disk under the app
support directory.

The v1 contract exposes **one** cover route, `GET /tracks/{trackId}/cover`, and derives it from the
album (`docs/api/API.md` §8):

| Row | Artwork |
| --- | --- |
| Track | Its own cover, when the server says `hasCover`. |
| Album | The cover of one of its tracks (`GET /tracks?albumId=…&limit=50`, first item with `hasCover`), cached under the album id. Resolved once per session. |
| Artist | None. `Artist` has no artwork in v1 and no cover route exists, so the monogram stays. Adding `/artists/{id}/cover` would be a contract change, not a client one. |

`404 no_cover` is an answer, not an error: it is memoised for the session and never retried. Offline,
a stale cached image is served; with no cache at all the monogram placeholder stays, with no spinner
and no shimmer (`design/DESIGN.md` R3).

## Error surfaces

`lib/core/errors/failure_copy.dart` is the only place an error string is written. Every stable
`code` of `components.schemas.Error.code` has a line inside the twelve-word budget, plus the five
`details.reason` values that change what the user should do next, plus the two codes the client
itself produces (`file_changed`, `file_unreadable`). An import failure resolves through the same
table, because `ImportError.code` uses the same vocabulary.

`FailureSurface` (a Riverpod notifier) is the one mechanism: a failure that no screen owns — an
upload that died in the queue, a retry that keeps failing — is shown once by `BerryFailureBanner`
above the current route in the app shell, with the failure's own retryability deciding whether a
Retry action is offered. A screen that *is* the failure (a list that could not load) renders the
same copy and the same banner inline, in its own state.

## Tests

`test/` mirrors `lib/`. The HTTP layer is exercised through the real Dio stack with a hand-written
`HttpClientAdapter` (`test/support/fake_http_adapter.dart`); no test opens a socket and no test
needs a device. The upload queue's SQL is exercised on the host through `sqflite_common_ffi`, so the
resume test runs the same statements the app runs.

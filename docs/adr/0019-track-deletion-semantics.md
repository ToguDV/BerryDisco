# 0019 — Track deletion from the clients: one batch route, files deleted on request

- **Status:** Accepted
- **Date:** 2026-12-07
- **Affects:** `docs/api/openapi.yaml`, `docs/api/API.md`, `packages/contracts`,
  `apps/api/src/routes/tracks.ts`, `apps/api/src/repositories/tracks.ts`, both clients,
  `design/DESIGN.md`
- **Amends:** nothing. [ADR-0005](0005-audio-storage-and-streaming.md) states the storage
  layout and the "the filesystem is the payload" invariant; both are unchanged, and this ADR only
  decides who may remove a file, and when.

> **Client note (2026-12-14):** [0023](0023-desktop-only-client.md) removed the Android client.
> The deletion route and its semantics are unchanged; the Android-specific requirements below are
> the dated record of a client that is no longer shipped.

## Context

`DELETE /tracks/{trackId}?deleteFiles=<bool>` has existed since M1 and the server has advertised
`library.delete` on `GET /server/info`, but no client ever called it: the desktop renderer had no
delete action and no row selection, and the Android client had no gesture, no sheet and no string
for it. `design/DESIGN.md` §6.3 documented the intended copy ("this removes N tracks from the
index, the audio file stays on the server") and §7.1 deferred `deleteFiles=true` to M3, so the
product looked finished while the only way to remove a track was `curl`.

Three facts made the situation worth a decision rather than a patch:

1. **The product promise needs a delete.** `PRODUCT_SPEC` P1 says the user's data is the files,
   and the rescan story is what makes a delete safe to try. A music server where a mis-tagged
   import cannot be removed from the app is not finished, and the "Needs review" collection is a
   queue the user cannot drain.
2. **Index-only removal is a surprising default for a music player.** With `deleteFiles=false`
   (the current default), a delete followed by a rescan brings the track back, which reads as a
   bug (DESIGN.md §7.1 already flags this). The user pressing Delete on a track means "delete the
   track", the same way a file manager does.
3. **A selection is not a request per row.** `DELETE /tracks/{id}` costs a round trip each, so
   "select all in the Needs review queue and remove" would be hundreds of requests, each with its
   own failure mode and no way to report a partial result coherently.

The constructor of the decision is that deletion is the one operation here that destroys data
outside Postgres, in a system whose whole promise is "your library is your files"
([ADR-0005](0005-audio-storage-and-streaming.md)).

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A — Leave the server route and add no client UI this milestone | Zero risk to bytes; nothing to test | The product gap above stays; the reserved route keeps drifting from the clients |
| B — Clients delete from the index only (`deleteFiles=false`), keep file deletion for `curl`/CLI | The MVP copy in §6.3 already exists; no irreversible action in the UI | A rescan resurrects the track; identical complaint from every user; the app has no way to actually get rid of a file |
| C — Clients send `deleteFiles=true` behind a typed confirmation, plus a batch route | Matches what "delete" means; still gated by an explicit typed word; one request per selection | The client can destroy audio files; a mis-aimed confirmation is unrecoverable without a backup |
| D — Move files to a trash directory instead of unlinking | Reversible; no typed confirmation needed | New state outside Postgres (`data/trash`) with its own retention policy, ADR-0003 pressure, and a restore UI nobody asked for |

## Decision

Clients may delete tracks, and deleting a track deletes its audio file. Option C.

The rules that come with it:

1. **One batch route.** `POST /tracks/delete` takes `{trackIds, deleteFiles}` (1–200 ids) and
   answers `{deleted, missing, deleteFiles}`. `DELETE /tracks/{trackId}` stays for a single row
   and for scripts. Ids the server no longer had come back in `missing`; the batch is never a 404,
   because the client's cache may be stale ([ADR-0007](0007-client-state-and-offline.md)).
2. **The bytes go with the row.** `deleteFiles` defaults to `true` in both clients: the confirm
   dialog offers "keep the file" as the alternative, and `deleteFiles=false` keeps the old
   index-only meaning for anyone who wants it.
3. **A typed word, not a second dialog.** `deleteFiles=true` requires typing `DELETE`
   (`DESIGN.md` §6.3). This is the second typed confirmation in the product after device
   revocation. With `deleteFiles=false` there is no typed word: nothing irreversible happens.
4. **Every path is reachable without the gesture.** Desktop: the row action, the `Delete` key on a
   selection, and the track detail panel. Android: the track detail screen and the long-press
   sheet (WCAG 2.5.7).
5. **The queue follows the library.** A deleted track leaves the player queue on both clients; if
   it was playing, playback stops rather than 404ing mid-track.

Trade-off accepted: **the client can now destroy audio files, and a typed word is the only guard.**
The consolation is that the server holds no hidden state here — what the user confirms is exactly
one request with an explicit boolean, idempotent by key, and `GET /tracks/{id}` afterwards is the
truth.

## Consequences

**Positive**

- The "Needs review" queue can be drained, and a mis-tagged import can be removed without `curl`.
- One request per selection; `AC-29` (playlist counts after a track delete) is exercised by one
  integration test instead of N single deletes.
- `library.delete` in `GET /server/info` finally describes something a client does.
- `AC-30` is asserted end to end by `apps/desktop/e2e/specs/delete.spec.ts`: the row action and a
  `Ctrl+click` selection, the disabled confirm button until `DELETE` is typed, the 404 and the
  missing file afterwards, and the kept file that a `pnpm cli rescan` indexes again.

**Negative / accepted costs**

- `POST /tracks/delete` is not REST-pure (a verb in the path). It matches the existing
  `POST /uploads/{id}/complete` shape, and it keeps the body on a POST where a proxy cannot strip
  it.
- Deleting a file is irreversible for anyone without a backup. ADR-0011's restic job is the only
  recovery path, and it is documented in `docs/ops/RUNBOOK.md`, not in the UI.
- The batch is not atomic: rows are removed one by one, so a mid-batch failure leaves the earlier
  rows deleted and returns an error. The client reports the failure and refetches; it never claims
  a clean sweep.

**Follow-up work**

- `M3`: a trash directory (option D) if users report the typed confirmation as too heavy, which
  would need its own ADR.

## Revisit if

A second user appears (there is no ownership model to delete against), or a report shows a wrong
file unlinked — at which point option D becomes the right answer and this ADR is superseded.

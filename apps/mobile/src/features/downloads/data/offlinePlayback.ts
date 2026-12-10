/**
 * The player's source resolver, with the download list in front of the stream.
 *
 * This is the one seam that makes "a downloaded album plays with the server stopped" true rather
 * than promised. It is a pure decision over two injected things: the row for the track, and the
 * stream resolver that needs the server. Order, and why:
 *
 * 1. **A `ready` row wins — when its file is there.** The local file is loaded with no headers
 *    and no network, so a dead server is irrelevant; the play is stamped for eviction order.
 *    `stage` alone does not prove the bytes survived (a remove interrupted between file and
 *    row leaves exactly a `ready` row pointing at nothing), so when an `exists` check is
 *    injected a missing file falls through to the stream and `onMissingFile` degrades the
 *    row. Without a checker the row is trusted, as before — the app wires the real one.
 * 2. **Anything else streams.** A `queued`, `downloading` or `failed` row is not a file, and
 *    pretending otherwise would be the "invented state" ADR-0007 forbids — so the stream is
 *    attempted and its failure is the failure the player shows.
 *
 * Metadata comes from the row when it has it, because the lock-screen title must be right
 * offline; the track the screen handed in is the fallback, never a second source of truth.
 */

import { artistLine, type Track } from '@/features/library/domain/entities';
import type { StreamSource, StreamSourceFor } from '@/features/player/domain/audioEngine';
import type { DownloadStore } from '../domain/downloadPorts';
import { isPlayableOffline, type DownloadRecord } from '../domain/downloadTask';

export type OfflinePlaybackDeps = {
  store: Pick<DownloadStore, 'get'>;
  stream: StreamSourceFor;
  /** Stamps a local play for eviction order. Optional so the test can stay pure. */
  markPlayed?: (trackId: string) => Promise<void>;
  /** Tells the engine which track must survive eviction. Optional for the same reason. */
  pin?: (trackId: string | null) => void;
  /**
   * Whether a `ready` row's file is still on disk. Optional: a caller with no filesystem
   * (a pure test) trusts the row; the app passes the transport's `exists`.
   */
  exists?: (localUri: string) => boolean | Promise<boolean>;
  /** Called with the row when `exists` says its file is gone, so the engine can degrade it. */
  onMissingFile?: (record: DownloadRecord) => Promise<void>;
};

export async function streamSourceWithDownloads(
  track: Track,
  deps: OfflinePlaybackDeps,
): Promise<StreamSource> {
  const record = await deps.store.get(track.id);
  if (record !== null && isPlayableOffline(record)) {
    // Non-null by the guard above (`isPlayableOffline` requires a URI); the type cannot narrow it.
    const localUri = record.localUri as string;
    const present = deps.exists ? await deps.exists(localUri) : true;
    if (present) {
      deps.pin?.(track.id);
      await deps.markPlayed?.(track.id);
      return {
        uri: localUri,
        metadata: {
          title: record.title,
          artist: record.artistsLine || artistLine(track),
          albumTitle: record.albumTitle || track.albumTitle,
        },
      };
    }
    // A `ready` row whose file is gone must not fail the play: degrade it and stream.
    await deps.onMissingFile?.(record);
  }
  deps.pin?.(null);
  return deps.stream(track);
}

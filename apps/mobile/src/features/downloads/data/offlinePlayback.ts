/**
 * The player's source resolver, with the download list in front of the stream.
 *
 * This is the one seam that makes "a downloaded album plays with the server stopped" true rather
 * than promised. It is a pure decision over two injected things: the row for the track, and the
 * stream resolver that needs the server. Order, and why:
 *
 * 1. **A `ready` row wins.** The local file is loaded with no headers and no network, so a dead
 *    server is irrelevant; the play is stamped for eviction order.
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
import { isPlayableOffline } from '../domain/downloadTask';

export type OfflinePlaybackDeps = {
  store: Pick<DownloadStore, 'get'>;
  stream: StreamSourceFor;
  /** Stamps a local play for eviction order. Optional so the test can stay pure. */
  markPlayed?: (trackId: string) => Promise<void>;
  /** Tells the engine which track must survive eviction. Optional for the same reason. */
  pin?: (trackId: string | null) => void;
};

export async function streamSourceWithDownloads(
  track: Track,
  deps: OfflinePlaybackDeps,
): Promise<StreamSource> {
  const record = await deps.store.get(track.id);
  if (record !== null && isPlayableOffline(record)) {
    deps.pin?.(track.id);
    await deps.markPlayed?.(track.id);
    return {
      uri: record.localUri as string,
      metadata: {
        title: record.title,
        artist: record.artistsLine || artistLine(track),
        albumTitle: record.albumTitle || track.albumTitle,
      },
    };
  }
  deps.pin?.(null);
  return deps.stream(track);
}

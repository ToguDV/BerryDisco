/**
 * The download wiring: one engine, one store, one transport, and the track→row mapping.
 *
 * Everything a screen needs is behind `DownloadsController`, which is what a screen takes as a
 * prop; the singleton below is only what the app hands to the routes. That keeps the screens
 * renderable with a fake controller and keeps `expo-sqlite` / `expo-file-system` out of their
 * module graphs.
 *
 * The album action is `keepOfflineAlbum(album)`: metadata comes from the `Track` objects the
 * album screen already loaded, so a download never re-reads the library to learn a title.
 */

import { apiConfig } from '@/core/config/apiConfig';
import { artistLine, type Track } from '@/features/library/domain/entities';

import { ApiDownloadTransport } from '../data/apiDownloadTransport';
import { registerOfflinePlayback } from '../data/downloadRegistry';
import { SqliteDownloadStore } from '../data/sqliteDownloadStore';
import { DownloadEngine } from '../domain/downloadEngine';
import type { DownloadMetadata, DownloadRecord } from '../domain/downloadTask';

export type DownloadsController = {
  list(): Promise<DownloadRecord[]>;
  /** Queues every track of an album that is not already downloaded, then downloads them. */
  keepOffline(tracks: readonly Track[]): Promise<DownloadRecord[]>;
  /** Re-attempts every failed row (the manager's retry). */
  retryFailed(): Promise<DownloadRecord[]>;
  remove(trackId: string): Promise<void>;
  /** Deletes every track of one album: the manager's row action. */
  removeAlbum(albumId: string): Promise<void>;
  /** Bytes held by ready downloads, for the manager's storage line. */
  budgetBytes: number;
};

/** The row fields a track contributes. Nothing is derived: every value is the server's. */
export function downloadMetadataOf(track: Track): DownloadMetadata {
  return {
    trackId: track.id,
    albumId: track.albumId,
    title: track.title,
    artistsLine: artistLine(track),
    albumTitle: track.albumTitle,
    durationMs: track.durationMs,
    discNo: track.discNo,
    trackNo: track.trackNo,
    container: track.container,
  };
}

export function controllerOver(engine: DownloadEngine): DownloadsController {
  return {
    list: () => engine.list(),
    keepOffline: (tracks) => engine.keepOffline(tracks.map(downloadMetadataOf)),
    retryFailed: async () => {
      const rows = await engine.list();
      const failed = rows.filter((row) => row.stage === 'failed');
      return engine.keepOffline(failed.map(toMetadata));
    },
    remove: (trackId) => engine.remove(trackId),
    removeAlbum: (albumId) => engine.removeAlbum(albumId),
    budgetBytes: apiConfig.downloads.budgetBytes,
  };
}

function toMetadata(record: DownloadRecord): DownloadMetadata {
  return {
    trackId: record.trackId,
    albumId: record.albumId,
    title: record.title,
    artistsLine: record.artistsLine,
    albumTitle: record.albumTitle,
    durationMs: record.durationMs,
    discNo: record.discNo,
    trackNo: record.trackNo,
    container: record.container,
  };
}

/** The app's engine. Tests never import this module; screens take a controller by prop. */
const transport = new ApiDownloadTransport();

export const downloadEngine = new DownloadEngine({
  store: new SqliteDownloadStore(),
  transport,
  budgetBytes: apiConfig.downloads.budgetBytes,
});

export const downloadsController: DownloadsController = controllerOver(downloadEngine);

/**
 * Makes the player prefer a `ready` local file over the stream (`data/offlinePlayback.ts`).
 *
 * Registered at module load, and the root layout imports this module, so the resolution is in
 * place before the first play of a cold start — a queued track from a playlist is downloaded
 * audio too, not only an album opened from the offline manager.
 */
const store = downloadEngine;

registerOfflinePlayback({
  store: {
    get: (trackId) => store.get(trackId),
  },
  markPlayed: (trackId) => store.markPlayed(trackId),
  pin: (trackId) => store.setPlayingTrack(trackId),
  // A `ready` row is only a claim until the file is checked: a missing file degrades the row
  // and the play falls back to the stream instead of failing on a dead `file://` URI.
  exists: (localUri) => transport.exists?.(localUri) ?? true,
  onMissingFile: (record) => store.markFileMissing(record.trackId),
});

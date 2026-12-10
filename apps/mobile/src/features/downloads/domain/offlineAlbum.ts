/**
 * An album, rebuilt from local files while the server is unreachable.
 *
 * This is the one place the client is allowed to show library data the server did not just send,
 * and the permission is narrow (`ADR-0007`, `ROADMAP.md` M3 exit criterion 4):
 *
 * * only tracks with a `ready` download and a local file appear — the list never gains a row the
 *   server never had, and never pads itself to a remembered track count;
 * * the copy of each field is the one stored when the download was queued, marked stale with the
 *   instant the offline read happened, so the screen can say the data is not fresh;
 * * the order is the album's own (disc, then track), because that is how the server orders it.
 */

import { isPlayableOffline, type DownloadRecord } from './downloadTask';

export type OfflineTrack = {
  trackId: string;
  title: string;
  artistsLine: string;
  durationMs: number;
  discNo: number;
  trackNo: number;
  /** The local file the player loads. */
  localUri: string;
};

export type OfflineAlbum = {
  albumId: string;
  albumTitle: string;
  tracks: readonly OfflineTrack[];
  /** Instant of the offline read: every field here predates it. */
  staleSince: number;
};

/**
 * The album as stored, or null when no track of it is downloaded.
 *
 * `missingTrackIds` is deliberately not a field: the client cannot know which tracks an album
 * has without the server, and a guess is exactly the invented state ADR-0007 forbids.
 */
export function offlineAlbumOf(
  albumId: string,
  records: readonly DownloadRecord[],
  now: number,
): OfflineAlbum | null {
  const ready = records.filter(
    (record) => record.albumId === albumId && isPlayableOffline(record),
  );
  if (ready.length === 0) return null;
  const tracks = [...ready]
    .sort((left, right) => left.discNo - right.discNo || left.trackNo - right.trackNo)
    .map((record) => ({
      trackId: record.trackId,
      title: record.title,
      artistsLine: record.artistsLine,
      durationMs: record.durationMs,
      discNo: record.discNo,
      trackNo: record.trackNo,
      localUri: record.localUri as string,
    }));
  return {
    albumId,
    albumTitle: ready[0]?.albumTitle ?? '',
    tracks,
    staleSince: now,
  };
}

/**
 * Every downloaded album, newest download first: the offline manager's list.
 *
 * Albums are grouped by id and titled from the newest record of the group, so a re-tagged album
 * whose downloads happened at different times shows the title of the most recent one.
 */
export function offlineAlbums(records: readonly DownloadRecord[], now: number): OfflineAlbum[] {
  const ids = new Set(
    records.filter((record) => isPlayableOffline(record)).map((record) => record.albumId),
  );
  return [...ids]
    .map((albumId) => offlineAlbumOf(albumId, records, now))
    .filter((album): album is OfflineAlbum => album !== null);
}

import type { Track } from './entities';

/**
 * Album track order: disc, then track number, then title, then id.
 *
 * `GET /albums/{id}` does not embed tracks and the v1 sort vocabulary has no disc/track field,
 * so the contract tells the client to order them itself. Unknown numbers (`0`) sort after known
 * ones; they never move a track to the front of an album.
 */
export function orderAlbumTracks(tracks: readonly Track[]): Track[] {
  return [...tracks].sort((a, b) => {
    const disc = rank(a.discNo) - rank(b.discNo);
    if (disc !== 0) return disc;
    const track = rank(a.trackNo) - rank(b.trackNo);
    if (track !== 0) return track;
    const title = a.title.toLowerCase().localeCompare(b.title.toLowerCase());
    if (title !== 0) return title;
    return a.id.localeCompare(b.id);
  });
}

function rank(value: number): number {
  return value <= 0 ? 1 << 20 : value;
}

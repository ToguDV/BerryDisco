/**
 * The wire -> domain boundary. The contract is the source of truth for what a server *should*
 * send; these cases pin what happens when it sends less, which is the failure a proxy, an older
 * build or a truncated fixture produces.
 */

import { albumFromWire, artistFromWire, genreFromWire, trackFromWire } from './wireMappers';
import { makeAlbum, makeArtist, makeGenre, makeTrack, trackWire } from './testFixtures';

describe('trackFromWire', () => {
  it('maps a complete contract object one to one', () => {
    expect(trackFromWire(trackWire({ id: 't1' }))).toEqual(
      makeTrack({ id: 't1', playCount: 0, lastPlayedAt: null }),
    );
  });

  it('maps a sparse object without inventing values', () => {
    const track = trackFromWire({ id: 'sparse', title: 'Untitled' });

    expect(track).toEqual({
      id: 'sparse',
      title: 'Untitled',
      artists: [],
      albumId: '',
      albumTitle: '',
      albumArtistId: '',
      albumArtistName: '',
      genreId: null,
      genreName: null,
      discNo: 0,
      trackNo: 0,
      year: null,
      durationMs: 0,
      codec: 'unknown',
      container: 'unknown',
      bitrateKbps: 0,
      lossless: false,
      sampleRateHz: 0,
      channels: 0,
      fileSizeBytes: 0,
      metadataConfidence: 'low',
      playCount: 0,
      lastPlayedAt: null,
      addedAt: '',
      hasCover: false,
    });
  });

  it('keeps the ISO strings the server sent, never Date objects', () => {
    const track = trackFromWire(
      trackWire({
        id: 't2',
        addedAt: '2026-10-01T09:15:00Z',
        lastPlayedAt: '2026-12-04T20:11:03Z',
        hasCover: true,
      }),
    );
    expect(track.addedAt).toBe('2026-10-01T09:15:00Z');
    expect(track.lastPlayedAt).toBe('2026-12-04T20:11:03Z');
    expect(track.hasCover).toBe(true);
  });

  it('drops credits that cannot be linked or deduped', () => {
    const track = trackFromWire(
      trackWire({
        id: 't3',
        artists: [
          { id: 'a1', name: 'Aphex Twin' },
          null,
          { name: 'No id' },
          { id: '', name: 'Empty id' },
          { id: 'a2' },
        ],
      }),
    );
    expect(track.artists).toEqual([
      { id: 'a1', name: 'Aphex Twin' },
      { id: 'a2', name: '' },
    ]);
  });

  it('does not treat a lossy file as lossless', () => {
    const track = trackFromWire(
      trackWire({ id: 't4', codec: 'mp3', bitrateMode: 'lossy', bitrateKbps: 320 }),
    );
    expect(track.lossless).toBe(false);
    expect(track.codec).toBe('mp3');
  });
});

describe('albumFromWire, artistFromWire and genreFromWire', () => {
  it('map the browse entities', () => {
    expect(
      albumFromWire({
        id: 'al1',
        title: 'Selected Ambient Works 85-92',
        albumArtistId: 'ar1',
        albumArtistName: 'Aphex Twin',
        year: 1992,
        trackCount: 13,
        durationMs: 4201000,
        addedAt: '2026-10-01T09:15:00Z',
        hasCover: true,
      }),
    ).toEqual(makeAlbum({ id: 'al1', albumArtistId: 'ar1' }));

    expect(
      artistFromWire({
        id: 'ar1',
        name: 'Aphex Twin',
        sortName: 'Aphex Twin',
        albumCount: 6,
        trackCount: 104,
      }),
    ).toEqual(makeArtist({ id: 'ar1' }));

    expect(
      genreFromWire({ id: 'g1', slug: 'ambient', name: 'Ambient', trackCount: 389 }),
    ).toEqual(makeGenre({ id: 'g1' }));
  });

  it('defaults missing browse fields to null, zero or an empty list', () => {
    expect(albumFromWire({ id: 'al2' })).toEqual(
      makeAlbum({
        id: 'al2',
        title: '',
        albumArtistId: '',
        albumArtistName: '',
        year: null,
        trackCount: 0,
        durationMs: 0,
        addedAt: '',
        hasCover: false,
      }),
    );
    expect(artistFromWire({ id: 'ar2', albumCount: 2 })).toMatchObject({
      albumCount: 2,
      trackCount: 0,
      name: '',
      sortName: '',
    });
    expect(genreFromWire({ id: 'g2', trackCount: 3 })).toMatchObject({
      trackCount: 3,
      slug: '',
      name: '',
    });
  });
});

/**
 * The offline album projection, and the acceptance case behind it: a downloaded album plays with
 * the server stopped (ROADMAP M3 exit criterion 4), at the level of state and logic the host can
 * prove. No device runs here — `TESTING.md` §8.4 records the Android half as deferred.
 */

import { MemoryDownloadStore } from '../data/memoryDownloadStore';
import type { DownloadTransport } from './downloadPorts';
import { DownloadEngine } from './downloadEngine';
import type { DownloadRecord } from './downloadTask';
import { makeMetadata, makeReady } from './downloadFixtures';
import { offlineAlbumOf, offlineAlbums } from './offlineAlbum';
import { streamSourceWithDownloads } from '../data/offlinePlayback';
import type { StreamSource } from '@/features/player/domain/audioEngine';
import type { Track } from '@/features/library/domain/entities';

const transport: DownloadTransport = {
  fetch: async (target) => ({
    localUri: `file:///downloads/${target.trackId}.flac`,
    sizeBytes: 1_000,
  }),
  delete: async () => undefined,
};

const album = [
  makeMetadata({ trackId: 'a2', trackNo: 2, discNo: 1, title: 'Tha', durationMs: 200_000 }),
  makeMetadata({ trackId: 'a1', trackNo: 1, discNo: 1, title: 'Xtal' }),
];

function trackOf(id: string, title: string): Track {
  return {
    id,
    title,
    artists: [{ id: 'ar1', name: 'Aphex Twin' }],
    albumId: 'a1',
    albumTitle: 'Selected Ambient Works 85-92',
    albumArtistId: 'ar1',
    albumArtistName: 'Aphex Twin',
    genreId: null,
    genreName: null,
    discNo: 1,
    trackNo: 1,
    year: 1992,
    durationMs: 295_000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 900,
    lossless: true,
    sampleRateHz: 44_100,
    channels: 2,
    fileSizeBytes: 40_000_000,
    metadataConfidence: 'high',
    playCount: 0,
    lastPlayedAt: null,
    addedAt: '2026-12-01T00:00:00Z',
    hasCover: true,
  };
}

describe('offlineAlbumOf', () => {
  it('returns the album in disc/track order, marked stale at the instant of the read', () => {
    const records: DownloadRecord[] = [
      makeReady({ trackId: 'a2', trackNo: 2, title: 'Tha' }),
      makeReady({ trackId: 'a1', trackNo: 1, title: 'Xtal' }),
      // A queued row is not a file: it must not appear as a playable track.
      makeReady({ trackId: 'a3', trackNo: 3, title: 'Queued', stage: 'queued', localUri: null }),
    ];

    const offline = offlineAlbumOf('a1', records, 9_000);

    expect(offline).not.toBeNull();
    expect(offline?.staleSince).toBe(9_000);
    expect(offline?.albumTitle).toBe('Selected Ambient Works 85-92');
    expect(offline?.tracks.map((track) => track.trackId)).toEqual(['a1', 'a2']);
    // No padding to a remembered track count: the list is exactly what is downloaded.
    expect(offline?.tracks).toHaveLength(2);
  });

  it('is null when no track of the album is downloaded', () => {
    expect(offlineAlbumOf('a9', [makeReady()], 1)).toBeNull();
  });

  it('groups every downloaded album, once per album id', () => {
    const records = [
      makeReady({ trackId: 'a1', albumId: 'a1' }),
      makeReady({ trackId: 'b1', albumId: 'b2', albumTitle: 'Other' }),
    ];

    expect(offlineAlbums(records, 1).map((entry) => entry.albumId)).toEqual(['a1', 'b2']);
  });
});

describe('a downloaded album with the server stopped', () => {
  const serverStopped = async (): Promise<StreamSource> => {
    throw { kind: 'network' };
  };

  it('plays every track from its local file, without asking the server', async () => {
    const store = new MemoryDownloadStore();
    const engine = new DownloadEngine({ store, transport, budgetBytes: 1_000_000 });
    await engine.keepOffline(album);

    for (const id of ['a1', 'a2']) {
      const source = await streamSourceWithDownloads(trackOf(id, 'Xtal'), {
        store,
        stream: serverStopped,
        markPlayed: (trackId) => engine.markPlayed(trackId),
      });
      expect(source.uri).toBe(`file:///downloads/${id}.flac`);
      expect(source.headers).toBeUndefined();
    }

    // The play is stamped, so eviction will keep what the user just listened to.
    expect((await store.get('a1'))?.lastPlayedAt).not.toBeNull();
    expect((await store.get('a2'))?.lastPlayedAt).not.toBeNull();
  });

  it('does not pretend a track is downloaded when it is not', async () => {
    const store = new MemoryDownloadStore();
    const engine = new DownloadEngine({ store, transport, budgetBytes: 1_000_000 });
    // Only `a1` is downloaded; `a2` is the track the server would have streamed.
    await engine.keepOffline([album[1] as (typeof album)[number]]);

    await expect(
      streamSourceWithDownloads(trackOf('a2', 'Tha'), { store, stream: serverStopped }),
    ).rejects.toEqual({ kind: 'network' });
  });

  it('streams instead of loading a dead file:// URI when the ready file is gone', async () => {
    const store = new MemoryDownloadStore([makeReady({ trackId: 'a1' })]);
    const degraded: string[] = [];
    const streamed = async (): Promise<StreamSource> => ({
      uri: 'https://server.example/stream/a1',
      headers: { Authorization: 'Bearer x' },
    });

    const source = await streamSourceWithDownloads(trackOf('a1', 'Xtal'), {
      store,
      stream: streamed,
      exists: async () => false,
      onMissingFile: async (record) => {
        degraded.push(record.trackId);
      },
    });

    expect(source.uri).toBe('https://server.example/stream/a1');
    expect(degraded).toEqual(['a1']);
  });

  it('plays the local file when the exists check passes', async () => {
    const store = new MemoryDownloadStore([makeReady({ trackId: 'a1' })]);
    const degraded: string[] = [];

    const source = await streamSourceWithDownloads(trackOf('a1', 'Xtal'), {
      store,
      stream: serverStopped,
      exists: async () => true,
      onMissingFile: async (record) => {
        degraded.push(record.trackId);
      },
    });

    expect(source.uri).toBe('file:///downloads/a1.flac');
    expect(degraded).toEqual([]);
  });

  it('reports the album offline only from its ready rows', async () => {
    const store = new MemoryDownloadStore();
    const engine = new DownloadEngine({ store, transport, budgetBytes: 1_000_000 });
    await engine.keepOffline(album);

    const offline = offlineAlbumOf('a1', await engine.list(), 7_000);

    expect(offline?.tracks.map((track) => track.localUri)).toEqual([
      'file:///downloads/a1.flac',
      'file:///downloads/a2.flac',
    ]);
    expect(offline?.staleSince).toBe(7_000);
  });
});

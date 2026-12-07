import type { Track } from '@/features/library/domain/entities';

import { trackFixture } from '../presentation/playerFakes';
import { streamSourceFor } from './streamSource';

/**
 * The stream source is the only place the bearer header and the lock-screen metadata are put
 * together. No artwork: the cover route needs the header and the media session cannot send it.
 */
jest.mock('@/core/services', () => ({
  api: { url: (path: string) => `http://127.0.0.1:8787${path}` },
  tokenGate: {
    accessToken: 'test-token',
    canRefresh: false,
    rotate: jest.fn(async () => 'rotated-token'),
  },
}));

function withArtists(track: Track, names: string[]): Track {
  return {
    ...track,
    artists: names.map((name, index) => ({ id: `artist-${index + 1}`, name })),
  };
}

describe('streamSourceFor', () => {
  it('points at the stream route with the bearer header', async () => {
    const source = await streamSourceFor(trackFixture({ id: 't1' }));

    expect(source.uri).toBe('http://127.0.0.1:8787/tracks/t1/stream');
    expect(source.headers).toEqual({ Authorization: 'Bearer test-token' });
  });

  it('fills the lock-screen metadata from the track', async () => {
    const track = withArtists(trackFixture({ id: 't1', title: 'Xtal' }), [
      'Aphex Twin',
      'Second Artist',
    ]);

    const source = await streamSourceFor(track);

    expect(source.metadata).toEqual({
      title: 'Xtal',
      artist: 'Aphex Twin, Second Artist',
      albumTitle: 'Selected Ambient Works 85-92',
    });
    // The cover route needs the bearer header, which the media session cannot send.
    expect(source.metadata?.artworkUrl).toBeUndefined();
  });
});

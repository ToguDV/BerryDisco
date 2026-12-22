import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from './api-client.js';
import type { Logger } from './logger.js';
import { startStreamProxy, type StreamProxy } from './stream-proxy.js';

const ARTIST_ID = '0194d3f2-5100-7000-8000-000000000001';
const ALBUM_ID = '0194d3f2-5200-7000-8000-000000000001';
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const silentLogger: Logger = {
  level: 'silent',
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silentLogger,
};

let proxy: StreamProxy | null = null;

afterEach(async () => {
  await proxy?.close().catch(() => undefined);
  proxy = null;
});

describe('stream proxy artist image route', () => {
  it('forwards /artist-image/{id} to getArtistImage with the bearer token in main and returns headers and bytes', async () => {
    const fetchMedia = vi.fn(
      async () =>
        new Response(PNG, {
          status: 200,
          headers: {
            'content-type': 'image/png',
            etag: 'W/"0123456789abcdef"',
            'cache-control': 'private, max-age=86400',
          },
        }),
    );
    proxy = await startStreamProxy({ fetchMedia } as unknown as ApiClient, silentLogger);

    const response = await fetch(`${proxy.baseUrl}/artist-image/${ARTIST_ID}`, {
      headers: { 'if-none-match': 'W/"0123456789abcdef"' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('etag')).toBe('W/"0123456789abcdef"');
    expect(response.headers.get('cache-control')).toBe('private, max-age=86400');
    expect(Buffer.from(await response.arrayBuffer()).equals(PNG)).toBe(true);
    expect(fetchMedia).toHaveBeenCalledWith(
      'getArtistImage',
      ARTIST_ID,
      { 'if-none-match': 'W/"0123456789abcdef"' },
      'GET',
    );
  });


  it('forwards /album-cover/{id} to getAlbumCover with the bearer token in main', async () => {
    const fetchMedia = vi.fn(
      async () =>
        new Response(PNG, {
          status: 200,
          headers: { 'content-type': 'image/png', etag: 'W/"0123456789abcdef"' },
        }),
    );
    proxy = await startStreamProxy({ fetchMedia } as unknown as ApiClient, silentLogger);
    const response = await fetch(`${proxy.baseUrl}/album-cover/${ALBUM_ID}`);
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer()).equals(PNG)).toBe(true);
    expect(fetchMedia).toHaveBeenCalledWith('getAlbumCover', ALBUM_ID, {}, 'GET');
  });

  it('rejects non-UUID ids and unknown media kinds before calling the API', async () => {
    const fetchMedia = vi.fn();
    proxy = await startStreamProxy({ fetchMedia } as unknown as ApiClient, silentLogger);

    for (const path of [
      '/artist-image/not-a-uuid',
      '/album-cover/not-a-uuid',
      '/artist-image/../cover/x',
      '/other/uid',
    ]) {
      const response = await fetch(`${proxy.baseUrl}${path}`);
      expect(response.status, path).toBe(404);
      await response.arrayBuffer();
    }
    expect(fetchMedia).not.toHaveBeenCalled();
  });
});

import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  LIBRARY_QUERY_KEYS,
  invalidateLibraryQueries,
  invalidatePlaylistQueries,
} from './query-invalidation';

function clientWith(keys: readonly unknown[][]): QueryClient {
  const client = new QueryClient();
  for (const key of keys) client.setQueryData(key, { ok: true });
  return client;
}

describe('query invalidation', () => {
  it('invalidates Home, For You, recommendation and stats caches after a library change', () => {
    const keys: unknown[][] = [
      ['home', 'recent-albums'],
      ['home', 'recent-tracks'],
      ['home', 'playlists'],
      ['home', 'top-artists', '2026-12-01'],
      ['foryou', 'seed-tracks'],
      ['rec-discovery'],
      ['rec-forgotten'],
      ['stats', 'year-in-review'],
      ['tracks', { albumId: 'a' }],
      ['server-stats'],
      ['session'],
      ['uploads', 'list'],
    ];
    const client = clientWith(keys);

    invalidateLibraryQueries(client);

    for (const key of keys.slice(0, 10)) {
      expect(client.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
    }
    expect(client.getQueryState(['session'])?.isInvalidated).toBe(false);
    expect(client.getQueryState(['uploads', 'list'])?.isInvalidated).toBe(false);
    expect(LIBRARY_QUERY_KEYS.some((key) => key[0] === 'home')).toBe(true);
  });

  it('invalidates playlist detail/items and Home smart-playlist caches together', () => {
    const keys: unknown[][] = [
      ['playlists', 'page'],
      ['playlist', 'p1'],
      ['playlist-items', 'p1'],
      ['home', 'playlists'],
      ['tracks'],
    ];
    const client = clientWith(keys);

    invalidatePlaylistQueries(client, 'p1');

    for (const key of keys.slice(0, 4)) {
      expect(client.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
    }
    expect(client.getQueryState(['tracks'])?.isInvalidated).toBe(false);
    expect(client.getQueryCache().findAll({ queryKey: ['playlists'] })).toHaveLength(1);
  });
});

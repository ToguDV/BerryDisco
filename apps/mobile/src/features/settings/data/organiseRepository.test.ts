import { ApiOrganiseRepository } from './organiseRepository';

describe('ApiOrganiseRepository', () => {
  it('reads the dry-run plan summary and entries and applies with confirm:true', async () => {
    const entry = {
      trackId: 't1',
      from: 'old/song.mp3',
      to: 'Artist/Album/01 - Song.mp3',
      collision: null,
    };
    const calls: Array<{ path: string; options?: unknown }> = [];
    const fake = {
      request: async (path: string, options?: unknown) => {
        calls.push({ path, options });
        if (path.startsWith('/library/organise/plan')) {
          return {
            generatedAt: '2026-12-11T00:00:00Z',
            summary: { tracks: 10, moves: 3, unchanged: 7, collisions: 1, blocked: 0 },
            truncated: false,
            entries: [entry],
          };
        }
        return {};
      },
    };
    const repo = new ApiOrganiseRepository(fake as never);

    await expect(repo.plan()).resolves.toEqual({
      moves: 3,
      unchanged: 7,
      collisions: 1,
      entries: [entry],
    });
    await repo.apply();

    expect(calls[0]?.path).toBe('/library/organise/plan?limit=100');
    expect(calls[1]).toMatchObject({
      path: '/library/organise/apply',
      options: { method: 'POST', body: { confirm: true } },
    });
  });

  it('propagates a rejected plan and a rejected apply instead of swallowing them', async () => {
    const failure = { kind: 'server', status: 503, code: 'service_unavailable', details: {} };
    const repo = new ApiOrganiseRepository({
      request: async () => {
        throw failure;
      },
    } as never);

    await expect(repo.plan()).rejects.toEqual(failure);
    await expect(repo.apply()).rejects.toEqual(failure);
  });
});

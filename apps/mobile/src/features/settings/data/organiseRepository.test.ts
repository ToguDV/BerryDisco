import { ApiOrganiseRepository } from './organiseRepository';

describe('ApiOrganiseRepository', () => {
  it('reads the dry-run plan summary and applies with confirm:true', async () => {
    const calls: Array<{ path: string; options?: unknown }> = [];
    const fake = {
      request: async (path: string, options?: unknown) => {
        calls.push({ path, options });
        if (path.startsWith('/library/organise/plan')) {
          return {
            generatedAt: '2026-12-11T00:00:00Z',
            summary: { tracks: 10, moves: 3, unchanged: 7, collisions: 1, blocked: 0 },
            truncated: false,
            entries: [],
          };
        }
        return {};
      },
    };
    const repo = new ApiOrganiseRepository(fake as never);

    await expect(repo.plan()).resolves.toEqual({ moves: 3, unchanged: 7, collisions: 1 });
    await repo.apply();

    expect(calls[1]).toMatchObject({
      path: '/library/organise/apply',
      options: { method: 'POST', body: { confirm: true } },
    });
  });
});

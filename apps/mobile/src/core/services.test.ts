import { serverFailure } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';

jest.mock('@/core/media/cover', () => ({
  clearCoverCache: jest.fn(async () => undefined),
  forgetCovers: jest.fn(),
  loadCover: jest.fn(async () => null),
}));

import { clearSessionState, queryClient } from './services';

const cover = jest.requireMock('@/core/media/cover') as { clearCoverCache: jest.Mock };

/**
 * A session boundary tears down everything the session filled.
 *
 * ADR-0007: the cache is keyed by server id and drops what the server no longer returns; the
 * cover cache is keyed the same way; and the failure banner of the old server is not a failure
 * on the new one. `cover.ts` and `failureSurface.ts` both claim this happens at sign-out — this
 * is the test that makes the claim true.
 */

beforeEach(() => {
  queryClient.clear();
  useFailureSurface.setState({ failure: null });
  cover.clearCoverCache.mockClear();
});

describe('clearSessionState', () => {
  it('cancels in-flight queries, clears the cache, the banner and the cover cache', async () => {
    const cancel = jest.spyOn(queryClient, 'cancelQueries');
    // A query that will never answer on its own: only cancellation ends it.
    const inFlight = queryClient.fetchQuery({
      queryKey: ['tracks', 'in-flight'],
      queryFn: () => new Promise<never>(() => undefined),
    });
    inFlight.catch(() => undefined);
    queryClient.setQueryData(['tracks', 'settled'], { items: [{ id: 't1' }] });
    useFailureSurface.getState().show(serverFailure(401, 'invalid_grant'));

    await clearSessionState();

    await expect(inFlight).rejects.toThrow('CancelledError');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(useFailureSurface.getState().failure).toBeNull();
    expect(cover.clearCoverCache).toHaveBeenCalledTimes(1);
    cancel.mockRestore();
  });

  it('is idempotent: a second call on an empty session is not an error', async () => {
    await clearSessionState();
    await expect(clearSessionState()).resolves.toBeUndefined();
    expect(cover.clearCoverCache).toHaveBeenCalledTimes(2);
  });
});

import { QueryClient } from '@tanstack/react-query';

import { ApiClient } from '@/api/client';
import { ServerOriginStore } from '@/core/config/serverStore';
import { useFailureSurface } from '@/core/errors/failureSurface';
import { TokenGate } from '@/core/http/tokenGate';
import { clearCoverCache } from '@/core/media/cover';
import { secretStore } from '@/core/storage/secretStore';
import { AuthRepository } from '@/features/auth/data/authRepository';
import { createAuthStore } from '@/features/auth/presentation/authStore';

/**
 * The composition root. One instance of everything that must be a singleton, and nothing else
 * in the app constructs one.
 *
 * Queries never retry on their own: a retry is a decision (only `service_unavailable`,
 * `internal_error`, `rate_limited` and transport failures may be retried) and an invisible
 * automatic retry of `invalid_credentials` is exactly the bug AC-05 names.
 */
export const serverStore = new ServerOriginStore(secretStore);
export const tokenGate = new TokenGate();
export const api = new ApiClient({ origin: () => serverStore.get(), tokens: tokenGate });
export const authRepository = new AuthRepository({
  api,
  tokens: tokenGate,
  store: secretStore,
  serverStore,
});
export const useAuth = createAuthStore(authRepository);

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 0,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
    },
    mutations: { retry: false },
  },
});

/**
 * A session ends: every cache keyed by a server id must stop answering (ADR-0007), and nothing
 * from the old session may reach the next one.
 *
 * Four things go, in this order: in-flight queries are cancelled (a response that arrives after
 * sign-out cannot repopulate a cache), the query cache is cleared, the failure banner of the old
 * session is dismissed (a 401 from the previous server is not a failure on the new one), and the
 * cover cache — memory and disk — is emptied because its keys are server ids.
 *
 * Awaited by the caller: cancelling is asynchronous, and a query that resolves in between would
 * land in a cache that has already been cleared.
 */
export async function clearSessionState(): Promise<void> {
  await queryClient.cancelQueries();
  queryClient.clear();
  useFailureSurface.getState().clear();
  await clearCoverCache();
}

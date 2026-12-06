import { QueryClient } from '@tanstack/react-query';

import { ApiClient } from '@/api/client';
import { ServerOriginStore } from '@/core/config/serverStore';
import { TokenGate } from '@/core/http/tokenGate';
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

/** A session ends: every cache keyed by a server id must stop answering (ADR-0007). */
export function clearSessionCaches(): void {
  queryClient.clear();
}

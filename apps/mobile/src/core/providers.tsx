import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';

import { queryClient } from '@/core/services';

/**
 * The composition root of the client, mounted once by the root layout.
 *
 * It lives in `src/`, not next to `app/_layout.tsx`: `expo-router` bundles everything under
 * `app/` as a route, and a module there without a default export is a route that renders
 * nothing (plus a dev-time warning). `app/` holds one file per URL; app-wide wiring lives here.
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <StatusBar style="light" />
        {children}
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

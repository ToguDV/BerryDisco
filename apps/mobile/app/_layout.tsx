import { Redirect, Stack, usePathname } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { clearSessionCaches, useAuth } from '@/core/services';
import { BerryText } from '@/design/components';
import { theme } from '@/design/theme';
import { configureBackgroundAudio } from '@/features/player/data/expoAudioEngine';
import { useTelemetryLifecycle } from '@/features/telemetry/presentation/useTelemetryLifecycle';
import { Providers } from './Providers';

export const unstable_settings = { initialRouteName: '(tabs)' };

const PUBLIC_ROUTES = ['/connect', '/login'];

/**
 * The session gate, for every route.
 *
 * `app/index.tsx` redirects the cold start, but it cannot protect a deep link: a web URL, an
 * intent or a browser reload lands directly on `/library` and would render the shell with no
 * session. The gate covers all of them with one rule — signed out means connect or login, signed
 * in means everything else — and shows the one restoring state while the stored refresh token is
 * being rotated.
 */
function AuthGate({ children }: { children: ReactNode }) {
  const phase = useAuth((state) => state.phase);
  const server = useAuth((state) => state.server);
  const pathname = usePathname();
  const isPublic = PUBLIC_ROUTES.includes(pathname);

  if (phase === 'restoring') {
    return (
      <View style={styles.restoring}>
        <BerryText variant="titleLg" tone="secondary">
          BerryDisco
        </BerryText>
        <ActivityIndicator
          accessibilityLabel="Loading"
          size="small"
          color={theme.color.text.tertiary}
          style={styles.spinner}
        />
      </View>
    );
  }
  if (phase === 'signedOut' && !isPublic) {
    return <Redirect href={server ? '/login' : '/connect'} />;
  }
  if (phase === 'signedIn' && isPublic) return <Redirect href="/library" />;
  return <>{children}</>;
}

export default function RootLayout() {
  const boot = useAuth((state) => state.boot);
  const phase = useAuth((state) => state.phase);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    // Background playback is a process-wide audio mode, not a screen setting. It is configured
    // once, before any track can be loaded.
    void configureBackgroundAudio();
  }, []);

  // The buffer tick and the flush-on-background rule live with the telemetry feature; the root
  // owns only the fact that they start with the app.
  useTelemetryLifecycle();

  useEffect(() => {
    // Signing out must empty every cache that is keyed by a server id; a stale page answering
    // after a sign-out would be a request the user cannot make (ADR-0007).
    if (phase === 'signedOut') clearSessionCaches();
  }, [phase]);

  return (
    <Providers>
      <AuthGate>
        <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.color.surface.canvas },
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="upload" options={{ presentation: 'transparentModal', animation: 'fade' }} />
          <Stack.Screen name="player" options={{ animation: 'slide_from_bottom' }} />
        </Stack>
      </AuthGate>
    </Providers>
  );
}

const styles = StyleSheet.create({
  restoring: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.color.surface.canvas,
  },
  spinner: { marginTop: theme.space[6] },
});

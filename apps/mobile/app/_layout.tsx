import { Redirect, Stack, usePathname, useRouter } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Providers } from '@/core/providers';
import { clearSessionState, useAuth } from '@/core/services';
import { BerryText, FailureBanner } from '@/design/components';
import { BottomNav } from '@/design/components/BottomNav';
import type { IconRef } from '@/design/components';
import { theme } from '@/design/theme';
import { useDevAutoSignIn } from '@/features/auth/presentation/useDevAutoSignIn';
// Side-effect import: the download engine registers itself as the player's offline source
// resolver at module load, so a cold start resolves a downloaded queue before the first play.
import '@/features/downloads/presentation/downloadsRuntime';
import { configureBackgroundAudio } from '@/features/player/data/expoAudioEngine';
import { MiniPlayer } from '@/features/player/presentation/MiniPlayer';
import {
  clearQueuedMutations,
  useMutationReplayLifecycle,
} from '@/features/playlists/presentation/mutationReplayRuntime';
import { useTelemetryLifecycle } from '@/features/telemetry/presentation/useTelemetryLifecycle';
import { uploadsController } from '@/features/upload/presentation/uploadsRuntime';
import { t } from '@/i18n';

export const unstable_settings = { initialRouteName: '(tabs)' };

const PUBLIC_ROUTES = ['/connect', '/login'];

/**
 * The routes that own the whole screen, so the shell renders no chrome around them.
 *
 * `/` is the cold-start gate, `/connect` and `/login` are the session screens, `/upload` is the
 * modal sheet (90 % height over a scrim) and `/player` is now playing — the only full-screen
 * destination (`DESIGN.md` §3.2, "FULL-SCREEN ROUTES (hide both bars)"). Everything else,
 * detail routes included, is a route the 72 dp nav and the mini player stay visible on
 * (`DESIGN.md`:225 and :250).
 */
const CHROMELESS_ROUTES = new Set(['/', '/connect', '/login', '/upload', '/player']);

/** The four destinations. The words are the table's, read at the call, not at import. */
const TABS: readonly { key: string; label: () => string; icon: IconRef }[] = [
  { key: 'library', label: () => t('library.title'), icon: 'disc' },
  { key: 'search', label: () => t('common.search'), icon: 'search' },
  { key: 'playlists', label: () => t('playlists.title'), icon: 'list-music' },
  { key: 'settings', label: () => t('settings.title'), icon: 'sliders' },
];

/** A path without its trailing slash, so `/library/` and `/library` answer the same question. */
function normalized(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/**
 * Which tab is the current one. A detail route belongs to the tab whose list opened it, so
 * `/library/album/<id>` is still Library and `/collections/<id>` is still Playlists.
 */
export function activeTab(pathname: string): string {
  const path = normalized(pathname);
  if (path.startsWith('/search')) return 'search';
  if (path.startsWith('/playlists') || path.startsWith('/collections')) return 'playlists';
  if (path.startsWith('/settings')) return 'settings';
  return 'library';
}

/** Whether the shell draws the banner, the mini player and the 72 dp bar around the route. */
export function showsChrome(pathname: string): boolean {
  return !CHROMELESS_ROUTES.has(normalized(pathname));
}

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
          {t('common.appName')}
        </BerryText>
        <ActivityIndicator
          accessibilityLabel={t('common.loading')}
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

/**
 * The chrome owner: failure banner, the routed screen, the mini player, then the 72 dp bar.
 *
 * It sits at the root because the chrome is a property of the app, not of the four tabs: an
 * album, a playlist or a collection opened from a tab keeps the bar underneath (`DESIGN.md`:225),
 * the mini player stays directly above it (`:250`), and only now playing covers both. The
 * navigator is never unmounted, only the three chrome views are conditional, so entering
 * `/player` and coming back does not reset the stack.
 *
 * The bar is also the tab bar of `(tabs)`: pressing a destination navigates to that tab's route
 * with `navigate`, not `replace`, so the tab that is already mounted keeps its filter and scroll
 * offset for the session (`DESIGN.md`:268) and the stack keeps its history for Back (`:557`).
 */
function Shell() {
  const pathname = usePathname();
  const router = useRouter();
  const chromed = showsChrome(pathname);

  return (
    <View style={styles.root}>
      {chromed ? <FailureBanner /> : null}
      <View style={styles.content}>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.color.surface.canvas },
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="upload"
            options={{ presentation: 'transparentModal', animation: 'fade' }}
          />
          <Stack.Screen name="player" options={{ animation: 'slide_from_bottom' }} />
        </Stack>
      </View>
      {chromed ? <MiniPlayer /> : null}
      {chromed ? (
        <BottomNav
          tabs={TABS.map((tab) => ({ key: tab.key, label: tab.label(), icon: tab.icon }))}
          active={activeTab(pathname)}
          onSelect={(key) => router.navigate(`/${key}`)}
        />
      ) : null}
    </View>
  );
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

  // The offline playlist queue replays at launch and on every return to the foreground: the
  // queue is durable, so a cold start is the normal "back online" moment (ADR-0007, M3).
  useMutationReplayLifecycle(phase === 'signedIn');

  // Dev builds only: connect the `.env` server and sign the `.env` account in, once per launch,
  // so a cold start lands in the library with no taps (`useDevAutoSignIn`, TESTING.md §8.1).
  useDevAutoSignIn();

  useEffect(() => {
    // The upload queue is durable in SQLite, and the sheet is not what keeps it moving: a file
    // left uploading when the process died resumes here, once per signed-in session
    // (ADR-0018, TESTING.md §8). Nothing else pumps at launch — `useUploads` only mounts with
    // the sheet — so without this a queue would wait for the user to open `/upload`.
    if (phase === 'signedIn') void uploadsController().pump();
  }, [phase]);

  useEffect(() => {
    // Signing out must empty every cache that is keyed by a server id; a stale page answering
    // after a sign-out would be a request the user cannot make (ADR-0007). The queues go with
    // it: their rows name the old server's ids — upload ids for one, playlist ids for the
    // offline mutation queue — and replaying them against the next origin would send another
    // server's edits to a server that never had those playlists. The failure banner of the
    // old session is not a failure on the new one.
    if (phase !== 'signedOut') return;
    void clearSessionState();
    void uploadsController().cancelAll();
    void clearQueuedMutations();
  }, [phase]);

  return (
    <Providers>
      <AuthGate>
        <Shell />
      </AuthGate>
    </Providers>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.color.surface.canvas },
  content: { flex: 1 },
  restoring: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.color.surface.canvas,
  },
  spinner: { marginTop: theme.space[6] },
});

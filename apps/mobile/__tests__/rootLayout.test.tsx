/**
 * The root shell is the app's chrome owner, and the app's upload pump starts at launch.
 *
 * Three rules this file makes true, all of them from `DESIGN.md` §3.2 and ADR-0018:
 *
 * 1. Every route that is not `/`, `/connect`, `/login`, `/upload` or `/player` renders the
 *    failure banner, the mini player and the 72 dp bar — detail routes included, which is what
 *    the Flutter client's `ShellRoute` did and what a sibling of `(tabs)` did not (`:225`).
 * 2. The bar switches tabs with `navigate`, never `replace`, so a visited tab keeps its filter
 *    and scroll offset (`:268`) and Back has something to pop (`:557`).
 * 3. A signed-in launch pumps the durable upload queue without the sheet being opened, and a
 *    sign-out ends the session: cache, banner and upload rows (ADR-0018; TESTING.md §8).
 *
 * `expo-router` is mocked because this file asserts the shell's composition, not the navigator's
 * internals; the design gate is what renders the real routes in a browser.
 *
 * This file lives beside `app/`, never inside it: `expo-router` builds its module context with
 * `require.context(appRoot, true, …)`, so *every* file under `app/` is bundled for every platform.
 * A test in there is imported by the router's route collection and drags
 * `@testing-library/react-native` (and Node's `console`) into the native bundle, which Metro
 * rejects. `routeTree.test.ts` in this folder keeps that from happening again.
 */

import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { theme } from '@/design/theme';

const mockNav = {
  pathname: '/library',
  navigate: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
  back: jest.fn(),
};

const mockAuth = {
  phase: 'signedIn' as 'restoring' | 'signedOut' | 'signedIn',
  server: null as string | null,
  boot: jest.fn(),
};
const mockUploads = { pump: jest.fn(async () => undefined), cancelAll: jest.fn(async () => 0) };
const mockClearSessionState = jest.fn(async () => undefined);
const mockClearQueuedMutations = jest.fn(async () => undefined);

jest.mock('expo-router', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const Stack = Object.assign(
    ({ children }: { children?: unknown }) =>
      createElement(View, { testID: 'stack' }, children as never),
    { Screen: () => null },
  );
  return {
    Stack,
    Redirect: ({ href }: { href: string }) => createElement(View, { testID: `redirect:${href}` }),
    usePathname: () => mockNav.pathname,
    useRouter: () => mockNav,
  };
});

jest.mock('@/core/services', () => ({
  useAuth: (select: (state: typeof mockAuth) => unknown) => select(mockAuth),
  // The wrappers exist so the mocks themselves stay accessible to the assertions; the factories
  // may not dereference an out-of-scope binding at import time.
  clearSessionState: () => mockClearSessionState(),
}));

jest.mock('@/features/upload/presentation/uploadsRuntime', () => ({
  uploadsController: () => mockUploads,
}));

// The offline playlist replay opens the app's SQLite database, which no host here has (TESTING.md
// §8.4). This file asserts the shell's composition, so the seam is mocked the way the upload
// controller is; the replay rules themselves are tested against the in-memory queue.
jest.mock('@/features/playlists/presentation/mutationReplayRuntime', () => ({
  useMutationReplayLifecycle: () => undefined,
  clearQueuedMutations: () => mockClearQueuedMutations(),
  useMutationReplayRuntime: (select: (state: { pending: number }) => unknown) => select({ pending: 0 }),
}));

jest.mock('@/features/player/presentation/MiniPlayer', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { MiniPlayer: () => createElement(View, { testID: 'mini-player' }) };
});

jest.mock('@/design/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    BerryText: ({ children }: { children?: unknown }) =>
      createElement(Text, null, children as never),
    FailureBanner: () => createElement(View, { testID: 'failure-banner' }),
  };
});

jest.mock('@/features/player/data/expoAudioEngine', () => ({
  configureBackgroundAudio: jest.fn(async () => undefined),
}));

jest.mock('@/features/telemetry/presentation/useTelemetryLifecycle', () => ({
  useTelemetryLifecycle: () => undefined,
}));

jest.mock('@/core/providers', () => ({
  Providers: ({ children }: { children?: unknown }) => children,
}));

jest.mock('lucide-react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const glyph = (props: Record<string, unknown>) => createElement(View, props);
  return new Proxy({}, { get: () => glyph });
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

import RootLayout from '../app/_layout';

beforeEach(() => {
  mockNav.pathname = '/library';
  mockNav.navigate.mockClear();
  mockNav.replace.mockClear();
  mockAuth.phase = 'signedIn';
  mockAuth.server = null;
  mockAuth.boot.mockClear();
  mockUploads.pump.mockClear();
  mockUploads.cancelAll.mockClear();
  mockClearSessionState.mockClear();
  mockClearQueuedMutations.mockClear();
});

const chromeRoutes = [
  '/library',
  '/library/album/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0011',
  '/library/track/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0011',
  '/library/artist/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0011',
  '/library/genre/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0011',
  '/search',
  '/playlists',
  '/playlists/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0031',
  '/playlists/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0031/add',
  '/playlists/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0031/rules',
  '/playlists/new',
  '/collections/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0041',
  '/settings',
];

describe('the root shell', () => {
  it.each(chromeRoutes)('keeps the banner, mini player and bar around %s', async (pathname) => {
    mockNav.pathname = pathname;
    const view = await render(<RootLayout />);

    expect(view.getByTestId('failure-banner')).toBeTruthy();
    expect(view.getByTestId('mini-player')).toBeTruthy();
    // Four destinations, in the order DESIGN.md §3.2 lists them.
    const tabs = view.getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    // The bar is 72 dp, the same value it had inside `(tabs)/_layout.tsx` (DESIGN.md:225). The
    // bar is the tab's parent: the same View also carries `accessibilityRole="tablist"`.
    expect(theme.layout.mobile.bottomNavHeight).toBe(72);
    const bar = StyleSheet.flatten(tabs[0]?.parent?.props.style);
    expect(bar.height).toBe(theme.layout.mobile.bottomNavHeight);
  });

  it.each(['/player', '/upload', '/', '/connect'])('draws no chrome on %s', async (pathname) => {
    mockNav.pathname = pathname;
    mockAuth.phase = pathname === '/connect' ? 'signedOut' : 'signedIn';
    const view = await render(<RootLayout />);

    expect(view.queryByTestId('failure-banner')).toBeNull();
    expect(view.queryByTestId('mini-player')).toBeNull();
    expect(view.queryAllByRole('tab')).toHaveLength(0);
  });

  it('marks the tab whose list owns a detail route', async () => {
    const cases: [string, string][] = [
      ['/library/album/01H', 'Library'],
      ['/library/genre/01H', 'Library'],
      ['/playlists/01H/rules', 'Playlists'],
      ['/collections/01H', 'Playlists'],
      ['/settings', 'Settings'],
    ];
    for (const [pathname, label] of cases) {
      mockNav.pathname = pathname;
      const view = await render(<RootLayout />);
      expect(view.getByLabelText(label).props.accessibilityState.selected).toBe(true);
      await view.unmount();
    }
  });

  it('switches tabs with navigate, so a tab keeps its state and Back has history', async () => {
    const view = await render(<RootLayout />);

    fireEvent.press(view.getByLabelText('Playlists'));

    expect(mockNav.navigate).toHaveBeenCalledWith('/playlists');
    expect(mockNav.navigate).toHaveBeenCalledTimes(1);
    expect(mockNav.replace).not.toHaveBeenCalled();
  });
});

describe('the boot pump', () => {
  it('pumps the persisted queue once the session is signed in', async () => {
    await render(<RootLayout />);

    expect(mockUploads.pump).toHaveBeenCalledTimes(1);
  });

  it('does not pump while the session is still being restored', async () => {
    mockAuth.phase = 'restoring';
    const view = await render(<RootLayout />);

    expect(view.queryByTestId('mini-player')).toBeNull();
    expect(mockUploads.pump).not.toHaveBeenCalled();
  });

  it('ends the session on sign-out: state, banner and queue', async () => {
    mockAuth.phase = 'signedOut';
    await render(<RootLayout />);

    expect(mockClearSessionState).toHaveBeenCalledTimes(1);
    expect(mockUploads.cancelAll).toHaveBeenCalledTimes(1);
    // The offline playlist queue names the old server's playlists: it goes with the session too.
    expect(mockClearQueuedMutations).toHaveBeenCalledTimes(1);
    expect(mockUploads.pump).not.toHaveBeenCalled();
  });
});

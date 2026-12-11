/**
 * The Settings tab renders the store and the server description, and nothing else.
 *
 * Three states the brief names — `Not connected` with no server, the account name and email when
 * signed in, `Sign out all devices` present — plus the three rules ported from the Flutter screen:
 * a failed `/server/info` read is an absent line (no banner, no retry), the session rows are inert
 * while the store is busy or there is no account, and a sign-out is a confirm rather than a tap
 * (`DESIGN.md` §2, §6.4): the row opens the dialog and the dialog signs out.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render } from '@testing-library/react-native';

import { useAuth } from '@/core/services';

import type { ServerInfoRepository } from '../data/serverInfoRepository';
import { SettingsScreen } from './SettingsScreen';

jest.mock('lucide-react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const glyph = (props: Record<string, unknown>) => createElement(View, props);
  return new Proxy({}, { get: () => glyph });
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), navigate: jest.fn() }),
}));

const ACCOUNT = { id: 'u1', email: 'owner@example.com', displayName: 'Owner' };

/** The store's own `signOut`, restored before every test that replaces it. */
const realSignOut = useAuth.getState().signOut;

beforeEach(() => {
  mockPush.mockClear();
});

function repositoryWith(overrides: Partial<ServerInfoRepository> = {}): ServerInfoRepository {
  return {
    read: async () => ({
      name: 'Pi Disco',
      version: '0.4.2',
      apiVersion: 'v1',
      capabilities: ['upload.chunked', 'stream.range'],
    }),
    ...overrides,
  };
}

async function renderSettings(
  repository: ServerInfoRepository,
  organise?: import('../data/organiseRepository').OrganiseRepository,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <SettingsScreen repository={repository} organise={organise} />
    </QueryClientProvider>,
  );
  // TanStack notifies subscribers on a macrotask, so flush one inside `act`: the row's settled
  // state is what every assertion below reads, and a late notification would land in the next test.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return view;
}

beforeEach(() => {
  useAuth.setState({
    phase: 'signedIn',
    session: { account: ACCOUNT, accessExpiresAt: 0 },
    server: 'https://pi5.lan',
    failure: null,
    busy: false,
    signOut: realSignOut,
  });
});

describe('SettingsScreen', () => {
  it('says Not connected when no server is remembered, and asks the server nothing', async () => {
    const read = jest.fn(async () => ({
      name: 'Pi Disco',
      version: '0.4.2',
      apiVersion: 'v1',
      capabilities: [],
    }));
    useAuth.setState({ server: null });

    const view = await renderSettings({ read });

    expect(view.getByText('Not connected')).toBeTruthy();
    expect(view.queryByText('Capabilities')).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('renders the account name and email when signed in', async () => {
    const view = await renderSettings(repositoryWith());

    expect(view.getByText('Owner')).toBeTruthy();
    expect(view.getByText('owner@example.com')).toBeTruthy();
    expect(view.queryByText('Signed out')).toBeNull();
  });

  it('renders the origin, the server line and the capability count once /server/info answers', async () => {
    const view = await renderSettings(repositoryWith());

    expect(view.getByText('https://pi5.lan')).toBeTruthy();
    expect(await view.findByText('Pi Disco · 0.4.2 · api v1')).toBeTruthy();
    expect(view.getByText('Capabilities')).toBeTruthy();
    expect(view.getByText('2')).toBeTruthy();
  });

  it('shows the skeleton while the read is in flight and nothing else in the slot', async () => {
    const view = await renderSettings({ read: () => new Promise(() => undefined) });

    expect(view.getByTestId('settings-server-loading')).toBeTruthy();
    expect(view.queryByText('Capabilities')).toBeNull();
  });

  it('drops the secondary line on failure: no banner, no retry, last-known values only', async () => {
    const view = await renderSettings({
      read: async () => {
        throw { kind: 'server', status: 503, code: 'service_unavailable', details: {} };
      },
    });

    expect(await view.findByText('https://pi5.lan')).toBeTruthy();
    expect(view.queryByText('Capabilities')).toBeNull();
    expect(view.queryByText('Server unavailable. Retry.')).toBeNull();
    expect(view.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('confirms a sign-out of this device before asking the store', async () => {
    const signOut = jest.fn(async () => undefined);
    useAuth.setState({ signOut });

    const view = await renderSettings(repositoryWith());

    await fireEvent.press(view.getByRole('button', { name: 'Sign out' }));

    // The row alone signs nothing out: the copy is the confirm, and it is DESIGN.md §2's wording.
    expect(signOut).not.toHaveBeenCalled();
    expect(view.getByText('Sign out of this device')).toBeTruthy();
    expect(view.getByText("You'll need your password to sign back in.")).toBeTruthy();

    await fireEvent.press(view.getByTestId('settings-sign-out-confirm'));

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith(false);
  });

  it('confirms Sign out all devices, then revokes every device', async () => {
    const signOut = jest.fn(async () => undefined);
    useAuth.setState({ signOut });

    const view = await renderSettings(repositoryWith());
    expect(view.getByText('Sign out all devices')).toBeTruthy();

    await fireEvent.press(view.getByRole('button', { name: 'Sign out all devices' }));

    expect(signOut).not.toHaveBeenCalled();
    expect(view.getByText('Every device must sign in again.')).toBeTruthy();

    await fireEvent.press(view.getByTestId('settings-sign-out-all-confirm'));

    expect(signOut).toHaveBeenCalledWith(true);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('cancels the confirm without signing out', async () => {
    const signOut = jest.fn(async () => undefined);
    useAuth.setState({ signOut });

    const view = await renderSettings(repositoryWith());
    await fireEvent.press(view.getByRole('button', { name: 'Sign out' }));
    await fireEvent.press(view.getByRole('button', { name: 'Cancel' }));

    expect(signOut).not.toHaveBeenCalled();
    expect(view.queryByText('Sign out of this device')).toBeNull();
  });

  it('leaves both session rows inert while busy or signed out', async () => {
    useAuth.setState({ busy: true });
    let view = await renderSettings(repositoryWith());

    expect(view.getByText('Sign out all devices')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Sign out all devices' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(view.queryByTestId('settings-sign-out-confirm')).toBeNull();
    await view.unmount();

    useAuth.setState({ busy: false, session: null });
    view = await renderSettings(repositoryWith());

    expect(view.getByText('Signed out')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(view.queryByTestId('settings-sign-out-confirm')).toBeNull();
  });
});

describe('the M3 rows', () => {
  it('keeps Stats inert when /server/info does not advertise stats.detail', async () => {
    const view = await renderSettings(repositoryWith());

    // The row exists in the list; it has no action, which is the gate (`API.md` §9).
    expect(view.getByTestId('settings-stats')).toBeTruthy();
    await fireEvent.press(view.getByTestId('settings-stats'));
    expect(mockPush).not.toHaveBeenCalledWith('/stats');
  });

  it('gates organise apply behind typing ORGANISE (DESIGN.md §6)', async () => {
    const apply = jest.fn(async () => undefined);
    const view = await renderSettings(
      repositoryWith({
        read: async () => ({
          name: 'Pi Disco',
          version: '0.4.2',
          apiVersion: 'v1',
          capabilities: ['library.organise'],
        }),
      }),
      {
        plan: async () => ({
          moves: 3,
          unchanged: 1,
          collisions: 0,
          entries: [
            {
              trackId: 't1',
              from: 'old/song.mp3',
              to: 'Artist/Album/01 - Song.mp3',
              collision: null,
            },
          ],
        }),
        apply,
      },
    );

    await fireEvent.press(view.getByTestId('settings-organise'));
    const confirm = await view.findByTestId('settings-organise-confirm');
    // The planned move is visible before the confirm can enable: the diff is read first.
    expect(view.getByText('old/song.mp3')).toBeTruthy();
    expect(view.getByText('Artist/Album/01 - Song.mp3')).toBeTruthy();
    // One tap moves nothing: the confirm stays disabled until the word is typed.
    await fireEvent.press(confirm);
    expect(apply).not.toHaveBeenCalled();

    await fireEvent.changeText(view.getByTestId('settings-organise-input'), 'ORGANISE');
    await fireEvent.press(confirm);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('shows a banner with Retry when the plan fails, and Library organised on a zero-move retry', async () => {
    const failure = { kind: 'server', status: 503, code: 'service_unavailable', details: {} };
    const plan = jest
      .fn()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce({ moves: 0, unchanged: 4, collisions: 0, entries: [] });
    const view = await renderSettings(
      repositoryWith({
        read: async () => ({
          name: 'Pi Disco',
          version: '0.4.2',
          apiVersion: 'v1',
          capabilities: ['library.organise'],
        }),
      }),
      { plan, apply: async () => undefined },
    );

    await fireEvent.press(view.getByTestId('settings-organise'));
    expect(await view.findByText('Server unavailable. Retry.')).toBeTruthy();
    expect(view.queryByTestId('settings-organise-confirm')).toBeNull();

    await fireEvent.press(view.getByRole('button', { name: 'Retry' }));
    expect(await view.findByText('Library organised')).toBeTruthy();
    expect(view.queryByTestId('settings-organise-confirm')).toBeNull();
  });

  it('keeps the organise dialog open with a banner and Retry when apply fails', async () => {
    const failure = { kind: 'server', status: 503, code: 'service_unavailable', details: {} };
    const apply = jest.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
    const view = await renderSettings(
      repositoryWith({
        read: async () => ({
          name: 'Pi Disco',
          version: '0.4.2',
          apiVersion: 'v1',
          capabilities: ['library.organise'],
        }),
      }),
      {
        plan: async () => ({
          moves: 1,
          unchanged: 0,
          collisions: 0,
          entries: [
            {
              trackId: 't1',
              from: 'old/song.mp3',
              to: 'Artist/Album/01 - Song.mp3',
              collision: null,
            },
          ],
        }),
        apply,
      },
    );

    await fireEvent.press(view.getByTestId('settings-organise'));
    await view.findByTestId('settings-organise-confirm');
    await fireEvent.changeText(view.getByTestId('settings-organise-input'), 'ORGANISE');
    await fireEvent.press(view.getByTestId('settings-organise-confirm'));

    expect(await view.findByText('Server unavailable. Retry.')).toBeTruthy();
    // Nothing was applied and the dialog did not close on a swallowed rejection.
    expect(view.getByTestId('settings-organise-confirm')).toBeTruthy();
    expect(view.getByText('old/song.mp3')).toBeTruthy();

    await fireEvent.press(view.getByRole('button', { name: 'Retry' }));
    expect(apply).toHaveBeenCalledTimes(2);
    expect(view.queryByTestId('settings-organise-confirm')).toBeNull();
  });

  it('opens Stats and Downloads when the capability is advertised', async () => {
    const view = await renderSettings(
      repositoryWith({
        read: async () => ({
          name: 'Pi Disco',
          version: '0.4.2',
          apiVersion: 'v1',
          capabilities: ['stats.detail', 'search'],
        }),
      }),
    );

    await fireEvent.press(view.getByTestId('settings-stats'));
    expect(mockPush).toHaveBeenCalledWith('/stats');
    await fireEvent.press(view.getByTestId('settings-downloads'));
    expect(mockPush).toHaveBeenCalledWith('/offline');
  });
});

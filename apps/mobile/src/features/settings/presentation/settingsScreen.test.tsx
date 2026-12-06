/**
 * The Settings tab renders the store and the server description, and nothing else.
 *
 * Three states the brief names — `Not connected` with no server, the account name and email when
 * signed in, `Sign out all devices` present — plus the two rules ported from the Flutter screen:
 * a failed `/server/info` read is an absent line (no banner, no retry), and the session rows are
 * inert while the store is busy or there is no account.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render } from '@testing-library/react-native';

import { useAuth } from '@/core/services';

import type { ServerInfoRepository } from '../data/serverInfoRepository';
import { SearchPlaceholderScreen } from './SearchPlaceholderScreen';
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

const ACCOUNT = { id: 'u1', email: 'owner@example.com', displayName: 'Owner' };

/** The store's own `signOut`, restored before every test that replaces it. */
const realSignOut = useAuth.getState().signOut;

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

async function renderSettings(repository: ServerInfoRepository) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <SettingsScreen repository={repository} />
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

  it('offers both sign-out rows, and Sign out all devices signs out every device', async () => {
    const signOut = jest.fn(async () => undefined);
    useAuth.setState({ signOut });

    const view = await renderSettings(repositoryWith());
    expect(view.getByText('Sign out all devices')).toBeTruthy();

    await fireEvent.press(view.getByRole('button', { name: 'Sign out all devices' }));

    expect(signOut).toHaveBeenCalledWith(true);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('leaves both session rows inert while busy or signed out', async () => {
    useAuth.setState({ busy: true });
    let view = await renderSettings(repositoryWith());

    expect(view.getByText('Sign out all devices')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Sign out all devices' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Sign out' })).toBeNull();
    await view.unmount();

    useAuth.setState({ busy: false, session: null });
    view = await renderSettings(repositoryWith());

    expect(view.getByText('Signed out')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });
});

describe('SearchPlaceholderScreen', () => {
  it('is the whole tab: a title and one centred milestone word', async () => {
    const view = await render(<SearchPlaceholderScreen />);

    expect(view.getByText('Search')).toBeTruthy();
    expect(view.getByText('Arrives in M3')).toBeTruthy();
    // No field, no action: a placeholder, not a search that cannot answer.
    expect(view.queryByLabelText('Search')).toBeNull();
    expect(view.queryByRole('button')).toBeNull();
  });
});

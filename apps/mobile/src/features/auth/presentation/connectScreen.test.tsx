/**
 * The address screen: a word, one field, one action, and exactly one line when something fails.
 * Flutter parity: `connect_screen.dart` and `DESIGN.md` §4 screen 1.
 */

import { fireEvent, render } from '@testing-library/react-native';

import { useAuth } from '@/core/services';
import { ConnectScreen } from './ConnectScreen';

const mockRedirect = jest.fn();

jest.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => {
    mockRedirect(href);
    return null;
  },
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

beforeEach(() => {
  mockRedirect.mockClear();
  useAuth.setState({
    phase: 'signedOut',
    session: null,
    server: null,
    failure: null,
    busy: false,
  });
});

describe('ConnectScreen', () => {
  it('renders the word, the Server field and nothing else', async () => {
    const view = await render(<ConnectScreen />);

    expect(view.getByText('BerryDisco')).toBeTruthy();
    expect(view.getByLabelText('Server')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Connect' })).toBeTruthy();
    // No app bar on the first-run screen: there is nothing to go back to and no server to swap.
    expect(view.queryByRole('button', { name: 'Change server' })).toBeNull();
  });

  it('rejects an empty address with one line and no redirect', async () => {
    const view = await render(<ConnectScreen />);

    await fireEvent.press(view.getByRole('button', { name: 'Connect' }));

    expect(await view.findByText('That address is not a server URL.')).toBeTruthy();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('locks the field and the button while connecting, keeping the label', async () => {
    useAuth.setState({ busy: true });
    const view = await render(<ConnectScreen />);

    expect(view.getByLabelText('Server').props.accessibilityState).toMatchObject({ disabled: true });
    expect(view.getByRole('button', { name: 'Connect' }).props.accessibilityState).toMatchObject({
      disabled: true,
      busy: true,
    });
    expect(view.getByText('Connect')).toBeTruthy();
  });

  it('leaves for the login screen once a server is remembered', async () => {
    useAuth.setState({ server: 'https://pi5.lan' });

    await render(<ConnectScreen />);

    expect(mockRedirect).toHaveBeenCalledWith('/login');
  });

  it('sends a signed-in user to the library', async () => {
    useAuth.setState({
      phase: 'signedIn',
      session: { account: { id: 'u1', email: 'owner@example.com', displayName: 'Owner' }, accessExpiresAt: 0 },
    });

    await render(<ConnectScreen />);

    expect(mockRedirect).toHaveBeenCalledWith('/library');
  });
});

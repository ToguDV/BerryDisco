/**
 * The credentials screen renders the store, not its own state: two labelled fields, one line for
 * whatever the store says failed, an in-button spinner that keeps its label, and redirects driven
 * by the auth phase. Flutter parity: `login_screen.dart` and `DESIGN.md` §4 screen 2.
 */

import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { useAuth } from '@/core/services';
import { LoginScreen } from './LoginScreen';

const mockRedirect = jest.fn();

jest.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => {
    mockRedirect(href);
    return null;
  },
}));

/** See `libraryScreen.test.tsx`: the glyphs are not what these tests assert. */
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
    server: 'https://pi5.lan',
    failure: null,
    busy: false,
  });
});

describe('LoginScreen', () => {
  it('renders the two labelled fields, the origin and the primary action', async () => {
    const view = await render(<LoginScreen />);

    expect(view.getByLabelText('Email')).toBeTruthy();
    expect(view.getByLabelText('Password')).toBeTruthy();
    expect(view.getByText('https://pi5.lan')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Change server' })).toBeTruthy();
    // The app bar title and the primary button carry the same word; both are rendered.
    expect(view.getAllByText('Sign in')).toHaveLength(2);
  });

  it('shows the one-line error for an empty submit and sends no request', async () => {
    const view = await render(<LoginScreen />);

    await fireEvent.press(view.getByRole('button', { name: 'Sign in' }));

    expect(await view.findByText('Email and password are required.')).toBeTruthy();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('disables both fields and the button while busy, keeping the label', async () => {
    useAuth.setState({ busy: true });
    const view = await render(<LoginScreen />);

    const button = view.getByRole('button', { name: 'Sign in' });
    expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    expect(view.getByLabelText('Email').props.accessibilityState).toMatchObject({ disabled: true });
    expect(view.getByLabelText('Password').props.accessibilityState).toMatchObject({ disabled: true });
    // The label is unchanged: the spinner is added, the word never collapses (DESIGN.md §7).
    expect(view.getAllByText('Sign in')).toHaveLength(2);
  });

  it('forgets the server and leaves for the connect screen', async () => {
    const view = await render(<LoginScreen />);

    await fireEvent.press(view.getByRole('button', { name: 'Change server' }));

    await waitFor(() => expect(mockRedirect).toHaveBeenCalledWith('/connect'));
  });

  it('sends a signed-in user to the library', async () => {
    useAuth.setState({
      phase: 'signedIn',
      session: { account: { id: 'u1', email: 'owner@example.com', displayName: 'Owner' }, accessExpiresAt: 0 },
    });

    await render(<LoginScreen />);

    expect(mockRedirect).toHaveBeenCalledWith('/library');
  });

  it('sends a server-less client back to connect', async () => {
    useAuth.setState({ server: null });

    await render(<LoginScreen />);

    expect(mockRedirect).toHaveBeenCalledWith('/connect');
  });
});

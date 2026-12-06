/**
 * The rules form: the name gate, the inline rule error, one request when it is valid, and the
 * server's last evaluation when editing.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { useFailureSurface } from '@/core/errors/failureSurface';

import { FakePlaylistsRepository, makePlaylistSummary } from '../data/testFixtures';
import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import { SmartRulesScreen } from './SmartRulesScreen';

const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: mockBack, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

jest.mock('lucide-react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const glyph = (props: Record<string, unknown>) => createElement(View, props);
  return new Proxy({}, { get: () => glyph });
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

async function renderRules(repository: PlaylistsRepository, playlistId?: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SmartRulesScreen playlistId={playlistId} repository={repository} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockBack.mockClear();
  useFailureSurface.setState({ failure: null });
});

describe('SmartRulesScreen', () => {
  it('renders the name field, both match chips and one starter rule', async () => {
    const view = await renderRules(new FakePlaylistsRepository());

    expect(view.getByText('New smart playlist')).toBeTruthy();
    expect(view.getByTestId('smart-rules-name')).toBeTruthy();
    expect(view.getByText('Match all')).toBeTruthy();
    expect(view.getByText('Match any')).toBeTruthy();
    expect(view.getByTestId('smart-rule-0')).toBeTruthy();
    // One rule: the remove control is absent rather than removing the only row.
    expect(view.queryByTestId('smart-rule-remove-0')).toBeNull();
  });

  it('refuses an empty name before any request', async () => {
    const repository = new FakePlaylistsRepository();
    const view = await renderRules(repository);

    await fireEvent.press(view.getByTestId('smart-rules-save'));

    expect(await view.findByText('Enter a name.')).toBeTruthy();
    expect(repository.createdSmart).toHaveLength(0);
  });

  it('shows the inline rule error and refuses to send an invalid operand', async () => {
    const repository = new FakePlaylistsRepository();
    const view = await renderRules(repository);

    await fireEvent.changeText(view.getByTestId('smart-rules-name'), '90s techno');
    await fireEvent.changeText(view.getByTestId('smart-rule-value-0'), 'nineteen');
    expect(await view.findByText('Enter a whole number.')).toBeTruthy();

    await fireEvent.press(view.getByTestId('smart-rules-save'));
    expect(repository.createdSmart).toHaveLength(0);
    expect(await view.findAllByText('Enter a whole number.')).toHaveLength(2);
  });

  it('sends one valid group and pops', async () => {
    const repository = new FakePlaylistsRepository();
    const view = await renderRules(repository);

    await fireEvent.changeText(view.getByTestId('smart-rules-name'), '90s techno');
    await fireEvent.press(view.getByTestId('smart-rules-save'));

    await waitFor(() => expect(repository.createdSmart).toHaveLength(1));
    expect(repository.createdSmart[0]?.match).toBe('all');
    expect(repository.createdSmart[0]?.rules).toEqual([
      { field: 'year', op: 'eq', value: 2000 },
    ]);
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
  });

  it('prefills from the saved playlist and shows its last evaluated count', async () => {
    const smart = makePlaylistSummary({
      id: 'p2',
      name: '90s techno',
      isSmart: true,
      itemCount: 7,
      rules: { match: 'any', rules: [{ field: 'year', op: 'gte', value: 1990 }] },
    });
    const view = await renderRules(new FakePlaylistsRepository([smart]), 'p2');

    expect(await view.findByTestId('smart-rules-form')).toBeTruthy();
    expect(view.getByText('Rules')).toBeTruthy();
    expect(view.getByDisplayValue('1990')).toBeTruthy();
    expect(view.getByText('Matches')).toBeTruthy();
    expect(view.getByText('7 tracks')).toBeTruthy();
    // Editing does not ask for the name again.
    expect(view.queryByTestId('smart-rules-name')).toBeNull();
  });
});

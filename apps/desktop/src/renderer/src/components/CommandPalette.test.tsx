// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from './CommandPalette';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';

vi.mock('../lib/session', () => ({
  useSessionState: () => ({
    signedIn: true,
    serverUrl: 'http://localhost:8080',
    mediaBaseUrl: null,
    user: { id: 'u', email: 'owner@example.com', displayName: 'Owner', createdAt: '', lastLoginAt: '' },
    serverInfo: {
      name: 'BerryDisco',
      version: '1.0.0',
      apiVersion: 'v1',
      capabilities: ['search'],
      features: { search: true, recommendations: false },
    },
  }),
  useMediaBaseUrl: () => null,
}));

function LocationProbe(): React.ReactNode {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

function renderPalette(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/']}>
        <button type="button" className="tb-search">
          Search library
        </button>
        <CommandPalette />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  usePlayer.getState().clearQueue();
  useUi.setState({ paletteOpen: false, panel: null, detailTrackId: null });
  Object.defineProperty(window, 'berry', {
    configurable: true,
    value: {
      api: {
        request: vi.fn(async () => ({
          ok: true,
          data: {
            query: 'zzzz',
            tracks: [],
            albums: [],
            artists: [],
            nextCursors: { tracks: null, albums: null, artists: null },
          },
        })),
      },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CommandPalette', () => {
  it('opens with navigation/actions, filters, and runs the selected command', () => {
    useUi.setState({ paletteOpen: true });
    renderPalette();

    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeTruthy();
    const input = screen.getByRole('combobox', { name: 'Command palette' });
    fireEvent.change(input, { target: { value: 'Albums' } });
    expect(screen.getByText('Browse albums')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Enter' });
    expect(screen.getByTestId('location').textContent).toBe('/albums');
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('closes on Escape and runs the upload action without leaving the palette open', () => {
    useUi.setState({ paletteOpen: true });
    renderPalette();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useUi.getState().paletteOpen).toBe(false);

    act(() => useUi.setState({ paletteOpen: true }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Command palette' }), {
      target: { value: 'Upload files' },
    });
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(useUi.getState().panel).toBe('upload');
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('wires combobox/listbox selection state and a live result count', () => {
    useUi.setState({ paletteOpen: true });
    renderPalette();

    const input = screen.getByRole('combobox', { name: 'Command palette' });
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe('palette-listbox');
    expect(input.getAttribute('aria-activedescendant')).toBe('palette-option-0');
    const listbox = screen.getByRole('listbox', { name: 'Commands and results' });
    expect(listbox.id).toBe('palette-listbox');
    const options = within(listbox).getAllByRole('option');
    expect(options[0]?.id).toBe('palette-option-0');
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options[1]?.getAttribute('aria-selected')).toBe('false');
    expect(screen.getByRole('status').textContent).toMatch(/\d+ results/);

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe('palette-option-1');
    expect(options[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('echoes an unmatched query in the empty state', async () => {
    useUi.setState({ paletteOpen: true });
    renderPalette();
    fireEvent.change(screen.getByRole('combobox', { name: 'Command palette' }), {
      target: { value: 'zzzz' },
    });

    expect(await screen.findByText('No commands or results for "zzzz"')).toBeTruthy();
  });

  it('moves focus into the palette, traps Tab and restores focus to the trigger on Escape', () => {
    renderPalette();
    const trigger = screen.getByRole('button', { name: 'Search library' });
    trigger.focus();
    act(() => useUi.setState({ paletteOpen: true }));

    const input = screen.getByRole('combobox', { name: 'Command palette' });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useUi.getState().paletteOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
});

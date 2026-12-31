// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricsLine, TrackLyrics } from '@berrydisco/contracts';
import { NowPlayingLyrics, LyricsSubtitle } from './NowPlayingLyrics';
import { usePlayer } from '../store/player';

const LINES: LyricsLine[] = [
  { timeMs: 50, text: 'Is this the real life?' },
  { timeMs: 6_510, text: 'Is this just fantasy?' },
  { timeMs: 13_750, text: 'Caught in a landslide' },
  { timeMs: 20_000, text: 'No escape from reality' },
  { timeMs: 27_000, text: 'Open your eyes' },
];

const SYNCED: TrackLyrics = {
  trackId: 'track-1',
  source: 'lrclib',
  instrumental: false,
  synced: true,
  plain: 'Is this the real life?\nIs this just fantasy?',
  lines: LINES,
  fetchedAt: '2026-12-31T10:00:00.000Z',
};

const PLAIN: TrackLyrics = {
  trackId: 'track-1',
  source: 'lyricsovh',
  instrumental: false,
  synced: false,
  plain: 'Plain line one\nPlain line two',
  lines: [],
  fetchedAt: '2026-12-31T10:00:00.000Z',
};

const INSTRUMENTAL: TrackLyrics = {
  trackId: 'track-1',
  source: 'lrclib',
  instrumental: true,
  synced: false,
  plain: null,
  lines: [],
  fetchedAt: '2026-12-31T10:00:00.000Z',
};

let frames: FrameRequestCallback[];
let activeFrames: Set<number>;
let scrollTo: ReturnType<typeof vi.fn>;

function stubMatchMedia(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

function setPosition(ms: number): void {
  act(() => {
    usePlayer.getState().setProgress(ms, 180_000);
  });
}

beforeEach(() => {
  usePlayer.getState().clearQueue();
  usePlayer.getState().setProgress(0, 0);
  usePlayer.getState().setPlaying(false);
  frames = [];
  activeFrames = new Set();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    const id = frames.length;
    activeFrames.add(id);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    activeFrames.delete(id);
  });
  stubMatchMedia(false);
  scrollTo = vi.fn();
  Element.prototype.scrollTo = scrollTo as never;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderLyrics(
  props: Partial<ComponentProps<typeof NowPlayingLyrics>> = {},
): ReturnType<typeof render> {
  return render(
    <NowPlayingLyrics lyrics={SYNCED} status="ready" onRefresh={() => undefined} {...props} />,
  );
}

function lyricLines(): HTMLElement[] {
  const region = screen.getByRole('region', { name: 'Lyrics' });
  return Array.from(region.querySelectorAll<HTMLElement>('.np-lyric-line'));
}

describe('NowPlayingLyrics', () => {
  it('highlights the active synced line, grades its neighbours and marks it aria-current', () => {
    renderLyrics();
    const lines = lyricLines();
    expect(lines).toHaveLength(5);
    expect(lines.every((line) => !line.classList.contains('is-active'))).toBe(true);

    setPosition(100);
    expect(lines[0]!.classList.contains('is-active')).toBe(true);
    expect(lines[0]!.getAttribute('aria-current')).toBe('true');
    expect(lines[1]!.classList.contains('is-near')).toBe(true);
    expect(lines[2]!.classList.contains('is-mid')).toBe(true);
    expect(lines[3]!.classList.contains('is-far')).toBe(true);
    expect(lines[4]!.classList.contains('is-far')).toBe(true);

    setPosition(7_000);
    expect(lines[0]!.classList.contains('is-active')).toBe(false);
    expect(lines[1]!.classList.contains('is-active')).toBe(true);
    expect(lines[1]!.getAttribute('aria-current')).toBe('true');
    expect(lines[0]!.classList.contains('is-near')).toBe(true);
    expect(lines[2]!.classList.contains('is-near')).toBe(true);
    expect(lines[3]!.classList.contains('is-mid')).toBe(true);
    expect(lines[4]!.classList.contains('is-far')).toBe(true);

    setPosition(60_000);
    expect(lines[4]!.classList.contains('is-active')).toBe(true);
  });

  it('centres the active line in the scroll area, with smooth scrolling unless motion is reduced', () => {
    renderLyrics();
    setPosition(7_000);
    expect(scrollTo).toHaveBeenCalled();
    expect(scrollTo.mock.calls.at(-1)![0]).toMatchObject({ behavior: 'smooth' });

    cleanup();
    stubMatchMedia(true);
    scrollTo.mockClear();
    renderLyrics();
    setPosition(7_000);
    expect(scrollTo.mock.calls.at(-1)![0]).toMatchObject({ behavior: 'auto' });
  });

  it('follows the audio element on animation frames and fills the active line progressively', () => {
    const audio = document.createElement('audio');
    document.body.appendChild(audio);
    Object.defineProperty(audio, 'currentTime', {
      value: 10.13,
      writable: true,
      configurable: true,
    });
    act(() => {
      usePlayer.getState().setPlaying(true);
    });
    renderLyrics();
    expect(frames.length).toBeGreaterThan(0);

    act(() => {
      frames.at(-1)!(16);
    });
    const lines = lyricLines();
    expect(lines[1]!.classList.contains('is-active')).toBe(true);
    expect(Number(lines[1]!.style.getPropertyValue('--lyric-progress'))).toBeCloseTo(0.5, 2);
    const fill = lines[1]!.querySelector('.np-lyric-fill');
    expect(fill).not.toBeNull();
    expect(fill!.getAttribute('aria-hidden')).toBe('true');
    expect(fill!.textContent).toBe('Is this just fantasy?');
    expect(lines[0]!.querySelector('.np-lyric-fill')).toBeNull();
    audio.remove();
  });

  it('tracks the store position while paused without scheduling animation frames', () => {
    renderLyrics();
    expect(frames).toHaveLength(0);
    setPosition(10_130);
    const lines = lyricLines();
    expect(lines[1]!.classList.contains('is-active')).toBe(true);
    expect(Number(lines[1]!.style.getPropertyValue('--lyric-progress'))).toBeCloseTo(0.5, 2);
    expect(lines[1]!.querySelector('.np-lyric-fill')).not.toBeNull();
    expect(frames).toHaveLength(0);
  });

  it('does not schedule animation frames or render a fill layer under reduced motion', () => {
    renderLyrics();
    expect(frames).toHaveLength(0);
    expect(activeFrames.size).toBe(0);

    cleanup();
    stubMatchMedia(true);
    act(() => {
      usePlayer.getState().setPlaying(true);
    });
    renderLyrics();
    // `useReducedMotion` resolves on mount and the effect cleans up the first frame.
    expect(activeFrames.size).toBe(0);
    act(() => {
      usePlayer.getState().setProgress(10_130, 180_000);
    });
    const lines = lyricLines();
    expect(lines[1]!.classList.contains('is-active')).toBe(true);
    expect(lines[1]!.style.getPropertyValue('--lyric-progress')).toBe('');
    expect(screen.queryByText('Is this just fantasy?', { selector: '.np-lyric-fill' })).toBeNull();
  });

  it('renders plain-only lyrics as static lines without highlighting', () => {
    renderLyrics({ lyrics: PLAIN });
    const region = screen.getByRole('region', { name: 'Lyrics' });
    expect(region.textContent).toContain('Plain line one');
    expect(region.textContent).toContain('Plain line two');
    expect(region.querySelector('.is-active')).toBeNull();
    expect(frames).toHaveLength(0);
  });

  it('shows Instrumental for an instrumental answer with no text', () => {
    renderLyrics({ lyrics: INSTRUMENTAL });
    expect(screen.getByText('Instrumental')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Lyrics' })).toBeNull();
  });

  it('shows a loading status while the worker is fetching', () => {
    renderLyrics({ lyrics: null, status: 'pending' });
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Loading lyrics');
  });

  it('shows the no-lyrics empty state', () => {
    renderLyrics({ lyrics: null, status: 'none' });
    expect(screen.getByText('No lyrics')).toBeTruthy();
  });

  it('reports a provider failure with a retry action and a disabled server with nothing', () => {
    const onRefresh = vi.fn();
    renderLyrics({ lyrics: null, status: 'unavailable', onRefresh });
    expect(screen.getByRole('alert').textContent).toContain('Could not load lyrics');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    cleanup();
    renderLyrics({ lyrics: null, status: 'disabled' });
    expect(screen.queryByRole('region', { name: 'Lyrics' })).toBeNull();
    expect(screen.queryByText('No lyrics')).toBeNull();
  });

  it('renders no lyrics region before the row exists', () => {
    renderLyrics({ lyrics: null, status: 'ready' });
    expect(screen.queryByRole('region', { name: 'Lyrics' })).toBeNull();
  });
});

describe('LyricsSubtitle', () => {
  it('shows the current synced line and opens the full view on click', () => {
    const onOpen = vi.fn();
    render(<LyricsSubtitle lines={LINES} onOpen={onOpen} />);
    expect(screen.queryByRole('button')).toBeNull();
    setPosition(100);
    const button = screen.getByRole('button', { name: 'Lyrics: Is this the real life?' });
    expect(button.textContent).toBe('Is this the real life?');
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
    setPosition(14_000);
    expect(screen.getByRole('button', { name: 'Lyrics: Caught in a landslide' })).toBeTruthy();
  });

  it('renders nothing without synced lines', () => {
    const { container } = render(<LyricsSubtitle lines={null} onOpen={() => undefined} />);
    setPosition(10_000);
    expect(container.textContent).toBe('');
  });
});

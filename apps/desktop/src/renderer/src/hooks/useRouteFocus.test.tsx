// @vitest-environment jsdom
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useRouteFocus } from './useRouteFocus';

function Harness({
  initialPath = '/tracks',
  onAnnouncement,
}: {
  initialPath?: string;
  onAnnouncement?: (announcement: string) => void;
} = {}): ReactNode {
  const [path, setPath] = useState(initialPath);
  const [ready, setReady] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const announcement = useRouteFocus({ pathname: path, scrollRef, contentRef });
  const onAnnouncementRef = useRef(onAnnouncement);
  onAnnouncementRef.current = onAnnouncement;

  useEffect(() => {
    if (announcement) onAnnouncementRef.current?.(announcement);
  }, [announcement]);

  useEffect(() => {
    if (!path.startsWith('/albums/')) return;
    setReady(false);
    const timer = setTimeout(() => setReady(true), 0);
    return () => clearTimeout(timer);
  }, [path]);

  return (
    <div>
      <button type="button" onClick={() => setPath('/albums')}>
        Go albums
      </button>
      <button type="button" onClick={() => setPath('/albums/album-1')}>
        Go detail
      </button>
      <div ref={scrollRef} data-testid="scroll">
        <main ref={contentRef} tabIndex={-1}>
          {path === '/tracks' ? <h1 tabIndex={-1}>All tracks</h1> : null}
          {path === '/albums' ? <h1 tabIndex={-1}>Albums</h1> : null}
          {path === '/albums/album-1' ? (
            ready ? (
              <h1 tabIndex={-1}>Midnight Bloom</h1>
            ) : (
              <div>loading</div>
            )
          ) : null}
        </main>
      </div>
      <div role="status" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
}

afterEach(() => {
  cleanup();
  document.title = 'BerryDisco';
});

describe('useRouteFocus', () => {
  it('preserves focus on initial load while setting the document title', () => {
    render(<Harness />);
    const first = screen.getByRole('button', { name: 'Go albums' });
    first.focus();
    expect(document.activeElement).toBe(first);
    expect(document.title).toBe('All tracks — BerryDisco');
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('resets scroll instantly, focuses the new h1 and announces the screen on navigation', async () => {
    render(<Harness />);
    const scroll = screen.getByTestId('scroll');
    scroll.scrollTop = 480;
    const trigger = screen.getByRole('button', { name: 'Go albums' });
    trigger.focus();
    fireEvent.click(trigger);

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Albums' })),
    );
    expect(scroll.scrollTop).toBe(0);
    expect(document.title).toBe('Albums — BerryDisco');
    expect(screen.getByRole('status').textContent).toBe('Albums');
  });

  it('focuses the main region while a detail heading loads, then moves focus to the h1 once', async () => {
    const announcements: string[] = [];
    render(<Harness onAnnouncement={(value) => announcements.push(value)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Go detail' }));
    const main = screen.getByRole('main');
    await waitFor(() => expect(document.activeElement).toBe(main));
    expect(announcements).toEqual([]);

    const heading = await screen.findByRole('heading', { name: 'Midnight Bloom' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(document.title).toBe('Midnight Bloom — BerryDisco');
    expect(screen.getByRole('status').textContent).toBe('Midnight Bloom');
    expect(announcements).toEqual(['Midnight Bloom']);
  });

  it('updates the title when an async deep-link heading arrives without stealing focus or announcing', async () => {
    const announcements: string[] = [];
    render(
      <Harness
        initialPath="/albums/album-1"
        onAnnouncement={(value) => announcements.push(value)}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Go albums' });
    trigger.focus();
    expect(document.title).toBe('Albums — BerryDisco');
    expect(document.activeElement).toBe(trigger);

    await screen.findByRole('heading', { name: 'Midnight Bloom' });
    await waitFor(() => expect(document.title).toBe('Midnight Bloom — BerryDisco'));
    expect(document.activeElement).toBe(trigger);
    expect(screen.getByRole('status').textContent).toBe('');
    expect(announcements).toEqual([]);
  });
});

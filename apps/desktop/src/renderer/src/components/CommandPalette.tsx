import {
  Fragment,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  ChartNoAxesColumn,
  CloudUpload,
  Disc2,
  Disc3,
  FolderOpen,
  House,
  ListChecks,
  ListMusic,
  ListVideo,
  MicVocal,
  Music2,
  Pause,
  Play,
  Search,
  Settings,
  Shapes,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
} from 'lucide-react';
import type { SearchResults } from '@berrydisco/contracts';
import { get, queryString } from '../lib/api';
import { useOverlayFocus } from '../lib/overlay-focus';
import { canOrganiseLibrary, canSearch, canViewStats } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { hasRecommendations } from '../lib/recommendations';
import { useSessionState } from '../lib/session';
import { currentTrack, usePlayer } from '../store/player';
import { useUi } from '../store/ui';

interface PaletteItem {
  group: string;
  title: string;
  sub: string;
  icon: ReactNode;
  run: () => void;
}

export function CommandPalette(): ReactNode {
  const open = useUi((state) => state.paletteOpen);
  const closePalette = useUi((state) => state.closePalette);
  const toggleUpload = useUi((state) => state.toggleUpload);
  const openQueue = useUi((state) => state.openQueue);
  const showToast = useUi((state) => state.showToast);
  const navigate = useNavigate();
  const session = useSessionState();
  const track = usePlayer(currentTrack);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const shuffle = usePlayer((state) => state.shuffle);
  const toggle = usePlayer((state) => state.toggle);
  const next = usePlayer((state) => state.next);
  const previous = usePlayer((state) => state.previous);
  const setShuffle = usePlayer((state) => state.setShuffle);
  const playQueue = usePlayer((state) => state.playQueue);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const deferred = useDeferredValue(query.trim());

  useOverlayFocus({
    active: open,
    containerRef: paletteRef,
    onEscape: closePalette,
    initialFocus: () => inputRef.current,
    restoreFocus: () => document.querySelector<HTMLElement>('.tb-search'),
  });

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelected(0);
  }, [open]);

  const search = useQuery({
    queryKey: ['search', deferred],
    queryFn: () => get<SearchResults>(`/search${queryString({ q: deferred, limit: 10 })}`),
    enabled: open && canSearch(session?.serverInfo) && deferred.length > 0,
    staleTime: 30_000,
  });

  const info = session?.serverInfo ?? undefined;

  const go = (path: string): void => {
    closePalette();
    navigate(path);
  };

  const baseItems = useMemo<PaletteItem[]>(() => {
    const nav: PaletteItem[] = [
      { group: 'Jump to', title: 'Home', sub: 'Continue listening & made for you', icon: <House className="ic" />, run: () => go('/') },
      { group: 'Jump to', title: 'All tracks', sub: 'The full library table', icon: <ListVideo className="ic" />, run: () => go('/tracks') },
      { group: 'Jump to', title: 'Albums', sub: 'Browse albums', icon: <Disc2 className="ic" />, run: () => go('/albums') },
      { group: 'Jump to', title: 'Artists', sub: 'Browse artists', icon: <MicVocal className="ic" />, run: () => go('/artists') },
      { group: 'Jump to', title: 'Genres', sub: 'Browse genres', icon: <Shapes className="ic" />, run: () => go('/genres') },
      { group: 'Jump to', title: 'Playlists', sub: 'Manual and smart playlists', icon: <ListMusic className="ic" />, run: () => go('/playlists') },
      { group: 'Jump to', title: 'Needs review', sub: 'Low-confidence metadata', icon: <ListChecks className="ic" />, run: () => go('/needs-review') },
      { group: 'Jump to', title: 'Settings', sub: 'Server, session, appearance', icon: <Settings className="ic" />, run: () => go('/settings') },
    ];
    if (canSearch(info)) {
      nav.push({ group: 'Jump to', title: 'Search', sub: 'Full-text library search', icon: <Search className="ic" />, run: () => go('/search') });
    }
    if (hasRecommendations(info)) {
      nav.push({ group: 'Jump to', title: 'For you', sub: 'Discovery and forgotten tracks', icon: <Sparkles className="ic" />, run: () => go('/for-you') });
    }
    if (canViewStats(info)) {
      nav.push({ group: 'Jump to', title: 'Stats', sub: 'Your listening in numbers', icon: <ChartNoAxesColumn className="ic" />, run: () => go('/stats') });
    }
    if (canOrganiseLibrary(info)) {
      nav.push({ group: 'Jump to', title: 'Organise library', sub: 'Dry-run renames', icon: <FolderOpen className="ic" />, run: () => go('/organise') });
    }

    const actions: PaletteItem[] = [
      {
        group: 'Actions',
        title: isPlaying ? 'Pause' : 'Play',
        sub: track ? track.title : 'Nothing in the queue',
        icon: isPlaying ? <Pause className="ic" /> : <Play className="ic" />,
        run: () => {
          closePalette();
          toggle();
        },
      },
      {
        group: 'Actions',
        title: 'Next track',
        sub: 'Skip forward in the queue',
        icon: <SkipForward className="ic" />,
        run: () => {
          closePalette();
          next();
        },
      },
      {
        group: 'Actions',
        title: 'Previous track',
        sub: 'Restart or step back',
        icon: <SkipBack className="ic" />,
        run: () => {
          closePalette();
          previous();
        },
      },
      {
        group: 'Actions',
        title: 'Open Now Playing',
        sub: 'Full-screen player and queue',
        icon: <Disc3 className="ic" />,
        run: () => {
          closePalette();
          openQueue();
        },
      },
      {
        group: 'Actions',
        title: shuffle ? 'Turn shuffle off' : 'Turn shuffle on',
        sub: 'Shuffle the current queue',
        icon: <Shuffle className="ic" />,
        run: () => {
          closePalette();
          setShuffle(!shuffle);
          showToast(!shuffle ? 'Shuffle on' : 'Shuffle off');
        },
      },
      {
        group: 'Actions',
        title: 'Upload files',
        sub: 'Open the Importer',
        icon: <CloudUpload className="ic" />,
        run: () => {
          closePalette();
          toggleUpload();
        },
      },
      {
        group: 'Actions',
        title: 'Open Settings',
        sub: 'Server, session and preferences',
        icon: <Settings className="ic" />,
        run: () => go('/settings'),
      },
    ];
    return [...nav, ...actions];
  }, [info, isPlaying, track, shuffle, closePalette, toggle, next, previous, openQueue, setShuffle, toggleUpload, showToast, navigate]);

  const searchItems = useMemo<PaletteItem[]>(() => {
    const data = search.data;
    if (!data) return [];
    const items: PaletteItem[] = [];
    for (const item of data.tracks.slice(0, 6)) {
      items.push({
        group: 'Tracks',
        title: item.title,
        sub: `${item.artists.map((artist) => artist.name).join(', ') || item.albumArtistName} · ${item.albumTitle}`,
        icon: <Music2 className="ic" />,
        run: () => {
          closePalette();
          playQueue([item], 0, 'Search');
        },
      });
    }
    for (const item of data.albums.slice(0, 4)) {
      items.push({
        group: 'Albums',
        title: item.title,
        sub: `${item.albumArtistName}${item.year ? ` · ${item.year}` : ''}`,
        icon: <Disc2 className="ic" />,
        run: () => go(`/albums/${item.id}`),
      });
    }
    for (const item of data.artists.slice(0, 4)) {
      items.push({
        group: 'Artists',
        title: item.name,
        sub: `${item.albumCount} albums · ${item.trackCount} tracks`,
        icon: <MicVocal className="ic" />,
        run: () => go(`/artists/${item.id}`),
      });
    }
    return items;
  }, [search.data, closePalette, playQueue, navigate]);

  const needle = query.trim().toLowerCase();
  const localItems = needle
    ? baseItems.filter((item) => `${item.title} ${item.sub} ${item.group}`.toLowerCase().includes(needle))
    : baseItems;
  const items = [...localItems, ...(needle ? searchItems : [])];

  useEffect(() => {
    setSelected((current) => (current >= items.length ? 0 : current));
  }, [items.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelected((current) => (items.length === 0 ? 0 : (current + 1) % items.length));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelected((current) =>
          items.length === 0 ? 0 : (current - 1 + items.length) % items.length,
        );
      } else if (event.key === 'Enter') {
        if (event.target instanceof HTMLElement && event.target.closest('button')) return;
        const item = items[selected];
        if (!item) return;
        event.preventDefault();
        item.run();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [items, open, selected]);

  useEffect(() => {
    const host = resultsRef.current;
    const active = host?.querySelector<HTMLElement>('.pal-item.sel');
    active?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, items.length]);

  if (!open) return null;

  const listboxId = 'palette-listbox';
  const optionId = (index: number): string => `palette-option-${index}`;
  const activeItem = items[selected];
  const rawQuery = query.trim();
  const emptyMessage = rawQuery
    ? `No commands or results for "${rawQuery}"`
    : 'No commands or results';
  const liveStatus =
    search.isFetching && needle && searchItems.length === 0
      ? 'Searching…'
      : items.length === 0
        ? emptyMessage
        : `${items.length} ${items.length === 1 ? 'result' : 'results'}`;

  let lastGroup = '';
  return (
    <div
      className="overlay palette-overlay open"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePalette();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        ref={paletteRef}
        tabIndex={-1}
      >
        <div className="pal-top">
          <Search className="ic" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            placeholder="Search or jump to…"
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-label="Command palette"
            aria-expanded={true}
            aria-haspopup="listbox"
            aria-controls={listboxId}
            aria-activedescendant={activeItem ? optionId(selected) : undefined}
            aria-autocomplete="list"
          />
          <span className="kbd">Esc</span>
        </div>
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {liveStatus}
        </div>
        <div className="pal-results" ref={resultsRef}>
          {search.isFetching && needle && searchItems.length === 0 ? (
            <div className="pal-empty">Searching…</div>
          ) : null}
          {search.error ? (
            <div className="pal-empty" role="alert">
              {errorMessage(search.error instanceof Error ? search.error.message : null)}{' '}
              <button type="button" className="link-button" onClick={() => void search.refetch()}>
                Retry
              </button>
            </div>
          ) : null}
          {items.length === 0 ? <div className="pal-empty">{emptyMessage}</div> : null}
          <div
            id={listboxId}
            className="pal-listbox"
            role="listbox"
            aria-label="Commands and results"
          >
            {items.map((item, index) => {
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <Fragment key={`${item.group}-${item.title}-${index}`}>
                  {showGroup ? (
                    <div className="pal-group" aria-hidden>
                      {item.group}
                    </div>
                  ) : null}
                  <div
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === selected}
                    className={`pal-item${index === selected ? ' sel' : ''}`}
                    onMouseEnter={() => setSelected(index)}
                    onClick={() => item.run()}
                  >
                    <span className="pal-ico" aria-hidden>
                      {item.icon}
                    </span>
                    <span className="pt">
                      <b>{item.title}</b>
                      <span>{item.sub}</span>
                    </span>
                    {index === selected ? <span className="kbd">↵</span> : null}
                  </div>
                </Fragment>
              );
            })}
          </div>
        </div>
        <div className="pal-foot">
          <span>
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> navigate
          </span>
          <span>
            <span className="kbd">↵</span> open
          </span>
          <span>
            <span className="kbd">⌘</span>
            <span className="kbd">K</span> toggle
          </span>
        </div>
      </div>
    </div>
  );
}

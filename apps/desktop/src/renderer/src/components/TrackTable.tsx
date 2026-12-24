import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useNavigate } from 'react-router-dom';
import {
  Diamond,
  FolderOpen,
  ListPlus,
  MoreHorizontal,
  Pause,
  Play,
  Radio,
  Trash2,
} from 'lucide-react';
import type { RecommendationReason, Track } from '@berrydisco/contracts';
import { usePlayer, currentTrack } from '../store/player';
import { useUi } from '../store/ui';
import { formatBitrate, formatDuration, formatSampleRate, plural } from '../lib/format';
import { isFormControlTarget } from '../lib/keyboard';
import { isRowSelectionKey, nextRowIndex } from '../lib/roving';
import { pruneSelection, sameSelection, selectAll, toggleSelection } from '../lib/selection';
import { reasonLabel, hasRecommendations } from '../lib/recommendations';
import { canOrganiseLibrary } from '../lib/capabilities';
import { useSessionState } from '../lib/session';
import { useRadio } from '../hooks/useRadio';
import { Artwork } from './Artwork';
import { AddToPlaylistDialog } from './AddToPlaylistDialog';
import { DeleteTracksDialog } from './DeleteTracksDialog';
import { Button, IconButton, SkeletonRows, cx } from './ui';

/**
 * Rows rendered outside the viewport on each side. A row is 48 px, so 12 rows is most of a
 * screen: a wheel tick never exposes a gap while newly measured rows catch up.
 */
const OVERSCAN = 12;

/**
 * First-frame estimate, not the truth: every rendered row is measured, so the real height
 * stays `--layout-desktop-row-height-comfortable` without a second copy of the token here.
 * The estimate only decides what the first paint renders.
 */
const ROW_ESTIMATE_PX = 48;

/** What the virtualiser needs before `.route-scroll` resolves, i.e. for one frame. */
const INITIAL_RECT = { width: 1200, height: 800 };

interface TrackTableProps {
  tracks: Track[];
  contextLabel: string;
  label: string;
  loading?: boolean;
  showAlbum?: boolean;
  /** Why each track is listed (recommendations); absent on ordinary library lists. */
  reasons?: ReadonlyMap<string, RecommendationReason>;
  /** Override row activation when the page queues a complete server list, not loaded pages. */
  onPlayTrack?: (track: Track, index: number) => void;
}

interface TrackRowProps {
  track: Track;
  index: number;
  showAlbum: boolean;
  showRadio: boolean;
  onPlay: (index: number) => void;
  onAddToQueue: (track: Track) => void;
  onOpen: (id: string) => void;
  /** Part of the current selection, which `Ctrl/Cmd+click` and `Ctrl/Cmd+A` build. */
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onRequestDelete: (track: Track) => void;
  /** The server's reason this row is recommended; ordinary lists pass none. */
  reason?: RecommendationReason;
  /** Only the focused row is in the tab order (`aria` roving tabindex, DESIGN §6.1). */
  tabbable: boolean;
  onNavigateRow: (key: string, from: number) => void;
  /** `virtualizer.measureElement`: the real row height, so the estimate above never decides. */
  measureRef?: (node: HTMLTableRowElement | null) => void;
  /** Read by `measureElement`; without it the row is measured into the wrong slot. */
  dataIndex?: number;
}

/**
 * A row-level radio action is its own component because `useRadio` is bound to one seed;
 * mounting it only when the server advertises the capability keeps the hook out of rows
 * that cannot offer the action.
 */
function TrackRadioButton({ track, tabIndex }: { track: Track; tabIndex: number }): ReactNode {
  const showToast = useUi((state) => state.showToast);
  const radio = useRadio({ type: 'track', id: track.id }, track.title, {
    onStarted: () => showToast(`Radio started · ${track.title}`),
    onEmpty: () => showToast('No similar tracks to start radio'),
    onError: (message) => showToast(message, { persistent: true }),
  });
  return (
    <IconButton
      label="Start radio"
      size="sm"
      tabIndex={tabIndex}
      disabled={radio.isPending}
      onClick={(event) => {
        event.stopPropagation();
        radio.mutate();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Radio className="icon-sm" aria-hidden />
    </IconButton>
  );
}

function BulkRadioButton({ track }: { track: Track }): ReactNode {
  const showToast = useUi((state) => state.showToast);
  const radio = useRadio({ type: 'track', id: track.id }, track.title, {
    onStarted: () => showToast(`Radio started · ${track.title}`),
    onEmpty: () => showToast('No similar tracks to start radio'),
    onError: (message) => showToast(message, { persistent: true }),
  });
  return (
    <Button
      variant="ghost"
      size="sm"
      icon={<Radio className="icon-sm" aria-hidden />}
      loading={radio.isPending}
      onClick={() => radio.mutate()}
    >
      Start radio
    </Button>
  );
}

/** Rendered only when the server advertises `library.organise`, so the router hook stays gated. */
function OrganiseButton({ onDone }: { onDone: () => void }): ReactNode {
  const navigate = useNavigate();
  return (
    <Button
      variant="ghost"
      size="sm"
      icon={<FolderOpen className="icon-sm" aria-hidden />}
      onClick={() => {
        onDone();
        navigate('/organise');
      }}
    >
      Organise
    </Button>
  );
}

/**
 * One row, memoised on the track's identity plus its index.
 *
 * `Track` objects come from the query cache and keep their identity until their content
 * changes, and every handler below is stable, so appending a page re-renders the rows that
 * arrived and no others. The playing flag is subscribed per row rather than passed down:
 * pressing play would otherwise re-render every visible row to move one play mark.
 */
const TrackRow = memo(
  function TrackRow({
    track,
    index,
    showAlbum,
    showRadio,
    onPlay,
    onAddToQueue,
    onOpen,
    selected,
    onToggleSelect,
    onRequestDelete,
    reason,
    tabbable,
    onNavigateRow,
    measureRef,
    dataIndex,
  }: TrackRowProps): ReactNode {
    const isCurrent = usePlayer((state) => currentTrack(state)?.id === track.id);
    const playing = usePlayer((state) => currentTrack(state)?.id === track.id && state.isPlaying);
    const playNext = usePlayer((state) => state.playNext);
    const toggle = usePlayer((state) => state.toggle);
    const artists = track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName;
    const thumbnailLabel = playing ? `Pause ${track.title}` : `Play ${track.title}`;

    const onKeyDown = (event: ReactKeyboardEvent<HTMLTableRowElement>): void => {
      if (event.nativeEvent.isComposing) return;
      const navigationKeys = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
      if (navigationKeys.has(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        onNavigateRow(event.key, index);
        return;
      }
      if (isRowSelectionKey(event)) {
        event.preventDefault();
        event.stopPropagation();
        onToggleSelect(track.id);
        return;
      }
      if (event.target !== event.currentTarget) return;
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (event.shiftKey) playNext(track);
      else if (event.ctrlKey || event.metaKey) onAddToQueue(track);
      else onPlay(index);
    };

    return (
      <tr
        className={cx(playing && 'is-playing', selected && 'is-selected')}
        tabIndex={tabbable ? 0 : -1}
        ref={measureRef}
        data-index={dataIndex}
        data-row-index={index}
        data-track-id={track.id}
        aria-selected={selected}
        aria-rowindex={index + 2}
        onDoubleClick={() => onPlay(index)}
        onKeyDown={onKeyDown}
        /**
         * Capture, not bubble: `Ctrl/Cmd+click` selects without letting the title button open
         * the detail panel underneath it, which is how every file list behaves.
         */
        onClickCapture={(event) => {
          if (!event.ctrlKey && !event.metaKey) return;
          if (event.target instanceof Element && event.target.closest('.track-play')) return;
          event.preventDefault();
          event.stopPropagation();
          onToggleSelect(track.id);
        }}
      >
        <td className="col-index">
          {playing ? (
            // `role="img"` is what makes the label announceable: a bare span has the generic
            // role, and ARIA prohibits naming it (axe `aria-prohibited-attr`).
            <span className="playing-mark" role="img" aria-label="Playing">
              <span className="eq" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
            </span>
          ) : (
            <span className="t-numeric-md index-number">{index + 1}</span>
          )}
        </td>
        <td>
          <div className="track-cell">
            <div className="track-art">
              <Artwork
                title={track.title}
                seed={track.albumId}
                trackId={track.id}
                hasCover={track.hasCover}
                size="thumb"
              />
              <button
                type="button"
                className="track-play"
                aria-label={thumbnailLabel}
                tabIndex={tabbable ? 0 : -1}
                onClick={(event) => {
                  event.stopPropagation();
                  // The second click of a double-click must not undo the first one (idle row
                  // plays on click 1, then click 2 used to toggle the now-current row off).
                  if (event.detail > 1) return;
                  // The row under the playhead toggles pause/resume without restarting the
                  // queue; any other row starts its list at that row.
                  if (isCurrent) toggle();
                  else onPlay(index);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onPlay(index);
                }}
              >
                {playing ? (
                  <Pause className="icon-sm" aria-hidden />
                ) : (
                  <Play className="icon-sm" aria-hidden />
                )}
              </button>
            </div>
            <div className="track-main">
              <button
                type="button"
                className="track-title"
                title={track.title}
                tabIndex={tabbable ? 0 : -1}
                onClick={() => onOpen(track.id)}
              >
                {track.title}
              </button>
              <span className="track-artist" title={artists}>
                {artists}
                {reason ? <span className="dim"> · {reasonLabel(reason)}</span> : null}
                {track.metadataConfidence === 'low' ? (
                  <Diamond className="icon-sm confidence-icon" aria-label="Needs review" />
                ) : null}
              </span>
            </div>
          </div>
        </td>
        {showAlbum ? (
          <td className="col-album">
            <span className="cell-truncate" title={track.albumTitle}>
              {track.albumTitle}
            </span>
          </td>
        ) : null}
        <td className="col-genre">
          <span className="cell-truncate" title={track.genreName ?? undefined}>
            {track.genreName ?? '—'}
          </span>
        </td>
        <td className="col-format">
          <span className="trk-format">{track.container.toUpperCase()}</span>
          <span className="trk-format-rate t-numeric-sm dim">{formatSampleRate(track.sampleRateHz)}</span>
        </td>
        <td className="col-bitrate t-numeric-md">{formatBitrate(track.bitrateKbps)}</td>
        <td className="col-duration t-numeric-md">{formatDuration(track.durationMs)}</td>
        <td className="col-actions">
          <div className="row-actions">
            {showRadio ? <TrackRadioButton track={track} tabIndex={tabbable ? 0 : -1} /> : null}
            <IconButton
              label="Add to queue"
              size="sm"
              tabIndex={tabbable ? 0 : -1}
              onClick={() => onAddToQueue(track)}
            >
              <ListPlus className="icon-sm" aria-hidden />
            </IconButton>
            <IconButton
              label="Remove from library"
              size="sm"
              tabIndex={tabbable ? 0 : -1}
              onClick={() => onRequestDelete(track)}
            >
              <Trash2 className="icon-sm" aria-hidden />
            </IconButton>
            <IconButton
              label="Track details"
              size="sm"
              tabIndex={tabbable ? 0 : -1}
              onClick={() => onOpen(track.id)}
            >
              <MoreHorizontal className="icon-sm" aria-hidden />
            </IconButton>
          </div>
        </td>
      </tr>
    );
  },
  (previous, next) =>
    previous.track === next.track &&
    previous.index === next.index &&
    previous.showAlbum === next.showAlbum &&
    previous.showRadio === next.showRadio &&
    previous.onPlay === next.onPlay &&
    previous.onAddToQueue === next.onAddToQueue &&
    previous.onOpen === next.onOpen &&
    previous.selected === next.selected &&
    previous.onToggleSelect === next.onToggleSelect &&
    previous.onRequestDelete === next.onRequestDelete &&
    previous.reason === next.reason &&
    previous.tabbable === next.tabbable &&
    previous.onNavigateRow === next.onNavigateRow &&
    previous.measureRef === next.measureRef &&
    previous.dataIndex === next.dataIndex,
);

/**
 * The library list, virtualised (ADR-0017).
 *
 * The table keeps its real `<table>` semantics, its `<colgroup>`, `table-layout: fixed` and
 * its sticky `<thead>`: only the rows between the first and the last visible one are absent,
 * and two spacer rows carry their height. That is why the columns, the responsive rules that
 * hide `.col-genre`/`.col-format` and the sticky header keep working untouched — a grid
 * rewrite would have had to re-derive all three.
 *
 * `.route-scroll` is the scroll container, because the whole route scrolls and not the table,
 * so the virtualiser gets the element plus `scrollMargin`: how far the table starts below the
 * scrollport's origin. Without the margin the window would be computed from the top of the
 * page instead of from the top of the table, which is wrong on every page that has a header
 * above the list (all of them).
 */
export function TrackTable({
  tracks,
  contextLabel,
  label,
  loading = false,
  showAlbum = true,
  reasons,
  onPlayTrack,
}: TrackTableProps): ReactNode {
  const playQueue = usePlayer((state) => state.playQueue);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const openTrack = useUi((state) => state.openTrack);
  const density = useUi((state) => state.density);
  const session = useSessionState();
  const serverInfo = session?.serverInfo;
  const showRadio = hasRecommendations(serverInfo);
  const showOrganise = canOrganiseLibrary(serverInfo);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [activeIndex, setActiveIndex] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState<Track[] | null>(null);
  const [playlistTargets, setPlaylistTargets] = useState<string[] | null>(null);
  const pendingFocusIndex = useRef<number | null>(null);

  // The queue a double click starts is the whole list at its true index, never the window.
  // A ref keeps `onPlay` stable while pages are appended, which is what lets rows memoise.
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const contextRef = useRef(contextLabel);
  contextRef.current = contextLabel;

  const ids = useMemo(() => tracks.map((track) => track.id), [tracks]);
  const selectedTracks = useMemo(
    () => tracks.filter((track) => selection.has(track.id)),
    [tracks, selection],
  );

  // A row that left the page (delete, filter, rescan) leaves the selection: a removal must never
  // widen to rows the user cannot see.
  useEffect(() => {
    setSelection((current) => {
      const next = pruneSelection(current, ids);
      return sameSelection(current, next) ? current : next;
    });
  }, [ids]);

  useEffect(() => {
    setActiveIndex((current) => {
      if (tracks.length === 0) return 0;
      const next = Math.min(current, tracks.length - 1);
      return next === current ? current : next;
    });
  }, [tracks.length]);

  const onToggleSelect = useCallback((id: string) => {
    setSelection((current) => toggleSelection(current, id));
  }, []);

  const onRequestDelete = useCallback((track: Track) => setDeleteTarget([track]), []);

  const requestDeleteSelection = useCallback(() => {
    const chosen = tracksRef.current.filter((track) => selection.has(track.id));
    if (chosen.length > 0) setDeleteTarget(chosen);
  }, [selection]);

  const onPlay = useCallback(
    (index: number) => {
      const track = tracksRef.current[index];
      if (track && onPlayTrack) {
        onPlayTrack(track, index);
        return;
      }
      playQueue(tracksRef.current, index, contextRef.current);
    },
    [onPlayTrack, playQueue],
  );

  useLayoutEffect(() => {
    const scroller = tableRef.current?.closest('.route-scroll');
    setScrollElement(scroller instanceof HTMLElement ? scroller : null);
  }, []);

  const scrollMargin = useMemo(() => {
    const table = tableRef.current;
    if (!scrollElement || !table) return 0;
    return (
      table.getBoundingClientRect().top -
      scrollElement.getBoundingClientRect().top +
      scrollElement.scrollTop
    );
  }, [scrollElement, tracks.length, showAlbum]);

  const virtualizer = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => ROW_ESTIMATE_PX,
    overscan: OVERSCAN,
    scrollMargin,
    getItemKey: (index) => tracks[index]?.id ?? index,
    initialRect: INITIAL_RECT,
  });

  const onNavigateRow = useCallback(
    (key: string, from: number) => {
      const length = tracksRef.current.length;
      const next = nextRowIndex(key, from, length);
      if (next === null) return;
      setActiveIndex(next);
      pendingFocusIndex.current = next;
      if (scrollElement !== null) virtualizer.scrollToIndex(next, { align: 'auto' });
      const row = tableRef.current?.querySelector<HTMLElement>(
        `tr[data-row-index="${next}"]`,
      );
      if (row) {
        pendingFocusIndex.current = null;
        row.focus({ preventScroll: true });
      }
    },
    [scrollElement, virtualizer],
  );

  const items = virtualizer.getVirtualItems();
  // No scroll container means no window: render every row rather than an empty table. The
  // shell always provides `.route-scroll`, so this is the guard, not the expected path.
  const windowed = scrollElement !== null;
  const firstItem = windowed ? items[0] : undefined;
  const lastItem = windowed ? items[items.length - 1] : undefined;
  const rangeStart = windowed ? (firstItem?.index ?? 0) : 0;
  const rangeEnd = windowed ? (lastItem?.index ?? -1) : tracks.length - 1;
  const paddingTop = firstItem ? firstItem.start - scrollMargin : 0;
  const paddingBottom = lastItem ? virtualizer.getTotalSize() - (lastItem.end - scrollMargin) : 0;

  // Focus follows the keyboard, not the window: a row scrolled out of the rendered range takes
  // its focused button with it, and focus would land on <body>. It goes to the table instead.
  const focusedRow = useRef<number | null>(null);
  useLayoutEffect(() => {
    const pending = pendingFocusIndex.current;
    if (pending === null) return;
    const row = tableRef.current?.querySelector<HTMLElement>(
      `tr[data-row-index="${pending}"]`,
    );
    if (!row) return;
    pendingFocusIndex.current = null;
    row.focus({ preventScroll: true });
  }, [rangeStart, rangeEnd, activeIndex, tracks.length]);

  useLayoutEffect(() => {
    const index = focusedRow.current;
    if (index === null) return;
    if (index >= rangeStart && index <= rangeEnd) return;
    focusedRow.current = null;
    tableRef.current?.focus();
  }, [rangeStart, rangeEnd]);

  const selectedCountValue = useMemo(() => {
    let count = 0;
    for (const track of tracks) if (selection.has(track.id)) count += 1;
    return count;
  }, [selection, tracks]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (isFormControlTarget(event.target)) return;
      if (
        document.querySelector(
          '.modal-scrim, .now-playing.open, .detail-panel, .upload-drawer, .palette, .sidebar.open',
        )
      ) {
        return;
      }
      if (event.key === 'Escape' && selectedCountValue > 0) {
        event.preventDefault();
        setSelection(new Set());
        return;
      }
      if (event.key === 'Delete' && selectedCountValue > 0) {
        event.preventDefault();
        requestDeleteSelection();
        return;
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'a'
      ) {
        event.preventDefault();
        setSelection(selectAll(tracksRef.current.map((track) => track.id)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestDeleteSelection, selectedCountValue]);

  if (loading) return <SkeletonRows count={12} />;
  if (tracks.length === 0) return null;

  const columns = showAlbum ? 8 : 7;
  const selectedCount = selectedTracks.length;
  const firstSelected = selectedTracks[0];
  const activeRowIndex =
    tracks.length === 0 ? 0 : Math.max(0, Math.min(activeIndex, tracks.length - 1));

  return (
    <>
      {selectedCount > 0 ? (
        <div className="bulk-bar trk-bulk">
          <div className="bulk-inner" role="status">
            <span className="t-numeric-md">{plural(selectedCount, 'track')} selected</span>
            <span className="sep" aria-hidden="true" />
            <Button
              variant="ghost"
              size="sm"
              icon={<ListPlus className="icon-sm" aria-hidden />}
              disabled={selectedTracks.length === 0}
              onClick={() => setPlaylistTargets(selectedTracks.map((track) => track.id))}
            >
              Add to playlist
            </Button>
            {showRadio && firstSelected ? (
              <BulkRadioButton key={firstSelected.id} track={firstSelected} />
            ) : null}
            {showOrganise ? <OrganiseButton onDone={() => setSelection(new Set())} /> : null}
            <Button variant="ghost" size="sm" onClick={requestDeleteSelection}>
              Remove…
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelection(new Set())}>
              Clear selection
            </Button>
          </div>
        </div>
      ) : null}
      <div className={cx('trk-wrap', density === 'compact' && 'trk-compact')}>
        <table
          className="track-table"
          aria-label={label}
          aria-rowcount={tracks.length + 1}
          ref={tableRef}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget && !(event.target as HTMLElement).closest('tr')) {
              return;
            }
            const additive = event.ctrlKey || event.metaKey;
            if (additive && event.key.toLowerCase() === 'a') {
              event.preventDefault();
              setSelection(selectAll(tracksRef.current.map((track) => track.id)));
              return;
            }
            if (event.key === 'Delete') {
              event.preventDefault();
              requestDeleteSelection();
            }
          }}
          onFocus={(event) => {
            const row = (event.target as HTMLElement).closest('tr[data-row-index]');
            const raw = row?.getAttribute('data-row-index');
            const index = raw === null || raw === undefined ? NaN : Number(raw);
            if (Number.isInteger(index)) {
              focusedRow.current = index;
              setActiveIndex((current) => (current === index ? current : index));
            } else {
              focusedRow.current = null;
            }
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) focusedRow.current = null;
          }}
        >
          <colgroup>
            <col className="col-index" />
            <col className="col-title" />
            {showAlbum ? <col className="col-album" /> : null}
            <col className="col-genre" />
            <col className="col-format" />
            <col className="col-bitrate" />
            <col className="col-duration" />
            <col className="col-actions" />
          </colgroup>
          <thead>
            <tr>
              <th className="col-index" scope="col">
                #
              </th>
              <th className="col-title" scope="col">
                Title
              </th>
              {showAlbum ? (
                <th className="col-album" scope="col">
                  Album
                </th>
              ) : null}
              <th className="col-genre" scope="col">
                Genre
              </th>
              <th className="col-format" scope="col">
                Format
              </th>
              <th className="col-bitrate" scope="col">
                Bitrate
              </th>
              <th className="col-duration" scope="col">
                Time
              </th>
              <th className="col-actions" scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {paddingTop > 0 ? (
              <tr className="track-spacer" aria-hidden="true">
                <td colSpan={columns} style={{ height: paddingTop }} />
              </tr>
            ) : null}
            {windowed
              ? items.map((item) => {
                  const track = tracks[item.index];
                  if (!track) return null;
                  return (
                    <TrackRow
                      key={item.key}
                      track={track}
                      index={item.index}
                      showAlbum={showAlbum}
                      showRadio={showRadio}
                      onPlay={onPlay}
                      onAddToQueue={addToQueue}
                      onOpen={openTrack}
                      selected={selection.has(track.id)}
                      onToggleSelect={onToggleSelect}
                      onRequestDelete={onRequestDelete}
                      reason={reasons?.get(track.id)}
                      tabbable={item.index === activeRowIndex}
                      onNavigateRow={onNavigateRow}
                      measureRef={virtualizer.measureElement}
                      dataIndex={item.index}
                    />
                  );
                })
              : tracks.map((track, index) => (
                  <TrackRow
                    key={track.id}
                    track={track}
                    index={index}
                    showAlbum={showAlbum}
                    showRadio={showRadio}
                    onPlay={onPlay}
                    onAddToQueue={addToQueue}
                    onOpen={openTrack}
                    selected={selection.has(track.id)}
                    onToggleSelect={onToggleSelect}
                    onRequestDelete={onRequestDelete}
                    reason={reasons?.get(track.id)}
                    tabbable={index === activeRowIndex}
                    onNavigateRow={onNavigateRow}
                  />
                ))}
            {paddingBottom > 0 ? (
              <tr className="track-spacer" aria-hidden="true">
                <td colSpan={columns} style={{ height: paddingBottom }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {deleteTarget ? (
        <DeleteTracksDialog
          trackIds={deleteTarget.map((track) => track.id)}
          trackTitle={deleteTarget.length === 1 ? deleteTarget[0]?.title : undefined}
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => setSelection(new Set())}
        />
      ) : null}
      {playlistTargets ? (
        <AddToPlaylistDialog
          trackIds={playlistTargets}
          onClose={() => setPlaylistTargets(null)}
        />
      ) : null}
    </>
  );
}

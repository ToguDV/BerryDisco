import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Diamond, ListPlus, MoreHorizontal, Pause, Play, Trash2 } from 'lucide-react';
import type { RecommendationReason, Track } from '@berrydisco/contracts';
import { usePlayer, currentTrack } from '../store/player';
import { useUi } from '../store/ui';
import { formatBitrate, formatDuration, formatSampleRate, plural } from '../lib/format';
import { pruneSelection, sameSelection, selectAll, toggleSelection } from '../lib/selection';
import { reasonLabel } from '../lib/recommendations';
import { Artwork } from './Artwork';
import { DeleteTracksDialog } from './DeleteTracksDialog';
import { Button, IconButton, SkeletonRows, cx } from './ui';

/**
 * Rows rendered outside the viewport on each side. A row is 48 px, so 12 rows is most of a
 * screen: a wheel tick never exposes a gap while newly measured rows catch up.
 */
const OVERSCAN = 12;

/**
 * First-frame estimate, not the truth: every rendered row is measured, so the real height
 * stays `--component-table-row-height-comfortable` without a second copy of the token here.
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
}

interface TrackRowProps {
  track: Track;
  index: number;
  showAlbum: boolean;
  onPlay: (index: number) => void;
  onAddToQueue: (track: Track) => void;
  onOpen: (id: string) => void;
  /** Part of the current selection, which `Ctrl/Cmd+click` and `Ctrl/Cmd+A` build. */
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onRequestDelete: (track: Track) => void;
  /** The server's reason this row is recommended; ordinary lists pass none. */
  reason?: RecommendationReason;
  /** `virtualizer.measureElement`: the real row height, so the estimate above never decides. */
  measureRef?: (node: HTMLTableRowElement | null) => void;
  /** Read by `measureElement`; without it the row is measured into the wrong slot. */
  dataIndex?: number;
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
    onPlay,
    onAddToQueue,
    onOpen,
    selected,
    onToggleSelect,
    onRequestDelete,
    reason,
    measureRef,
    dataIndex,
  }: TrackRowProps): ReactNode {
    const isCurrent = usePlayer((state) => currentTrack(state)?.id === track.id);
    const playing = usePlayer((state) => currentTrack(state)?.id === track.id && state.isPlaying);
    const playNext = usePlayer((state) => state.playNext);
    const toggle = usePlayer((state) => state.toggle);
    const artists = track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName;
    const thumbnailLabel = playing ? `Pause ${track.title}` : `Play ${track.title}`;

    const onKeyDown = (event: KeyboardEvent<HTMLTableRowElement>): void => {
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
        tabIndex={0}
        ref={measureRef}
        data-index={dataIndex}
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
              <i />
              <i />
              <i />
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
              <button type="button" className="track-title" onClick={() => onOpen(track.id)}>
                {track.title}
              </button>
              <span className="track-artist">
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
            <span className="cell-truncate">{track.albumTitle}</span>
          </td>
        ) : null}
        <td className="col-genre">
          <span className="cell-truncate dim">{track.genreName ?? '—'}</span>
        </td>
        <td className="col-format t-numeric-md">
          {track.container.toUpperCase()} · {formatSampleRate(track.sampleRateHz)}
        </td>
        <td className="col-bitrate t-numeric-md">{formatBitrate(track.bitrateKbps)}</td>
        <td className="col-duration t-numeric-md">{formatDuration(track.durationMs)}</td>
        <td className="col-actions">
          <div className="row-actions">
            <IconButton label="Add to queue" size="sm" onClick={() => onAddToQueue(track)}>
              <ListPlus className="icon-sm" aria-hidden />
            </IconButton>
            <IconButton label="Remove from library" size="sm" onClick={() => onRequestDelete(track)}>
              <Trash2 className="icon-sm" aria-hidden />
            </IconButton>
            <IconButton label="Track details" size="sm" onClick={() => onOpen(track.id)}>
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
    previous.onPlay === next.onPlay &&
    previous.onAddToQueue === next.onAddToQueue &&
    previous.onOpen === next.onOpen &&
    previous.selected === next.selected &&
    previous.onToggleSelect === next.onToggleSelect &&
    previous.onRequestDelete === next.onRequestDelete &&
    previous.reason === next.reason &&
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
}: TrackTableProps): ReactNode {
  const playQueue = usePlayer((state) => state.playQueue);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const openTrack = useUi((state) => state.openTrack);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [deleteTarget, setDeleteTarget] = useState<Track[] | null>(null);

  // The queue a double click starts is the whole list at its true index, never the window.
  // A ref keeps `onPlay` stable while pages are appended, which is what lets rows memoise.
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const contextRef = useRef(contextLabel);
  contextRef.current = contextLabel;

  const ids = useMemo(() => tracks.map((track) => track.id), [tracks]);

  // A row that left the page (delete, filter, rescan) leaves the selection: a removal must never
  // widen to rows the user cannot see.
  useEffect(() => {
    setSelection((current) => {
      const next = pruneSelection(current, ids);
      return sameSelection(current, next) ? current : next;
    });
  }, [ids]);

  const onToggleSelect = useCallback((id: string) => {
    setSelection((current) => toggleSelection(current, id));
  }, []);

  const onRequestDelete = useCallback((track: Track) => setDeleteTarget([track]), []);

  const requestDeleteSelection = useCallback(() => {
    const chosen = tracksRef.current.filter((track) => selection.has(track.id));
    if (chosen.length > 0) setDeleteTarget(chosen);
  }, [selection]);

  const onPlay = useCallback(
    (index: number) => playQueue(tracksRef.current, index, contextRef.current),
    [playQueue],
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
    const index = focusedRow.current;
    if (index === null) return;
    if (index >= rangeStart && index <= rangeEnd) return;
    focusedRow.current = null;
    tableRef.current?.focus();
  }, [rangeStart, rangeEnd]);

  if (loading) return <SkeletonRows count={12} />;
  if (tracks.length === 0) return null;

  const columns = showAlbum ? 8 : 7;
  const selectedCount = selection.size;

  return (
    <>
      {selectedCount > 0 ? (
        <div className="selection-bar" role="status">
          <span className="t-numeric-md">{plural(selectedCount, 'track')} selected</span>
          <div className="selection-actions">
            <Button variant="ghost" onClick={requestDeleteSelection}>
              Remove…
            </Button>
            <Button variant="ghost" onClick={() => setSelection(new Set())}>
              Clear selection
            </Button>
          </div>
        </div>
      ) : null}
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
            return;
          }
          if (event.key === 'Escape' && selectedCount > 0) {
            event.preventDefault();
            setSelection(new Set());
          }
        }}
        onFocus={(event) => {
          const row = (event.target as HTMLElement).closest('tr[data-track-id]');
          const index = row?.getAttribute('aria-rowindex');
          focusedRow.current = index === null || index === undefined ? null : Number(index) - 2;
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
          <th scope="col">Title</th>
          {showAlbum ? <th scope="col">Album</th> : null}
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
                  onPlay={onPlay}
                  onAddToQueue={addToQueue}
                  onOpen={openTrack}
                  selected={selection.has(track.id)}
                  onToggleSelect={onToggleSelect}
                  onRequestDelete={onRequestDelete}
                  reason={reasons?.get(track.id)}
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
                onPlay={onPlay}
                onAddToQueue={addToQueue}
                onOpen={openTrack}
                selected={selection.has(track.id)}
                onToggleSelect={onToggleSelect}
                onRequestDelete={onRequestDelete}
                reason={reasons?.get(track.id)}
              />
            ))}
        {paddingBottom > 0 ? (
          <tr className="track-spacer" aria-hidden="true">
            <td colSpan={columns} style={{ height: paddingBottom }} />
          </tr>
        ) : null}
      </tbody>
    </table>
    {deleteTarget ? (
      <DeleteTracksDialog
        trackIds={deleteTarget.map((track) => track.id)}
        trackTitle={deleteTarget.length === 1 ? deleteTarget[0]?.title : undefined}
        onClose={() => {
          setDeleteTarget(null);
          setSelection(new Set());
        }}
      />
    ) : null}
    </>
  );
}

import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { FolderOpen, Trash2, Upload, X } from 'lucide-react';
import type { UploadRow } from '@berrydisco/contracts';
import { useUploads } from '../hooks/useUploads';
import { formatPercent } from '../lib/format';
import { stopLabel, stoppedLine, waitingLine } from '../lib/upload-copy';
import { useOverlayFocus } from '../lib/overlay-focus';
import { finishedCount } from '../lib/upload-expiry';
import { useUi } from '../store/ui';
import { UploadRowItem } from './UploadRowItem';
import { EmptyState, IconButton } from './ui';

/**
 * Row estimate in px for the virtualiser only: the real height comes from
 * `measureElement`, because a row grows when the error line renders. The measured
 * element is the `<li>`, which carries `padding-bottom: var(--space-2)` in
 * `importer.css`: the gap is part of every measured height.
 */
const ROW_ESTIMATE = 84;
const OVERSCAN = 8;

interface UploadListProps {
  rows: UploadRow[];
  onChooseFiles: () => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
  onOpen: (id: string) => void;
}

/**
 * The scroll container and the list, on their own so the virtualiser's hooks never sit
 * behind the drawer's `panel !== 'upload'` early return.
 *
 * Rows are absolutely positioned inside a spacer `<ul>`: the DOM holds the ~10 rows in
 * view instead of 15k-19k nodes for a 1000 file folder.
 */
function UploadList({ rows, onChooseFiles, onCancel, onRetry, onRemove, onOpen }: UploadListProps): ReactNode {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const focusedRowRef = useRef<string | null>(null);
  const anchorRef = useRef<{ key: string; start: number } | null>(null);
  const countRef = useRef(rows.length);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_ESTIMATE,
    getItemKey: (index) => rows[index]?.id ?? index,
    overscan: OVERSCAN,
  });

  // Removing rows (Remove, Clear finished) shrinks the list under the window. Native scroll
  // anchoring is off for this list (`overflow-anchor: none`), so the anchor is kept here:
  // the row the eye is on does not move, and the correction is one assignment, not a chase.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const previous = anchorRef.current;
    const items = virtualizer.getVirtualItems();
    const shrunk = rows.length < countRef.current;
    countRef.current = rows.length;
    if (shrunk && scroller !== null && previous !== null) {
      const anchor = items.find((item) => String(item.key) === previous.key);
      const delta = anchor === undefined ? 0 : anchor.start - previous.start;
      if (delta !== 0) scroller.scrollTop += delta;
    }
    const first = items[0];
    anchorRef.current = first === undefined ? null : { key: String(first.key), start: first.start };
  }, [rows, virtualizer]);

  // A focused Cancel/Retry button is unmounted when its row scrolls out of the window.
  // Focus must land somewhere predictable, and the list is that place: no second
  // tab stop, no announcement per row (the footer is the single live region).
  useEffect(() => {
    if (focusedRowRef.current === null) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && listRef.current?.contains(active) === true) return;
    focusedRowRef.current = null;
    if (active === document.body) listRef.current?.focus();
  }, [rows]);

  return (
    <div className="drawer-body upload-body" ref={scrollRef}>
      {rows.length === 0 ? (
        <EmptyState
          icon={<Upload className="icon-xl" aria-hidden />}
          title="Nothing queued"
          action={
            <button type="button" className="btn btn-secondary" onClick={onChooseFiles}>
              Choose files
            </button>
          }
        />
      ) : (
        <ul
          className="upload-list"
          ref={listRef}
          tabIndex={-1}
          style={{ height: virtualizer.getTotalSize() }}
          onFocus={(event) => {
            const item = (event.target as HTMLElement).closest('li[data-row-id]');
            focusedRowRef.current = item ? item.getAttribute('data-row-id') : null;
          }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            return (
              <li
                key={item.key}
                data-index={item.index}
                data-row-id={row.id}
                ref={virtualizer.measureElement}
                style={{ transform: `translateY(${item.start}px)` }}
              >
                <UploadRowItem row={row} onCancel={onCancel} onRetry={onRetry} onRemove={onRemove} onOpen={onOpen} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function UploadDrawer(): ReactNode {
  const panel = useUi((state) => state.panel);
  const close = useUi((state) => state.closePanel);
  const openTrack = useUi((state) => state.openTrack);
  const {
    rows,
    visibleRows,
    stoppedCount,
    summary,
    chooseFiles,
    chooseFolder,
    retry,
    retryMany,
    cancel,
    cancelAll,
    remove,
    clearSettled,
  } = useUploads();

  // Stable per action, so a row that did not change is never re-rendered by a new closure.
  const onCancel = useCallback((id: string) => void cancel(id), [cancel]);
  const onRetry = useCallback((id: string) => void retry(id), [retry]);
  const onRemove = useCallback((id: string) => void remove(id), [remove]);
  const onOpen = useCallback((id: string) => openTrack(id), [openTrack]);
  const onChooseFiles = useCallback(() => void chooseFiles(), [chooseFiles]);
  const rootRef = useRef<HTMLElement>(null);

  useOverlayFocus({
    active: panel === 'upload',
    containerRef: rootRef,
    onEscape: close,
    restoreFocus: () => document.querySelector<HTMLElement>('.tb-upload'),
  });

  if (panel !== 'upload') return null;

  const footer = {
    stopVisible: summary.stopperCount > 0,
    stopLabel: stopLabel(summary.stopperCount),
    waiting: waitingLine(rows),
    settled: stoppedLine(stoppedCount),
  };
  const importingCount = rows.filter((row) => row.status === 'importing').length;
  const movingCount = rows.filter(
    (row) => row.status === 'uploading' || row.status === 'hashing' || row.status === 'queued',
  ).length;

  // One request for the whole batch: the engine prepares every row, then writes the queue
  // once and emits one delta. A loop of `retry()` was 400 queue rewrites and 400 snapshots.
  const retryAll = (): void => {
    void retryMany(summary.retryableIds);
  };
  const finished = finishedCount(rows);

  return (
    <>
      <div className="overlay-scrim" onClick={close} />
      <section
        className="drawer upload-drawer"
        aria-label="Uploads"
        role="dialog"
        aria-modal="true"
        ref={rootRef}
        tabIndex={-1}
      >
        <header className="drawer-head">
          <div className="drawer-head-title">
            <h2 className="t-title-md">Importer</h2>
            {summary.activeCount > 0 ? (
              <span className="upload-live">
                <i aria-hidden />
                {summary.activeCount} active
              </span>
            ) : null}
          </div>
          <div className="drawer-head-actions">
            <IconButton
              label="Clear finished"
              size="sm"
              onClick={() => void clearSettled()}
              disabled={finished === 0}
            >
              <Trash2 className="icon-sm" aria-hidden />
            </IconButton>
            <IconButton label="Close" size="sm" onClick={close}>
              <X className="icon" aria-hidden />
            </IconButton>
          </div>
        </header>

        <div className="upload-dropzone">
          <span className="dropzone-orb" aria-hidden>
            <Upload className="ic" />
          </span>
          <span className="dropzone-title t-title-sm">Drop files</span>
          <div className="dropzone-actions">
            <button type="button" className="btn btn-secondary" onClick={onChooseFiles}>
              <Upload className="icon" aria-hidden />
              <span>Choose files</span>
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void chooseFolder()}>
              <FolderOpen className="icon" aria-hidden />
              <span>Choose folder</span>
            </button>
          </div>
        </div>

        <UploadList
          rows={visibleRows}
          onChooseFiles={onChooseFiles}
          onCancel={onCancel}
          onRetry={onRetry}
          onRemove={onRemove}
          onOpen={onOpen}
        />

        <footer className="drawer-foot upload-foot">
          <div className="upload-foot-summary">
            <span className="upload-foot-counts t-numeric-sm">
              {formatPercent(summary.aggregate)} · {summary.doneCount} imported · {movingCount}{' '}
              uploading · {importingCount} importing · {summary.failedCount} failed
            </span>
            {footer.waiting ? (
              <span className="upload-paused t-numeric-sm">{footer.waiting}</span>
            ) : null}
            {footer.settled ? (
              <span className="upload-settled t-numeric-sm">{footer.settled}</span>
            ) : null}
            <div className="upload-foot-bar" aria-hidden>
              <i style={{ transform: `scaleX(${summary.aggregate})` }} />
            </div>
          </div>
          <div className="upload-foot-actions">
            {summary.retryableIds.length > 0 ? (
              <button type="button" className="btn btn-secondary" onClick={retryAll}>
                Retry failed ({summary.retryableIds.length})
              </button>
            ) : null}
            {footer.stopVisible ? (
              <button type="button" className="btn btn-destructive" onClick={() => void cancelAll()}>
                {footer.stopLabel}
              </button>
            ) : null}
          </div>
        </footer>
      </section>
    </>
  );
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Context,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { UploadRow, UploadsDelta } from '@berrydisco/contracts';
import { errorMessage, failureCode } from '../lib/errors';
import { summariseUploads, type UploadSummary } from '../lib/upload-summary';
import { hideSettled, nextSettleExpiry } from '../lib/upload-expiry';
import {
  applyUploadsDelta,
  applyUploadsSnapshot,
  NO_UPLOADS_CACHE,
  type UploadsCacheState,
} from '../lib/uploads-cache';
import { useUi } from '../store/ui';

/**
 * The upload state is split into four contexts because the drawer is not the only
 * consumer and it is the only one that needs rows. The engine pushes deltas at up to
 * 10 Hz (`UploadsDelta`); while a full snapshot travelled through one context value,
 * the shell, the sidebar, its 200 playlist links, the topbar and the current route all
 * re-rendered behind the scrim for every tick (`docs/adr/0017-virtualised-upload-list.md`).
 *
 *  - actions: stable callbacks, no rows in the dependency list.
 *  - rows: rows plus the last bulk-cancel count; the drawer, and nothing else.
 *  - summary: numbers only, computed in one pass (`lib/upload-summary.ts`).
 *  - activeCount: a primitive, so the two badges only re-render when the badge changes.
 */

/**
 * How long one library refresh is held, after the last imported row.
 *
 * Every `done` row used to invalidate every query in the client through the catch-all
 * predicate: 500 rows in one folder was 500 refetches of every active query — around
 * 9 requests each time, including every loaded page of the library — which spent the
 * shared 600/min read window and came back `429`. One refresh per 1.5 s, over the keys
 * an import can actually change, is 1-2 s of lag in the library for a fraction of the
 * reads; the server stays authoritative either way (ADR-0007).
 *
 * A window rather than a pure debounce on purpose: a stream of `done` rows every 200 ms
 * would push a trailing debounce forever and the library would never refresh at all.
 */
const LIBRARY_REFRESH_MS = 1_500;

/**
 * The query keys an import can change, enumerated.
 *
 * `uploads`, `session` and `album-cover` are deliberately absent: the drawer is fed by
 * the delta stream, a session refresh is a token round trip, and cover art is
 * ETag-cached per album. Prefixes, so `['genres', 'filter']` and `['genres', 'lookup']`
 * are one entry.
 */
const LIBRARY_QUERY_KEYS: readonly unknown[][] = [
  ['tracks'],
  ['albums'],
  ['album'],
  ['album-tracks'],
  ['artists'],
  ['artist'],
  ['artist-albums'],
  ['genres'],
  ['server-stats'],
  ['collections'],
];

export interface UploadActions {
  addPaths: (paths: string[]) => Promise<void>;
  chooseFiles: () => Promise<void>;
  chooseFolder: () => Promise<void>;
  retry: (id: string) => Promise<void>;
  retryMany: (ids: string[]) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  cancelAll: () => Promise<void>;
  remove: (id: string) => Promise<void>;
  clearSettled: () => Promise<void>;
}

interface UploadRowsValue {
  /** Everything main sent, hidden rows included: the counts and `Clear finished` need it. */
  rows: UploadRow[];
  /** What the drawer draws: `rows` minus the rows that settled more than five seconds ago. */
  visibleRows: UploadRow[];
  /** How many uploads the last "Stop all" stopped; one line, then it is stale. */
  stoppedCount: number;
}

interface UploadsContextValue extends UploadActions, UploadRowsValue {
  summary: UploadSummary;
}

/** One array for "no rows yet", so the empty state does not allocate on every render. */
const EMPTY_ROWS: UploadRow[] = [];

const UploadActionsContext = createContext<UploadActions | null>(null);
const UploadRowsContext = createContext<UploadRowsValue | null>(null);
const UploadSummaryContext = createContext<UploadSummary | null>(null);
const UploadActiveCountContext = createContext<number | null>(null);

export function UploadsProvider({ children }: { children: ReactNode }): ReactNode {
  const queryClient = useQueryClient();
  const showToast = useUi((state) => state.showToast);
  const openUpload = useUi((state) => state.openUpload);
  const [rows, setRows] = useState<UploadRow[]>(EMPTY_ROWS);
  const [stoppedCount, setStoppedCount] = useState(0);
  /**
   * The queue as main sent it. A ref, not state: the revision drives no pixel, and a
   * `setState` per delta would re-render the four providers on every tick even when the
   * rows did not move (an empty delta keeps the array's identity).
   */
  const cache = useRef<UploadsCacheState>(NO_UPLOADS_CACHE);
  const doneRef = useRef<Set<string>>(new Set());
  /** The first snapshot seeds `doneRef`, so rows that finished before mount do not refetch. */
  const seeded = useRef(false);
  const resyncing = useRef(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshLibrary = useCallback(() => {
    refreshTimer.current = null;
    for (const key of LIBRARY_QUERY_KEYS) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  }, [queryClient]);

  const scheduleLibraryRefresh = useCallback(() => {
    if (refreshTimer.current !== null) return;
    refreshTimer.current = setTimeout(refreshLibrary, LIBRARY_REFRESH_MS);
  }, [refreshLibrary]);

  useEffect(
    () => () => {
      if (refreshTimer.current !== null) {
        clearTimeout(refreshTimer.current);
        refreshTimer.current = null;
      }
    },
    [],
  );

  /** A row that reached `done` and was not `done` before: the library is one refetch behind. */
  const noteImported = useCallback(
    (changed: readonly UploadRow[]) => {
      let imported = false;
      for (const row of changed) {
        if (row.status !== 'done' || doneRef.current.has(row.id)) continue;
        doneRef.current.add(row.id);
        imported = true;
      }
      if (imported) scheduleLibraryRefresh();
    },
    [scheduleLibraryRefresh],
  );

  /**
   * The full list, adopted as-is: the mount path and the answer to a revision gap.
   *
   * Never overwrites a newer state: `applyUploadsSnapshot` ignores a snapshot older than
   * the delta that already landed, so a slow resync cannot roll the queue backwards.
   */
  const resync = useCallback(async () => {
    if (resyncing.current) return;
    resyncing.current = true;
    try {
      // A rejected invoke is the main process being gone, not a queue state: leave the
      // cache as it is and let the next revision gap ask again.
      const snapshot = await window.berry.uploads.snapshot().catch(() => null);
      if (snapshot === null || !Array.isArray(snapshot.rows)) return;
      const previous = cache.current;
      const next = applyUploadsSnapshot(previous, snapshot);
      if (next === previous) return;
      cache.current = next;
      if (seeded.current) {
        noteImported(next.rows);
      } else {
        seeded.current = true;
        for (const row of next.rows) {
          if (row.status === 'done') doneRef.current.add(row.id);
        }
      }
      setRows(next.rows);
    } finally {
      resyncing.current = false;
    }
  }, [noteImported]);

  /**
   * One delta, through the reducer. The renderer applies what main sent and nothing else:
   * it never invents a row, a status, or an order (ADR-0007, AGENTS.md §2.2).
   */
  const receive = useCallback(
    (delta: UploadsDelta) => {
      const previous = cache.current;
      const result = applyUploadsDelta(previous, delta);
      if (result.kind === 'gap') {
        void resync();
        return;
      }
      if (result.kind === 'stale') return;
      cache.current = result.state;
      noteImported(delta.upserts);
      if (result.state.rows !== previous.rows) setRows(result.state.rows);
    },
    [noteImported, resync],
  );

  useEffect(() => {
    let disposed = false;
    // Subscribe before the first snapshot: a delta that lands while the snapshot is in
    // flight is either applicable or a gap, and both ends are handled.
    const unsubscribe = window.berry.uploads.onDelta((delta) => {
      if (!disposed) receive(delta);
    });
    void resync();
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [receive, resync]);

  const addPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      setStoppedCount(0);
      const result = await window.berry.uploads.add({ paths });
      if (!result.ok) {
        showToast(errorMessage(result.error.code), { persistent: true });
        return;
      }
      openUpload();
    },
    [openUpload, showToast],
  );

  const chooseFiles = useCallback(async () => {
    const result = await window.berry.uploads.chooseFiles();
    if (!result.ok) {
      showToast(errorMessage(result.error.code), { persistent: true });
      return;
    }
    if (result.value.length > 0) {
      setStoppedCount(0);
      openUpload();
    }
  }, [openUpload, showToast]);

  const chooseFolder = useCallback(async () => {
    const result = await window.berry.uploads.chooseFolder();
    if (!result.ok) {
      showToast(errorMessage(result.error.code), { persistent: true });
      return;
    }
    if (result.value.length > 0) {
      setStoppedCount(0);
      openUpload();
    }
  }, [openUpload, showToast]);

  const retry = useCallback(
    async (id: string) => {
      const result = await window.berry.uploads.retry({ id });
      if (!result.ok) {
        showToast(errorMessage(result.error.code), { persistent: true });
        return;
      }
      setStoppedCount(0);
    },
    [showToast],
  );

  const retryMany = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      // One request for the batch: one queue write, one delta (see `UploadsDelta`).
      const result = await window.berry.uploads.retryMany({ ids });
      if (!result.ok) {
        showToast(errorMessage(result.error.code), { persistent: true });
        return;
      }
      setStoppedCount(0);
    },
    [showToast],
  );

  const cancel = useCallback(
    async (id: string) => {
      const result = await window.berry.uploads.cancel({ id });
      if (!result.ok) showToast(errorMessage(result.error.code), { persistent: true });
    },
    [showToast],
  );

  const cancelAll = useCallback(async () => {
    const result = await window.berry.uploads.cancelAll();
    if (!result.ok) {
      showToast(errorMessage(result.error.code), { persistent: true });
      return;
    }
    setStoppedCount(result.value.cancelled);
  }, [showToast]);

  const remove = useCallback(
    async (id: string) => {
      const result = await window.berry.uploads.remove({ id });
      if (!result.ok) showToast(errorMessage(result.error.code), { persistent: true });
    },
    [showToast],
  );

  const clearSettled = useCallback(async () => {
    const result = await window.berry.uploads.clearSettled();
    if (!result.ok) {
      showToast(errorMessage(failureCode(result.error)), { persistent: true });
    }
  }, [showToast]);

  const actions = useMemo<UploadActions>(
    () => ({ addPaths, chooseFiles, chooseFolder, retry, retryMany, cancel, cancelAll, remove, clearSettled }),
    [addPaths, chooseFiles, chooseFolder, retry, retryMany, cancel, cancelAll, remove, clearSettled],
  );

  const summary = useMemo(() => summariseUploads(rows), [rows]);

  /**
   * Finished rows retire from the drawer five seconds after they settle, so a folder import
   * ends as an empty list and a correct footer rather than as a scroll of things that already
   * happened (`lib/upload-expiry.ts`). `now` only moves when a row is actually due, and the
   * timer is the next deadline for the whole list: 500 finished rows are one timeout, not 500.
   */
  const [now, setNow] = useState(() => Date.now());
  const expiry = useMemo(() => nextSettleExpiry(rows, now), [rows, now]);
  useEffect(() => {
    if (expiry === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, expiry - Date.now()));
    return () => clearTimeout(timer);
  }, [expiry]);
  const visibleRows = useMemo(() => hideSettled(rows, now), [rows, now]);

  const rowsValue = useMemo<UploadRowsValue>(
    () => ({ rows, visibleRows, stoppedCount }),
    [rows, visibleRows, stoppedCount],
  );

  return (
    <UploadActionsContext.Provider value={actions}>
      <UploadRowsContext.Provider value={rowsValue}>
        <UploadSummaryContext.Provider value={summary}>
          <UploadActiveCountContext.Provider value={summary.activeCount}>
            {children}
          </UploadActiveCountContext.Provider>
        </UploadSummaryContext.Provider>
      </UploadRowsContext.Provider>
    </UploadActionsContext.Provider>
  );
}

function useRequired<T>(context: Context<T | null>, hook: string): T {
  const value = useContext(context);
  if (value === null) throw new Error(`${hook} must be used inside UploadsProvider`);
  return value;
}

/**
 * The drawer's hook: every row, the rows still worth drawing, every number, and the actions.
 * Nothing else uses rows.
 */
export function useUploads(): UploadsContextValue {
  const actions = useRequired(UploadActionsContext, 'useUploads');
  const { rows, visibleRows, stoppedCount } = useRequired(UploadRowsContext, 'useUploads');
  const summary = useRequired(UploadSummaryContext, 'useUploads');
  return useMemo(
    () => ({ ...actions, rows, visibleRows, stoppedCount, summary }),
    [actions, rows, visibleRows, stoppedCount, summary],
  );
}

/** The topbar and the sidebar badge: a number, not the rows behind it. */
export function useUploadActiveCount(): number {
  return useRequired(UploadActiveCountContext, 'useUploadActiveCount');
}

/** A stable object: adding a path must not re-render anything that did not change. */
export function useUploadActions(): UploadActions {
  return useRequired(UploadActionsContext, 'useUploadActions');
}

export function useFileDrop(): { dragging: boolean; count: number } {
  const { addPaths } = useUploadActions();
  const [dragging, setDragging] = useState(false);
  const [count, setCount] = useState(0);

  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent): boolean =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setDragging(true);
      setCount(event.dataTransfer?.items.length ?? 0);
    };
    const onDragOver = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        setDragging(false);
        setCount(0);
      }
    };
    const onDrop = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      setCount(0);
      const files = Array.from(event.dataTransfer?.files ?? []);
      const paths = files
        .map((file) => window.berry.files.pathForFile(file))
        .filter((path): path is string => typeof path === 'string' && path.length > 0);
      void addPaths(paths);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [addPaths]);

  return { dragging, count };
}

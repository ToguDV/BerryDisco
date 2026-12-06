import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { UploadRow } from '@berrydisco/contracts';
import { errorMessage, failureCode } from '../lib/errors';
import { useUi } from '../store/ui';

interface UploadsContextValue {
  rows: UploadRow[];
  activeCount: number;
  addPaths: (paths: string[]) => Promise<void>;
  chooseFiles: () => Promise<void>;
  chooseFolder: () => Promise<void>;
  retry: (id: string) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  cancelAll: () => Promise<void>;
  remove: (id: string) => Promise<void>;
  clearSettled: () => Promise<void>;
  /** How many uploads the last "Stop all" stopped; one line, then it is stale. */
  stoppedCount: number;
}

const UploadsContext = createContext<UploadsContextValue | null>(null);

export function UploadsProvider({ children }: { children: ReactNode }): ReactNode {
  const queryClient = useQueryClient();
  const showToast = useUi((state) => state.showToast);
  const openUpload = useUi((state) => state.openUpload);
  const doneRef = useRef<Set<string>>(new Set());
  const initialized = useRef(false);
  const [stoppedCount, setStoppedCount] = useState(0);

  const query = useQuery({
    queryKey: ['uploads'],
    queryFn: () => window.berry.uploads.list(),
    staleTime: Infinity,
    gcTime: Infinity,
  });

  useEffect(() => {
    if (!initialized.current && query.data) {
      initialized.current = true;
      doneRef.current = new Set(query.data.filter((row) => row.status === 'done').map((row) => row.id));
    }
  }, [query.data]);

  useEffect(() => {
    return window.berry.uploads.onChange((rows) => {
      queryClient.setQueryData(['uploads'], rows);
      let imported = false;
      for (const row of rows) {
        if (row.status === 'done' && !doneRef.current.has(row.id)) {
          doneRef.current.add(row.id);
          imported = true;
        }
      }
      if (imported) {
        void queryClient.invalidateQueries({
          predicate: (candidate) => {
            const key = candidate.queryKey[0];
            return key !== 'uploads' && key !== 'session' && key !== 'album-cover';
          },
        });
      }
    });
  }, [queryClient]);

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
      void queryClient.invalidateQueries({ queryKey: ['uploads'] });
    },
    [openUpload, queryClient, showToast],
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

  const rows = query.data ?? [];
  const activeCount = rows.filter(
    (row) => row.status === 'queued' || row.status === 'hashing' || row.status === 'uploading' || row.status === 'importing',
  ).length;

  const value = useMemo<UploadsContextValue>(
    () => ({
      rows,
      activeCount,
      addPaths,
      chooseFiles,
      chooseFolder,
      retry,
      cancel,
      cancelAll,
      remove,
      clearSettled,
      stoppedCount,
    }),
    [
      rows,
      activeCount,
      addPaths,
      chooseFiles,
      chooseFolder,
      retry,
      cancel,
      cancelAll,
      remove,
      clearSettled,
      stoppedCount,
    ],
  );

  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>;
}

export function useUploads(): UploadsContextValue {
  const context = useContext(UploadsContext);
  if (!context) throw new Error('useUploads must be used inside UploadsProvider');
  return context;
}

export function useFileDrop(): { dragging: boolean; count: number } {
  const { addPaths } = useUploads();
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

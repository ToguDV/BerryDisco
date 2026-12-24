import { useCallback, useEffect, useRef, useState } from 'react';
import {
  TAG_WRITE_POLL_WINDOW_MS,
  isTagWritePending,
  nextTagWritePoll,
  type TagWritePollWindow,
} from '../lib/tag-write';

export interface TagWritePollController {
  /** React Query `refetchInterval` callback: 500 ms while pending/running, false at terminal/timeout. */
  intervalFor: (status: string | null | undefined) => number | false;
  /** True once the 30 s bounded window elapsed without a terminal status; cleared by a terminal status or reset. */
  timedOut: boolean;
  /** Retry: fresh poll window (and the caller re-checks the track endpoint). */
  reset: () => void;
}

/**
 * Bounded 500 ms polling while `tagWriteStatus` is `pending`/`running` (ADR-0015 §4) with an
 * explicit timeout state so the UI can stop claiming it is still saving and offer Retry.
 */
export function useTagWritePoll(
  canWrite: boolean,
  entityId: string,
  status: string | null | undefined,
): TagWritePollController {
  const windowRef = useRef<TagWritePollWindow | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const pending = canWrite && isTagWritePending(status);

  useEffect(() => {
    windowRef.current = null;
    if (!pending) {
      setTimedOut(false);
      return;
    }
    setTimedOut(false);
    const timer = setTimeout(() => setTimedOut(true), TAG_WRITE_POLL_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [canWrite, entityId, pending, retryNonce]);

  const reset = useCallback(() => {
    windowRef.current = null;
    setTimedOut(false);
    setRetryNonce((value) => value + 1);
  }, []);

  const intervalFor = (currentStatus: string | null | undefined): number | false => {
    if (!canWrite || !isTagWritePending(currentStatus) || timedOut) {
      if (!isTagWritePending(currentStatus)) windowRef.current = null;
      return false;
    }
    const decision = nextTagWritePoll({
      canWrite,
      status: currentStatus,
      entityId,
      window: windowRef.current,
      now: Date.now(),
    });
    windowRef.current = decision.window;
    if (decision.timedOut) return false;
    return decision.intervalMs;
  };

  return { intervalFor, timedOut, reset };
}

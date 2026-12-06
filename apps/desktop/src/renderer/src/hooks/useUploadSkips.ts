import { useEffect } from 'react';
import { formatCount } from '../lib/format';
import { useUi } from '../store/ui';

/**
 * The one line an unsupported file is worth: a count (`design/DESIGN.md` §7 — a toast is at most
 * four words, a skipped file is not an error and gets no error copy).
 *
 * The main process filters the selection, so a file that is not offered never becomes a queue row
 * and never reaches `POST /uploads`. This is the only surface that mentions it.
 */
export function skippedLine(skipped: number): string {
  return `${formatCount(skipped)} ${skipped === 1 ? 'file' : 'files'} skipped`;
}

/** Subscribes to the main process's skipped-file counts and shows each selection once. */
export function useUploadSkips(): void {
  const showToast = useUi((state) => state.showToast);

  useEffect(() => {
    return window.berry.uploads.onSkipped((skips) => {
      if (skips.skipped > 0) showToast(skippedLine(skips.skipped));
    });
  }, [showToast]);
}

import { useEffect } from 'react';

import { setScreenCaptureBlocked } from './secureWindow';

/** Enables screenshot blocking for the lifetime of the calling screen. */
export function useSecureWindow(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    void setScreenCaptureBlocked(true);
    return () => {
      void setScreenCaptureBlocked(false);
    };
  }, [enabled]);
}

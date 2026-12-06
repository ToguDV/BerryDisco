import { useEffect } from 'react';
import { AppState } from 'react-native';

import { apiConfig } from '@/core/config/apiConfig';
import { telemetry } from '../telemetry';

/**
 * Wires playback telemetry to the process, once, at the app root.
 *
 * Two rules from ROADMAP.md M2 and ADR-0007:
 *  - the buffer is ticked every `telemetry.tickMs`, and the tick prunes expired events *before*
 *    deciding to flush;
 *  - going to the background flushes immediately, because a process that is frozen may never
 *    run the timer again. `inactive` is included for the iOS control centre and for Android's
 *    brief inactive window during a permission dialog.
 */
export function useTelemetryLifecycle(): void {
  useEffect(() => {
    const timer = setInterval(() => {
      void telemetry.tick();
    }, apiConfig.telemetry.tickMs);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'inactive') void telemetry.onBackground();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
}

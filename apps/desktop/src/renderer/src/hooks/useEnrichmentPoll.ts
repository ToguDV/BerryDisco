import { useRef } from 'react';
import {
  nextEnrichmentPoll,
  type EnrichmentPollWindow,
} from '../lib/enrichment-polling';

/** Bounded 5 s polling while `enrichment` is null (ADR-0027), reset per entity/mount. */
export function useEnrichmentPoll(
  canEnrich: boolean,
  entityId: string,
): (hasEnrichment: boolean) => number | false {
  const windowRef = useRef<EnrichmentPollWindow | null>(null);
  return (hasEnrichment: boolean): number | false => {
    const decision = nextEnrichmentPoll({
      canEnrich,
      hasEnrichment,
      entityId,
      window: windowRef.current,
      now: Date.now(),
    });
    windowRef.current = decision.window;
    return decision.intervalMs;
  };
}

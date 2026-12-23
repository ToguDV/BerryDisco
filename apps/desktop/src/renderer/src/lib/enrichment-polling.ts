/**
 * Bounded detail polling while automatic background enrichment is missing (ADR-0027).
 *
 * A missing `enrichment` object is not a "not found" signal, so the detail screens poll for it,
 * but only for a bounded window: a no-match entity must not keep a query timer alive forever.
 */
export const ENRICHMENT_POLL_INTERVAL_MS = 5_000;
export const ENRICHMENT_POLL_WINDOW_MS = 60_000;

export interface EnrichmentPollWindow {
  entityId: string;
  startedAt: number;
}

export interface EnrichmentPollDecision {
  intervalMs: number | false;
  window: EnrichmentPollWindow | null;
}

export function nextEnrichmentPoll(input: {
  canEnrich: boolean;
  hasEnrichment: boolean;
  entityId: string;
  window: EnrichmentPollWindow | null;
  now: number;
}): EnrichmentPollDecision {
  if (!input.canEnrich || input.hasEnrichment) {
    return { intervalMs: false, window: null };
  }
  const window =
    input.window?.entityId === input.entityId
      ? input.window
      : { entityId: input.entityId, startedAt: input.now };
  if (input.now - window.startedAt >= ENRICHMENT_POLL_WINDOW_MS) {
    return { intervalMs: false, window };
  }
  return { intervalMs: ENRICHMENT_POLL_INTERVAL_MS, window };
}

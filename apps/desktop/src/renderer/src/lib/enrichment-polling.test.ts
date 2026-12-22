import { describe, expect, it } from 'vitest';
import {
  ENRICHMENT_POLL_INTERVAL_MS,
  ENRICHMENT_POLL_WINDOW_MS,
  nextEnrichmentPoll,
} from './enrichment-polling';

describe('nextEnrichmentPoll', () => {
  it('polls every 5 s while missing and stops once facts arrive or the gate is off', () => {
    const started = nextEnrichmentPoll({
      canEnrich: true,
      hasEnrichment: false,
      entityId: 'artist-1',
      window: null,
      now: 1_000,
    });
    expect(started).toEqual({
      intervalMs: ENRICHMENT_POLL_INTERVAL_MS,
      window: { entityId: 'artist-1', startedAt: 1_000 },
    });
    expect(
      nextEnrichmentPoll({
        canEnrich: true,
        hasEnrichment: false,
        entityId: 'artist-1',
        window: started.window,
        now: 6_000,
      }),
    ).toEqual({
      intervalMs: ENRICHMENT_POLL_INTERVAL_MS,
      window: { entityId: 'artist-1', startedAt: 1_000 },
    });
    expect(
      nextEnrichmentPoll({
        canEnrich: true,
        hasEnrichment: true,
        entityId: 'artist-1',
        window: started.window,
        now: 6_000,
      }),
    ).toEqual({ intervalMs: false, window: null });
    expect(
      nextEnrichmentPoll({
        canEnrich: false,
        hasEnrichment: false,
        entityId: 'artist-1',
        window: started.window,
        now: 6_000,
      }),
    ).toEqual({ intervalMs: false, window: null });
  });

  it('stops after the 60 s window and starts a fresh window for another entity', () => {
    const window = { entityId: 'artist-1', startedAt: 1_000 };
    expect(
      nextEnrichmentPoll({
        canEnrich: true,
        hasEnrichment: false,
        entityId: 'artist-1',
        window,
        now: 1_000 + ENRICHMENT_POLL_WINDOW_MS,
      }),
    ).toEqual({ intervalMs: false, window });
    const other = nextEnrichmentPoll({
      canEnrich: true,
      hasEnrichment: false,
      entityId: 'artist-2',
      window,
      now: 100_000,
    });
    expect(other.intervalMs).toBe(ENRICHMENT_POLL_INTERVAL_MS);
    expect(other.window).toEqual({ entityId: 'artist-2', startedAt: 100_000 });
  });
});

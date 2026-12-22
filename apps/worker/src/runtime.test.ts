/**
 * The guard for the drift this file's sibling fix removed: a queue declared in `QUEUES` that no
 * consumer works. `media.derivative` has a consumer only when the transcode cache is enabled
 * (ADR-0021) and `enrichment.fetch` only while metadata enrichment is enabled (ADR-0027): the
 * assertion is that enabled, every declared queue is worked; disabled, every queue except the
 * disabled consumers is, and each disabled consumer is not registered (a job left from an
 * enabled run stays queued instead of being completed as a no-op).
 */
import { describe, expect, it } from 'vitest';
import type { PgBoss } from 'pg-boss';
import { enabledQueues, QUEUES } from '@berrydisco/db';
import type { WorkerContext } from './import.js';
import { registerQueues } from './runtime.js';

function recordingBoss(): { boss: PgBoss; worked: string[] } {
  const worked: string[] = [];
  const boss = {
    work: async (name: string) => {
      worked.push(name);
    },
    send: async () => undefined,
  } as unknown as PgBoss;
  return { boss, worked };
}

function contextWith(transcodeEnabled: boolean, enrichmentEnabled: boolean): WorkerContext {
  return {
    sql: () => undefined,
    config: {
      TRANSCODE_ENABLED: transcodeEnabled,
      enableEnrichment: enrichmentEnabled,
    },
    libraryRoot: '/tmp/library',
    derivedRoot: '/tmp/derived',
    inboxRoot: '/tmp/inbox',
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
  } as unknown as WorkerContext;
}

describe('worker queue registration', () => {
  it('creates only the queues a disabled deployment needs', () => {
    expect(enabledQueues(false, false)).not.toContain(QUEUES.mediaDerivative);
    expect(enabledQueues(false, false)).not.toContain(QUEUES.enrichmentFetch);
    expect(enabledQueues(false, false)).toEqual(
      Object.values(QUEUES).filter(
        (queue) => queue !== QUEUES.mediaDerivative && queue !== QUEUES.enrichmentFetch,
      ),
    );
    expect(enabledQueues(true, true)).toEqual(Object.values(QUEUES));
    expect(enabledQueues(false, true)).toEqual(
      Object.values(QUEUES).filter((queue) => queue !== QUEUES.mediaDerivative),
    );
    expect(enabledQueues(true, false)).toEqual(
      Object.values(QUEUES).filter((queue) => queue !== QUEUES.enrichmentFetch),
    );
  });
  it('works every queue that `QUEUES` declares when both optional features are enabled', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(true, true), 2);

    expect(worked.slice().sort()).toEqual([...Object.values(QUEUES)].sort());
  });

  it('leaves media.derivative and enrichment.fetch unworked when both are off', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(false, false), 2);

    expect(worked).not.toContain(QUEUES.mediaDerivative);
    expect(worked).not.toContain(QUEUES.enrichmentFetch);
    expect(worked.slice().sort()).toEqual(
      Object.values(QUEUES)
        .filter(
          (queue) => queue !== QUEUES.mediaDerivative && queue !== QUEUES.enrichmentFetch,
        )
        .sort(),
    );
  });

  it('leaves enrichment.fetch unworked when enrichment is disabled', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(true, false), 2);

    expect(worked).not.toContain(QUEUES.enrichmentFetch);
    expect(worked).toContain(QUEUES.mediaDerivative);
  });

  it('works each queue exactly once', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(true, true), 4);

    expect(worked).toHaveLength(new Set(worked).size);
  });
});

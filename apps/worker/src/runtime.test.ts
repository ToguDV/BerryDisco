/**
 * The guard for the drift this file's sibling fix removed: a queue declared in `QUEUES` that no
 * consumer works. `media.derivative` lived in `packages/db/src/queue.ts` for four milestones, so
 * pg-boss created it on every boot, `docs/ARCHITECTURE.md` listed it as part of the system, and
 * nothing ever filled or drained it. Declaring a name is cheap; the documentation cost of a queue
 * that does not exist is not.
 *
 * `media.derivative` has a consumer only when the transcode cache is enabled (ADR-0021), so the
 * assertion is: enabled, every declared queue is worked; disabled, every queue except that one is,
 * and the disabled consumer is not registered (a job left from an enabled run stays queued instead
 * of being completed as a no-op).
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

function contextWith(transcodeEnabled: boolean): WorkerContext {
  return {
    sql: () => undefined,
    config: { TRANSCODE_ENABLED: transcodeEnabled },
    libraryRoot: '/tmp/library',
    derivedRoot: '/tmp/derived',
    inboxRoot: '/tmp/inbox',
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
  } as unknown as WorkerContext;
}

describe('worker queue registration', () => {
  it('creates only the queues a disabled deployment needs', () => {
    expect(enabledQueues(false)).not.toContain(QUEUES.mediaDerivative);
    expect(enabledQueues(false)).toEqual(
      Object.values(QUEUES).filter((queue) => queue !== QUEUES.mediaDerivative),
    );
    expect(enabledQueues(true)).toEqual(Object.values(QUEUES));
  });
  it('works every queue that `QUEUES` declares when the transcode cache is enabled', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(true), 2);

    expect(worked.slice().sort()).toEqual([...Object.values(QUEUES)].sort());
  });

  it('leaves media.derivative unworked when the transcode cache is off', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(false), 2);

    expect(worked).not.toContain(QUEUES.mediaDerivative);
    expect(worked.slice().sort()).toEqual(
      Object.values(QUEUES)
        .filter((queue) => queue !== QUEUES.mediaDerivative)
        .sort(),
    );
  });

  it('works each queue exactly once', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(true), 4);

    expect(worked).toHaveLength(new Set(worked).size);
  });
});

/**
 * The guard for the drift this file's sibling fix removed: a queue declared in `QUEUES` that no
 * consumer works. `media.derivative` lived in `packages/db/src/queue.ts` for four milestones, so
 * pg-boss created it on every boot, `docs/ARCHITECTURE.md` listed it as part of the system, and
 * nothing ever filled or drained it. Declaring a name is cheap; the documentation cost of a queue
 * that does not exist is not.
 *
 * The assertion is over the names the runtime hands to pg-boss, not over a second hand-written
 * list, so adding a queue to `QUEUES` without a `boss.work()` call fails here.
 */
import { describe, expect, it } from 'vitest';
import type { PgBoss } from 'pg-boss';
import { QUEUES } from '@berrydisco/db';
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

const ctx = {
  sql: () => undefined,
  config: {},
  libraryRoot: '/tmp/library',
  derivedRoot: '/tmp/derived',
  inboxRoot: '/tmp/inbox',
  logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
} as unknown as WorkerContext;

describe('worker queue registration', () => {
  it('works every queue that `QUEUES` declares, and nothing else', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, ctx, 2);

    expect(worked.slice().sort()).toEqual([...Object.values(QUEUES)].sort());
  });

  it('works each queue exactly once', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, ctx, 4);

    expect(worked).toHaveLength(new Set(worked).size);
  });
});

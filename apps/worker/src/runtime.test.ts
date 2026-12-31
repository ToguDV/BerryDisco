/**
 * The guard for the drift this file's sibling fix removed: a queue declared in `QUEUES` that no
 * consumer works. `media.derivative` has a consumer only when the transcode cache is enabled
 * (ADR-0021), `enrichment.fetch` only while metadata enrichment is enabled (ADR-0027),
 * `soulseek.download` only while Soulseek acquisition is enabled (ADR-0031) and `lyrics.fetch`
 * only while lyrics are enabled (ADR-0032): the assertion is that enabled, every declared queue
 * is worked; disabled, every queue except the disabled consumers is, and each disabled consumer
 * is not registered (a job left from an enabled run stays queued instead of being completed as
 * a no-op).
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

function contextWith(
  transcodeEnabled: boolean,
  enrichmentEnabled: boolean,
  soulseekEnabled = false,
  lyricsEnabled = true,
): WorkerContext {
  return {
    sql: () => undefined,
    config: {
      TRANSCODE_ENABLED: transcodeEnabled,
      enableEnrichment: enrichmentEnabled,
      soulseekEnabled,
      enableLyrics: lyricsEnabled,
    },
    libraryRoot: '/tmp/library',
    derivedRoot: '/tmp/derived',
    inboxRoot: '/tmp/inbox',
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
  } as unknown as WorkerContext;
}

describe('worker queue registration', () => {
  it('creates only the queues a disabled deployment needs', () => {
    const optional = new Set<string>([
      QUEUES.mediaDerivative,
      QUEUES.enrichmentFetch,
      QUEUES.soulseekDownload,
      QUEUES.lyricsFetch,
    ]);
    const required = Object.values(QUEUES).filter((queue) => !optional.has(queue));
    expect(enabledQueues(false, false)).not.toContain(QUEUES.mediaDerivative);
    expect(enabledQueues(false, false)).not.toContain(QUEUES.enrichmentFetch);
    expect(enabledQueues(false, false)).not.toContain(QUEUES.soulseekDownload);
    expect(enabledQueues(false, false)).not.toContain(QUEUES.lyricsFetch);
    expect(enabledQueues(false, false)).toEqual(required);
    expect(enabledQueues(true, true, true, true)).toEqual(Object.values(QUEUES));
    expect(enabledQueues(true, true)).not.toContain(QUEUES.soulseekDownload);
    expect(enabledQueues(true, true)).not.toContain(QUEUES.lyricsFetch);
    expect(enabledQueues(false, true)).not.toContain(QUEUES.mediaDerivative);
    expect(enabledQueues(true, false)).not.toContain(QUEUES.enrichmentFetch);
    expect(enabledQueues(true, true, false)).not.toContain(QUEUES.soulseekDownload);
    expect(enabledQueues(true, true, true)).not.toContain(QUEUES.lyricsFetch);
    expect(enabledQueues(true, true, false, true)).toContain(QUEUES.lyricsFetch);
    expect(enabledQueues(false, true, true)).not.toContain(QUEUES.mediaDerivative);
    expect(enabledQueues(true, false, true)).not.toContain(QUEUES.enrichmentFetch);
  });

  it('works every queue that `QUEUES` declares when every optional feature is enabled', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(true, true, true), 2);

    expect(worked.slice().sort()).toEqual([...Object.values(QUEUES)].sort());
  });

  it('leaves every optional consumer unworked when all optional features are off', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(false, false, false, false), 2);

    expect(worked).not.toContain(QUEUES.mediaDerivative);
    expect(worked).not.toContain(QUEUES.enrichmentFetch);
    expect(worked).not.toContain(QUEUES.soulseekDownload);
    expect(worked).not.toContain(QUEUES.lyricsFetch);
    expect(worked.slice().sort()).toEqual(
      Object.values(QUEUES)
        .filter(
          (queue) =>
            queue !== QUEUES.mediaDerivative &&
            queue !== QUEUES.enrichmentFetch &&
            queue !== QUEUES.soulseekDownload &&
            queue !== QUEUES.lyricsFetch,
        )
        .sort(),
    );
  });

  it('leaves each optional consumer unworked when only its feature is disabled', async () => {
    const withoutEnrichment = recordingBoss();
    await registerQueues(withoutEnrichment.boss, contextWith(true, false, true), 2);
    expect(withoutEnrichment.worked).not.toContain(QUEUES.enrichmentFetch);
    expect(withoutEnrichment.worked).toContain(QUEUES.mediaDerivative);
    expect(withoutEnrichment.worked).toContain(QUEUES.soulseekDownload);

    const withoutSoulseek = recordingBoss();
    await registerQueues(withoutSoulseek.boss, contextWith(true, true, false), 2);
    expect(withoutSoulseek.worked).not.toContain(QUEUES.soulseekDownload);
    expect(withoutSoulseek.worked).toContain(QUEUES.enrichmentFetch);
    expect(withoutSoulseek.worked).toContain(QUEUES.lyricsFetch);

    const withoutLyrics = recordingBoss();
    await registerQueues(withoutLyrics.boss, contextWith(true, true, true, false), 2);
    expect(withoutLyrics.worked).not.toContain(QUEUES.lyricsFetch);
    expect(withoutLyrics.worked).toContain(QUEUES.enrichmentFetch);
    expect(withoutLyrics.worked).toContain(QUEUES.soulseekDownload);
  });

  it('works each queue exactly once', async () => {
    const { boss, worked } = recordingBoss();
    await registerQueues(boss, contextWith(true, true, true), 4);

    expect(worked).toHaveLength(new Set(worked).size);
  });
});

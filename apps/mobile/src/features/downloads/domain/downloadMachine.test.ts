/**
 * The download state machine: four states, three transitions, and one rule that matters more
 * than the rest — a `ready` row always has a file. `TESTING.md` §8.4 records that the Android
 * side of downloads is unproven on a device; this file is what *is* proven.
 */

import {
  failDownload,
  failInterruptedDownload,
  finishDownload,
  isPlayableOffline,
  markDownloadPlayed,
  newDownload,
  retryDownload,
  startDownload,
} from './downloadTask';
import { makeMetadata, makeRecord } from './downloadFixtures';

describe('newDownload', () => {
  it('starts queued with nothing on disk', () => {
    const record = newDownload(makeMetadata({ trackId: 't9' }), 1_000);

    expect(record).toMatchObject({
      trackId: 't9',
      stage: 'queued',
      sizeBytes: 0,
      localUri: null,
      errorCode: null,
      completedAt: null,
      createdAt: 1_000,
      updatedAt: 1_000,
    });
  });
});

describe('startDownload', () => {
  it('moves queued to downloading and clears a previous error', () => {
    const failed = { ...makeRecord(), stage: 'failed' as const, errorCode: 'network' };

    const started = startDownload(failed, 1_500);

    expect(started.stage).toBe('downloading');
    expect(started.errorCode).toBeNull();
    expect(started.updatedAt).toBe(1_500);
  });

  it('refuses to restart a ready row: a second file would never be referenced', () => {
    expect(() => startDownload(makeRecord({ stage: 'ready' }), 1_500)).toThrow(/already ready/);
  });
});

describe('finishDownload', () => {
  it('is the only transition that sets localUri', () => {
    const finished = finishDownload(makeRecord({ stage: 'downloading' }), {
      localUri: 'file:///downloads/t1.flac',
      sizeBytes: 12_345,
      now: 2_000,
    });

    expect(finished).toMatchObject({
      stage: 'ready',
      localUri: 'file:///downloads/t1.flac',
      sizeBytes: 12_345,
      completedAt: 2_000,
      errorCode: null,
    });
    expect(isPlayableOffline(finished)).toBe(true);
  });

  it('refuses to finish a row that never started', () => {
    expect(() =>
      finishDownload(makeRecord(), { localUri: 'file:///x', sizeBytes: 1, now: 2_000 }),
    ).toThrow(/cannot finish from queued/);
  });
});

describe('failDownload', () => {
  it('records the code and drops the claim to a file', () => {
    const failed = failDownload(makeRecord({ stage: 'downloading', localUri: 'file:///partial' }), {
      errorCode: 'network',
      now: 3_000,
    });

    expect(failed).toMatchObject({ stage: 'failed', errorCode: 'network', localUri: null, sizeBytes: 0 });
  });

  it('never demotes a ready file: a later failed retry must not delete what plays', () => {
    const ready = makeRecord({ stage: 'ready', localUri: 'file:///t1.flac', sizeBytes: 10 });

    expect(failDownload(ready, { errorCode: 'network', now: 3_000 })).toBe(ready);
  });
});

describe('failInterruptedDownload', () => {
  it('fails a downloading row left by a dead process and drops the partial claim', () => {
    const orphan = makeRecord({
      stage: 'downloading',
      localUri: 'file:///downloads/t1.flac',
      sizeBytes: 5,
    });

    const recovered = failInterruptedDownload(orphan, 6_000);

    expect(recovered).toMatchObject({
      stage: 'failed',
      errorCode: 'interrupted',
      localUri: null,
      sizeBytes: 0,
      updatedAt: 6_000,
    });
  });

  it('leaves every other stage untouched', () => {
    for (const stage of ['queued', 'ready', 'failed'] as const) {
      const record = makeRecord({ stage });
      expect(failInterruptedDownload(record, 6_000)).toBe(record);
    }
  });
});

describe('retryDownload and markDownloadPlayed', () => {
  it('puts a failed row back in the queue and keeps the metadata', () => {
    const failed = makeRecord({ stage: 'failed', errorCode: 'network', title: 'Tha' });

    const retried = retryDownload(failed, 4_000);

    expect(retried).toMatchObject({ stage: 'queued', errorCode: null, title: 'Tha' });
  });

  it('stamps a play only for a ready row', () => {
    const ready = markDownloadPlayed(makeRecord({ stage: 'ready' }), 5_000);
    const queued = markDownloadPlayed(makeRecord({ stage: 'queued' }), 5_000);

    expect(ready.lastPlayedAt).toBe(5_000);
    expect(queued.lastPlayedAt).toBeNull();
  });
});

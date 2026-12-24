import { describe, expect, it } from 'vitest';
import {
  TAG_WRITE_POLL_INTERVAL_MS,
  TAG_WRITE_POLL_WINDOW_MS,
  nextTagWritePoll,
  tagWriteFailedMessage,
  tagWriteReason,
  tagWriteUnsupportedMessage,
} from './tag-write';

describe('tag write polling', () => {
  it('polls pending/running statuses within the bounded window and stops on terminal states', () => {
    const first = nextTagWritePoll({
      canWrite: true,
      status: 'pending',
      entityId: 't1',
      window: null,
      now: 1_000,
    });
    expect(first.intervalMs).toBe(TAG_WRITE_POLL_INTERVAL_MS);
    expect(first.window).toEqual({ entityId: 't1', startedAt: 1_000 });

    const running = nextTagWritePoll({
      canWrite: true,
      status: 'running',
      entityId: 't1',
      window: first.window,
      now: 2_000,
    });
    expect(running.intervalMs).toBe(TAG_WRITE_POLL_INTERVAL_MS);
    expect(running.window).toEqual({ entityId: 't1', startedAt: 1_000 });

    const expired = nextTagWritePoll({
      canWrite: true,
      status: 'pending',
      entityId: 't1',
      window: running.window,
      now: 1_000 + TAG_WRITE_POLL_WINDOW_MS,
    });
    expect(expired.intervalMs).toBe(false);
    expect(expired.timedOut).toBe(true);
    expect(expired.window).toEqual(running.window);

    const done = nextTagWritePoll({
      canWrite: true,
      status: 'written',
      entityId: 't1',
      window: running.window,
      now: 2_000,
    });
    expect(done).toEqual({ intervalMs: false, window: null, timedOut: false });
  });

  it('does not poll without the capability and resets its window on retry', () => {
    expect(
      nextTagWritePoll({
        canWrite: false,
        status: 'pending',
        entityId: 't1',
        window: null,
        now: 1_000,
      }).intervalMs,
    ).toBe(false);
    const failed = nextTagWritePoll({
      canWrite: true,
      status: 'failed',
      entityId: 't1',
      window: { entityId: 't1', startedAt: 1_000 },
      now: 2_000,
    });
    expect(failed.window).toBeNull();
    const retried = nextTagWritePoll({
      canWrite: true,
      status: 'pending',
      entityId: 't1',
      window: failed.window,
      now: 50_000,
    });
    expect(retried.window).toEqual({ entityId: 't1', startedAt: 50_000 });
  });

  it('maps stable write-back failures to honest client copy', () => {
    expect(tagWriteReason('read_only')).toBe('the file is read-only');
    expect(tagWriteReason('unsupported_container', true)).toBe(
      'this container cannot be tagged in place',
    );
    expect(tagWriteFailedMessage('disk_full')).toContain('the disk is full');
    expect(tagWriteUnsupportedMessage('fragmented_mp4')).toContain(
      'This edit will not survive a rescan',
    );
  });
});

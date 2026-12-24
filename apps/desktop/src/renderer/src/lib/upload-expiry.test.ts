import { describe, expect, it } from 'vitest';
import type { UploadRow } from '@berrydisco/contracts';
import {
  finishedCount,
  hideSettled,
  isSettled,
  nextSettleExpiry,
  SETTLED_HIDE_MS,
} from './upload-expiry';

const T0 = Date.parse('2026-12-08T10:00:00.000Z');

function row(overrides: Partial<UploadRow>): UploadRow {
  return {
    id: 'row-1',
    serverUrl: 'http://localhost:8080',
    path: '/music/01.flac',
    filename: '01.flac',
    sizeBytes: 1024,
    sha256: null,
    status: 'uploading',
    errorCode: null,
    trackId: null,
    trackTitle: null,
    existingTrackId: null,
    bytesSent: 0,
    receivedBytes: 0,
    progress: 0,
    resets: 0,
    retryAfterMs: null,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
    ...overrides,
  };
}

function settledAt(at: number, status: UploadRow['status'] = 'done', id = 'row-1'): UploadRow {
  return row({ id, status, updatedAt: new Date(at).toISOString() });
}

describe('settled rows leaving the drawer', () => {
  it('treats imported, duplicate and cancelled as over, and failure as open', () => {
    expect(isSettled(row({ status: 'done' }))).toBe(true);
    expect(isSettled(row({ status: 'duplicate' }))).toBe(true);
    expect(isSettled(row({ status: 'cancelled' }))).toBe(true);
    expect(isSettled(row({ status: 'failed', errorCode: 'import_failed' }))).toBe(false);
    expect(isSettled(row({ status: 'importing' }))).toBe(false);
  });

  it('keeps a row for five seconds and then drops it', () => {
    const done = settledAt(T0);
    expect(hideSettled([done], T0 + SETTLED_HIDE_MS - 1)).toHaveLength(1);
    expect(hideSettled([done], T0 + SETTLED_HIDE_MS)).toHaveLength(0);
    expect(hideSettled([done], T0 + 60_000)).toHaveLength(0);
  });

  it('never hides a failure, however old, because it is the row that needs the user', () => {
    const failed = settledAt(T0, 'failed');
    expect(hideSettled([failed], T0 + 3_600_000)).toHaveLength(1);
  });

  it('does not hide a row that is still moving, however old its timestamp is', () => {
    const stale = row({ status: 'uploading', updatedAt: new Date(T0 - 600_000).toISOString() });
    expect(hideSettled([stale], T0)).toHaveLength(1);
  });

  it('returns the same array when nothing expired, so no consumer re-renders', () => {
    const active = row({ status: 'uploading' });
    const rows = [active];
    expect(hideSettled(rows, T0)).toBe(rows);
  });

  it('drops only the rows that are due', () => {
    const rows = [
      settledAt(T0, 'done', 'row-1'),
      row({ id: 'row-2', status: 'uploading' }),
      settledAt(T0 + 4_000, 'duplicate', 'row-3'),
    ];
    const visible = hideSettled(rows, T0 + SETTLED_HIDE_MS);
    expect(visible.map((entry) => entry.id)).toEqual(['row-2', 'row-3']);
    expect(visible[1]).toBe(rows[2]);
  });

  it('reports the earliest future deadline and ignores what is already due', () => {
    const rows = [
      settledAt(T0 - 10_000),
      settledAt(T0 + 2_000, 'duplicate', 'row-3'),
      settledAt(T0 + 3_000, 'cancelled', 'row-4'),
      row({ id: 'row-2', status: 'uploading' }),
    ];
    expect(nextSettleExpiry(rows, T0)).toBe(T0 + 2_000 + SETTLED_HIDE_MS);
    expect(nextSettleExpiry([row({ status: 'uploading' })], T0)).toBeNull();
    expect(nextSettleExpiry([settledAt(T0 - 10_000)], T0)).toBeNull();
  });

  it('expires an unreadable timestamp instead of keeping the row forever', () => {
    const broken = row({ status: 'done', updatedAt: 'not a date' });
    expect(hideSettled([broken], T0)).toHaveLength(0);
    expect(nextSettleExpiry([broken], T0)).toBeNull();
  });
});

describe('finished rows Clear finished can drop', () => {
  it('counts done, duplicate, cancelled and failed, and no active row', () => {
    expect(
      finishedCount([
        row({ id: 'a', status: 'uploading' }),
        row({ id: 'b', status: 'queued' }),
        row({ id: 'c', status: 'importing' }),
        row({ id: 'd', status: 'done' }),
        row({ id: 'e', status: 'duplicate' }),
        row({ id: 'f', status: 'cancelled' }),
        row({ id: 'g', status: 'failed' }),
      ]),
    ).toBe(4);
    expect(finishedCount([row({ status: 'hashing' })])).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import type { UploadRow } from '@berrydisco/contracts';
import { summariseUploads } from './upload-summary';

function row(overrides: Partial<UploadRow> = {}): UploadRow {
  return {
    id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
    serverUrl: 'http://localhost:8080',
    path: '/music/a.flac',
    filename: 'a.flac',
    sizeBytes: 100,
    sha256: null,
    status: 'queued',
    errorCode: null,
    trackId: null,
    trackTitle: null,
    existingTrackId: null,
    bytesSent: 0,
    receivedBytes: 0,
    progress: 0,
    resets: 0,
    retryAfterMs: null,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
  };
}

describe('the upload summary', () => {
  it('is all zeroes for an empty selection, not NaN', () => {
    expect(summariseUploads([])).toEqual({
      doneCount: 0,
      activeCount: 0,
      failedCount: 0,
      expectedBytes: 0,
      sentBytes: 0,
      retryableIds: [],
      stopperCount: 0,
      aggregate: 0,
    });
  });

  it('counts each status once and every byte of the selection', () => {
    const summary = summariseUploads([
      row({ id: 'a', status: 'queued', sizeBytes: 10 }),
      row({ id: 'b', status: 'hashing', sizeBytes: 20, receivedBytes: 5 }),
      row({ id: 'c', status: 'uploading', sizeBytes: 30, receivedBytes: 15 }),
      row({ id: 'd', status: 'importing', sizeBytes: 40, receivedBytes: 40 }),
      row({ id: 'e', status: 'done', sizeBytes: 50, receivedBytes: 50 }),
      row({ id: 'f', status: 'duplicate', sizeBytes: 60 }),
      row({ id: 'g', status: 'cancelled', sizeBytes: 70 }),
    ]);

    expect(summary.doneCount).toBe(1);
    expect(summary.activeCount).toBe(4);
    expect(summary.failedCount).toBe(0);
    expect(summary.expectedBytes).toBe(280);
    expect(summary.sentBytes).toBe(110);
    expect(summary.aggregate).toBeCloseTo(110 / 280);
  });

  it('offers a retry only for an error code a retry can fix', () => {
    const summary = summariseUploads([
      row({ id: 'a', status: 'failed', errorCode: 'network_unreachable' }),
      row({ id: 'b', status: 'failed', errorCode: 'checksum_mismatch' }),
      row({ id: 'c', status: 'failed', errorCode: 'path_outside_library' }),
      row({ id: 'd', status: 'failed', errorCode: null }),
      row({ id: 'e', status: 'done', errorCode: 'checksum_mismatch' }),
      row({ id: 'f', status: 'failed', errorCode: 'file_damaged' }),
    ]);

    expect(summary.failedCount).toBe(5);
    expect(summary.retryableIds).toEqual(['a', 'b']);
  });

  it('never counts more bytes than the file has', () => {
    // A row whose last chunk crossed the announced size: the footer must not read 102%
    // and the bar must not be scaled past its track.
    const summary = summariseUploads([
      row({ id: 'a', sizeBytes: 100, receivedBytes: 140, status: 'uploading' }),
      row({ id: 'b', sizeBytes: 100, receivedBytes: -5, status: 'uploading' }),
    ]);

    expect(summary.expectedBytes).toBe(200);
    expect(summary.sentBytes).toBe(100);
    expect(summary.aggregate).toBe(0.5);
  });

  it('counts an importing row as activity but not as something Stop all stops', () => {
    const summary = summariseUploads([
      row({ id: 'a', status: 'importing' }),
      row({ id: 'b', status: 'uploading' }),
      row({ id: 'c', status: 'queued' }),
      row({ id: 'd', status: 'done' }),
    ]);

    expect(summary.activeCount).toBe(3);
    expect(summary.stopperCount).toBe(2);
  });
});

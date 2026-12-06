import { describe, expect, it } from 'vitest';
import type { UploadRow } from '@berrydisco/contracts';
import {
  formatWait,
  stoppedLine,
  stopLabel,
  stoppableCount,
  uploadFooter,
  waitingLine,
} from './upload-copy';

function row(overrides: Partial<UploadRow> = {}): UploadRow {
  return {
    id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
    serverUrl: 'http://localhost:8080',
    path: '/music/a.flac',
    filename: 'a.flac',
    sizeBytes: 20,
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
    createdAt: '2026-12-05T10:00:00.000Z',
    updatedAt: '2026-12-05T10:00:00.000Z',
    ...overrides,
  };
}

describe('the stop control', () => {
  it('appears only while something is queued or running, with the count', () => {
    expect(uploadFooter([row()], 0).stopVisible).toBe(true);
    expect(uploadFooter([row(), row({ id: 'b' })], 0).stopLabel).toBe('Stop 2 uploads');
    expect(stoppableCount([row({ status: 'done' }), row({ status: 'cancelled' })])).toBe(0);
    expect(uploadFooter([row({ status: 'done' })], 0).stopVisible).toBe(false);
  });

  it('does not count a row whose import is already queued on the server', () => {
    // The bytes are on the server and the import is queued: stopping it would
    // claim to undo something it cannot undo.
    expect(uploadFooter([row({ status: 'importing' })], 0).stopVisible).toBe(false);
  });

  it('says one upload, not one uploads', () => {
    expect(stopLabel(1)).toBe('Stop 1 upload');
    expect(stopLabel(0)).toBe('');
  });
});

describe('the settled line', () => {
  it('is a count and a noun, never a sentence', () => {
    expect(stoppedLine(12)).toBe('Stopped 12 uploads');
    expect(stoppedLine(1)).toBe('Stopped 1 upload');
    expect(stoppedLine(0)).toBeNull();
  });
});

describe('the pacing line', () => {
  it('collapses every waiting row into one line with the longest wait', () => {
    const rows = [
      row({ retryAfterMs: 40_000 }),
      row({ id: 'b', retryAfterMs: 2_580_000 }),
      row({ id: 'c', retryAfterMs: null }),
    ];
    expect(waitingLine(rows)).toBe('Paused · 43 min');
  });

  it('renders nothing when nothing waits', () => {
    expect(waitingLine([row(), row({ id: 'b', retryAfterMs: 0 })])).toBeNull();
  });

  it('rounds up, so the number is never optimistic', () => {
    expect(formatWait(1)).toBe('1 s');
    expect(formatWait(59_001)).toBe('60 s');
    expect(formatWait(60_000)).toBe('1 min');
  });
});

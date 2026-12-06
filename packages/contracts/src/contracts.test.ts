import { describe, expect, it } from 'vitest';
import {
  ipcChannels,
  playlistCreateSchema,
  smartRulesSchema,
  trackQuerySchema,
  uploadCancelAllResultSchema,
  uploadRowSchema,
  validateRules,
} from './index.js';

describe('smart rules', () => {
  it('parses a closed all/any rule tree', () => {
    const parsed = smartRulesSchema.parse({
      all: [
        { field: 'year', op: 'gte', value: 2010 },
        { field: 'genre', op: 'eq', value: 'techno' },
      ],
    });
    expect(validateRules(parsed)).toEqual([]);
  });

  it('accepts the metadataConfidence field used by Needs review', () => {
    const parsed = smartRulesSchema.parse({
      all: [{ field: 'metadataConfidence', op: 'eq', value: 'low' }],
    });
    expect(validateRules(parsed)).toEqual([]);
  });

  it('rejects nested groups and both all/any', () => {
    expect(() => smartRulesSchema.parse({ all: [], any: [] })).toThrow();
    expect(() =>
      smartRulesSchema.parse({ all: [{ all: [{ field: 'year', op: 'eq', value: 1 }] }] }),
    ).toThrow();
  });

  it('rejects type-invalid values', () => {
    const parsed = smartRulesSchema.parse({
      any: [
        { field: 'genre', op: 'gt', value: 3 },
        { field: 'year', op: 'withinDays', value: 1 },
      ],
    });
    const errors = validateRules(parsed);
    expect(errors.length).toBe(2);
    expect(errors[0]?.field).toBe('rules[0].value');
  });

  it('requires rules for smart playlists and rejects them for manual playlists', () => {
    expect(() =>
      playlistCreateSchema.parse({ name: 'Smart', isSmart: true }),
    ).toThrow();
    expect(() =>
      playlistCreateSchema.parse({ name: 'Manual', rules: { all: [{ field: 'year', op: 'eq', value: 2020 }] } }),
    ).toThrow();
  });
});

describe('query schemas', () => {
  it('applies defaults', () => {
    const parsed = trackQuerySchema.parse({});
    expect(parsed.limit).toBe(50);
    expect(parsed.sort).toBe('title');
  });

  it('rejects more than 200 items per page', () => {
    expect(() => trackQuerySchema.parse({ limit: '201' })).toThrow();
  });

  it('accepts negative sorts', () => {
    expect(trackQuerySchema.parse({ sort: '-playCount' }).sort).toBe('-playCount');
  });
});

describe('the upload cancel-all channel', () => {
  it('is one channel, named with the rest of the upload surface', () => {
    expect(ipcChannels.uploadCancelAll).toBe('berry:upload:cancel-all');
    expect(ipcChannels.uploadCancelAll).not.toBe(ipcChannels.uploadCancel);
  });

  it('carries one count, and nothing else', () => {
    expect(uploadCancelAllResultSchema.parse({ cancelled: 12 })).toEqual({ cancelled: 12 });
    expect(uploadCancelAllResultSchema.parse({ cancelled: 0 })).toEqual({ cancelled: 0 });
    expect(() => uploadCancelAllResultSchema.parse({ cancelled: -1 })).toThrow();
    expect(() => uploadCancelAllResultSchema.parse({ cancelled: 1.5 })).toThrow();
    // No path, no id list, no token: the renderer cannot name what it stops.
    expect(() => uploadCancelAllResultSchema.parse({ cancelled: 1, paths: ['/music'] })).toThrow();
  });

  it('types a waiting row with the wait, not a failure code', () => {
    const row = {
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
      retryAfterMs: 2_580_000,
      createdAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-05T10:00:00.000Z',
    };
    expect(uploadRowSchema.parse(row).retryAfterMs).toBe(2_580_000);
    expect(() => uploadRowSchema.parse({ ...row, retryAfterMs: -5 })).toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import type { UploadRow } from '@berrydisco/contracts';
import {
  applyUploadsDelta,
  applyUploadsSnapshot,
  NO_UPLOADS_CACHE,
  type UploadsCacheState,
} from './uploads-cache';

/**
 * The reducer's contract, one rule per test. These are the rules the 180 ms delta
 * depends on: if any of them slips, the drawer shows a row main does not have, loses a
 * row main does have, or reorders the virtualised list under the pointer.
 */

function row(id: string, overrides: Partial<UploadRow> = {}): UploadRow {
  return {
    id,
    serverUrl: 'http://localhost:8080',
    path: `/music/${id}.flac`,
    filename: `${id}.flac`,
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

function state(rev: number, rows: UploadRow[]): UploadsCacheState {
  return { rev, rows };
}

describe('the uploads cache', () => {
  it('applies a delta in order and advances the revision', () => {
    const a = row('a');
    const before = state(3, [a]);
    const next = row('a', { status: 'uploading', progress: 0.5 });

    const result = applyUploadsDelta(before, { rev: 4, upserts: [next], removed: [] });

    expect(result.kind).toBe('applied');
    expect(result.state.rev).toBe(4);
    expect(result.state.rows).toEqual([next]);
  });

  it('ignores a duplicate revision', () => {
    const before = state(7, [row('a')]);
    const result = applyUploadsDelta(before, {
      rev: 7,
      upserts: [row('a', { status: 'done' })],
      removed: [],
    });

    // Same state object: nothing re-renders, and the row does not jump back to `done`.
    expect(result.kind).toBe('stale');
    expect(result.state).toBe(before);
  });

  it('ignores an out-of-order revision', () => {
    const before = state(9, [row('a', { status: 'done' })]);
    const result = applyUploadsDelta(before, {
      rev: 4,
      upserts: [row('a', { status: 'queued' })],
      removed: ['a'],
    });

    expect(result.kind).toBe('stale');
    expect(result.state).toBe(before);
  });

  it('signals need-resync on a revision gap instead of guessing the rows in between', () => {
    const before = state(2, [row('a')]);
    const result = applyUploadsDelta(before, {
      rev: 5,
      upserts: [row('f')],
      removed: [],
    });

    expect(result.kind).toBe('gap');
    // The caller resyncs; the reducer keeps the last state it can prove.
    expect(result.state).toBe(before);
  });

  it('treats a delta as a gap until the first snapshot has been adopted', () => {
    const result = applyUploadsDelta(NO_UPLOADS_CACHE, {
      rev: 1,
      upserts: [row('a')],
      removed: [],
    });

    expect(result.kind).toBe('gap');
  });

  it('replaces a row in place, so the list does not reorder', () => {
    const [a, b, c] = [row('a'), row('b'), row('c')];
    const before = state(1, [a, b, c]);
    const updated = row('b', { status: 'uploading', progress: 0.25 });

    const result = applyUploadsDelta(before, { rev: 2, upserts: [updated], removed: [] });

    expect(result.state.rows.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
    expect(result.state.rows[1]).toBe(updated);
    // The rows that did not change keep their identity, so their components bail out.
    expect(result.state.rows[0]).toBe(a);
    expect(result.state.rows[2]).toBe(c);
  });

  it('drops a removed id', () => {
    const before = state(1, [row('a'), row('b'), row('c')]);

    const result = applyUploadsDelta(before, { rev: 2, upserts: [], removed: ['b'] });

    expect(result.state.rows.map((entry) => entry.id)).toEqual(['a', 'c']);
  });

  it('appends an upsert for a row it has never seen', () => {
    const a = row('a');
    const fresh = row('z');
    const before = state(1, [a]);

    const result = applyUploadsDelta(before, { rev: 2, upserts: [fresh], removed: [] });

    expect(result.state.rows.map((entry) => entry.id)).toEqual(['a', 'z']);
    expect(result.state.rows[1]).toBe(fresh);
  });

  it('drops a row that one delta both upserts and removes', () => {
    const before = state(1, [row('a'), row('b')]);

    const result = applyUploadsDelta(before, {
      rev: 2,
      upserts: [row('b', { status: 'uploading' })],
      removed: ['b'],
    });

    // The engine never sends both; if one ever does, the tombstone is the safer answer.
    expect(result.state.rows.map((entry) => entry.id)).toEqual(['a']);
  });

  it('appends new rows in the order the delta carried them', () => {
    const result = applyUploadsDelta(state(1, [row('a')]), {
      rev: 2,
      upserts: [row('b'), row('c'), row('d')],
      removed: [],
    });

    expect(result.state.rows.map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps the last write when one delta repeats an id', () => {
    const queued = row('a');
    const uploading = row('a', { status: 'uploading', progress: 0.4 });
    const done = row('a', { status: 'done', progress: 1 });

    const result = applyUploadsDelta(state(1, [queued]), {
      rev: 2,
      upserts: [uploading, done],
      removed: [],
    });

    expect(result.state.rows).toHaveLength(1);
    expect(result.state.rows[0]).toBe(done);
  });

  it('returns the same array for an empty delta, so React bails out', () => {
    const rows = [row('a'), row('b')];
    const before = state(4, rows);

    const result = applyUploadsDelta(before, { rev: 5, upserts: [], removed: [] });

    expect(result.kind).toBe('applied');
    // The revision still advances, otherwise the *next* delta would look like a gap.
    expect(result.state.rev).toBe(5);
    expect(result.state.rows).toBe(rows);
  });

  it('keeps the array identity when the upsert carries the very same objects', () => {
    const a = row('a');
    const rows = [a, row('b')];

    const result = applyUploadsDelta(state(4, rows), { rev: 5, upserts: [a], removed: [] });

    expect(result.state.rows).toBe(rows);
  });

  it('does not mutate the state or the delta it was given', () => {
    const a = row('a');
    const b = row('b');
    const rows = [a, b];
    const upserts = [row('a', { status: 'done' }), row('b', { status: 'done' })];
    const removed = ['b'];
    const before = state(1, rows);

    applyUploadsDelta(before, { rev: 2, upserts, removed });

    expect(before.rows).toBe(rows);
    expect(rows).toEqual([a, b]);
    expect(upserts).toHaveLength(2);
    expect(removed).toEqual(['b']);
  });

  it('reaches the same state from a snapshot as from the deltas it replaces', () => {
    const a = row('a');
    const b = row('b');
    let fromDeltas = applyUploadsSnapshot(NO_UPLOADS_CACHE, { rev: 0, rows: [a, b] });
    fromDeltas = applyUploadsDelta(fromDeltas, {
      rev: 1,
      upserts: [row('a', { status: 'done' })],
      removed: [],
    }).state;
    fromDeltas = applyUploadsDelta(fromDeltas, { rev: 2, upserts: [], removed: ['b'] }).state;

    const fromSnapshot = applyUploadsSnapshot(NO_UPLOADS_CACHE, {
      rev: 2,
      rows: [row('a', { status: 'done' })],
    });

    expect(fromDeltas.rows).toEqual(fromSnapshot.rows);
    expect(fromDeltas.rev).toBe(fromSnapshot.rev);
  });
});

describe('the uploads snapshot', () => {
  it('adopts the whole list and its revision', () => {
    const rows = [row('a'), row('b')];

    const next = applyUploadsSnapshot(NO_UPLOADS_CACHE, { rev: 0, rows });

    expect(next.rev).toBe(0);
    expect(next.rows).toBe(rows);
  });

  it('ignores a snapshot older than what a delta already applied', () => {
    const current = state(6, [row('a', { status: 'done' })]);
    const next = applyUploadsSnapshot(current, { rev: 3, rows: [row('a')] });

    expect(next).toBe(current);
  });

  it('ignores a snapshot at the revision it already holds', () => {
    const current = state(6, [row('a')]);
    const next = applyUploadsSnapshot(current, { rev: 6, rows: [row('a'), row('b')] });

    expect(next).toBe(current);
  });
});

import { describe, expect, it } from 'vitest';
import { parseRange } from './ranges.js';

const SIZE = 1000;

describe('parseRange: ignored headers serve the whole file (null)', () => {
  it('returns null for a missing header', () => {
    expect(parseRange(undefined, SIZE)).toBeNull();
    expect(parseRange('', SIZE)).toBeNull();
  });

  it('returns null for a non-bytes unit', () => {
    expect(parseRange('items=0-10', SIZE)).toBeNull();
    expect(parseRange('Bytes=0-10', SIZE)).toBeNull();
  });

  it('returns null for a multi-range request (single ranges only, API.md)', () => {
    expect(parseRange('bytes=0-99,200-299', SIZE)).toBeNull();
    expect(parseRange('bytes=0-99,', SIZE)).toBeNull();
  });

  it('returns null for malformed headers', () => {
    expect(parseRange('bytes=', SIZE)).toBeNull();
    expect(parseRange('bytes=-', SIZE)).toBeNull();
    expect(parseRange('bytes=abc-def', SIZE)).toBeNull();
    expect(parseRange('bytes=1-2-3', SIZE)).toBeNull();
    expect(parseRange('bytes= 0-10', SIZE)).toBeNull();
    expect(parseRange('bytes=0-10 ', SIZE)).toBeNull();
    expect(parseRange('bytes=10', SIZE)).toBeNull();
  });
});

describe('parseRange: explicit ranges', () => {
  it('parses a closed range', () => {
    expect(parseRange('bytes=0-99', SIZE)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=999-999', SIZE)).toEqual({ start: 999, end: 999 });
  });

  it('parses an open-ended range to the last byte', () => {
    expect(parseRange('bytes=500-', SIZE)).toEqual({ start: 500, end: SIZE - 1 });
    expect(parseRange('bytes=0-', SIZE)).toEqual({ start: 0, end: SIZE - 1 });
  });

  it('clamps an end past EOF to the last byte', () => {
    expect(parseRange('bytes=900-99999', SIZE)).toEqual({ start: 900, end: SIZE - 1 });
  });
});

describe('parseRange: suffix ranges', () => {
  it('parses a suffix range as the last N bytes', () => {
    expect(parseRange('bytes=-100', SIZE)).toEqual({ start: 900, end: SIZE - 1 });
    expect(parseRange('bytes=-1', SIZE)).toEqual({ start: 999, end: SIZE - 1 });
  });

  it('clamps a suffix longer than the file to the whole file', () => {
    expect(parseRange('bytes=-1000', SIZE)).toEqual({ start: 0, end: SIZE - 1 });
    expect(parseRange('bytes=-99999', SIZE)).toEqual({ start: 0, end: SIZE - 1 });
  });
});

describe('parseRange: unsatisfiable ranges (416)', () => {
  it('rejects a start at or past EOF', () => {
    expect(parseRange('bytes=1000-', SIZE)).toBe('unsatisfiable');
    expect(parseRange('bytes=1000-1001', SIZE)).toBe('unsatisfiable');
    expect(parseRange('bytes=999999999-', SIZE)).toBe('unsatisfiable');
  });

  it('rejects an inverted range (end before start)', () => {
    expect(parseRange('bytes=500-499', SIZE)).toBe('unsatisfiable');
  });

  it('rejects a zero suffix', () => {
    expect(parseRange('bytes=-0', SIZE)).toBe('unsatisfiable');
  });

  it('rejects magnitudes Number() cannot represent finitely', () => {
    const huge = '9'.repeat(400); // Number(huge) is Infinity.
    expect(parseRange(`bytes=${huge}-`, SIZE)).toBe('unsatisfiable');
    expect(parseRange(`bytes=0-${huge}`, SIZE)).toBe('unsatisfiable');
    expect(parseRange(`bytes=-${huge}`, SIZE)).toBe('unsatisfiable');
  });

  it('rejects any range against an empty file', () => {
    expect(parseRange('bytes=0-', 0)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-0', 0)).toBe('unsatisfiable');
  });
});

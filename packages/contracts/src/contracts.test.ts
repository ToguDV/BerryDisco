import { describe, expect, it } from 'vitest';
import {
  playlistCreateSchema,
  smartRulesSchema,
  trackQuerySchema,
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

import { describe, expect, it } from 'vitest';
import { serializeRules } from './RuleEditor';

describe('smart rule serialization', () => {
  it('coerces numeric fields', () => {
    expect(serializeRules([{ field: 'year', op: 'gte', value: '1990' }], 'all')).toEqual({
      all: [{ field: 'year', op: 'gte', value: 1990 }],
    });
  });

  it('splits in lists', () => {
    expect(
      serializeRules([{ field: 'genre', op: 'in', value: 'techno, ambient' }], 'any'),
    ).toEqual({ any: [{ field: 'genre', op: 'in', value: ['techno', 'ambient'] }] });
  });

  it('converts local datetime to UTC ISO', () => {
    const result = serializeRules(
      [{ field: 'addedAt', op: 'gte', value: '2026-01-02T03:04' }],
      'all',
    );
    expect(result).toEqual({
      all: [{ field: 'addedAt', op: 'gte', value: new Date('2026-01-02T03:04').toISOString() }],
    });
  });

  it('rejects empty and invalid rules', () => {
    expect(() => serializeRules([], 'all')).toThrow('validation_failed');
    expect(() =>
      serializeRules([{ field: 'year', op: 'gte', value: 'not-a-number' }], 'all'),
    ).toThrow('validation_failed');
    expect(() =>
      serializeRules([{ field: 'bitrateMode', op: 'eq', value: 'sometimes' }], 'all'),
    ).toThrow('validation_failed');
  });
});

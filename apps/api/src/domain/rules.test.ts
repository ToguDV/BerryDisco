import { afterAll, describe, expect, it } from 'vitest';
import type { SmartRules } from '@berrydisco/contracts';
import { createSql, type Sql } from '@berrydisco/db';
import { rulesCondition } from './rules.js';

/**
 * The compiler returns `postgres` fragments (tagged-template `strings` plus
 * bound `args`, with nested fragments and `IN`-list builders inside `args`).
 * Rendering them here lets every case assert the SQL shape and the bound
 * values separately — a value must never appear in the SQL text — without
 * executing anything, so this suite needs no database connection: the pool
 * is lazy and no fragment is awaited.
 */
const sql: Sql = createSql('postgres://berrydisco:test@localhost:55432/berrydisco_cov_gates', {
  max: 1,
  applicationName: 'berrydisco-rules-tests',
});

afterAll(async () => {
  await sql.end();
});

interface FragmentLike {
  strings: readonly string[];
  args: readonly unknown[];
}

interface BuilderLike {
  first: readonly unknown[];
  rest: readonly unknown[];
}

function isFragment(value: unknown): value is FragmentLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'strings' in value &&
    'args' in value &&
    Array.isArray((value as FragmentLike).strings) &&
    Array.isArray((value as FragmentLike).args)
  );
}

function isBuilder(value: unknown): value is BuilderLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    !isFragment(value) &&
    'first' in value &&
    'rest' in value &&
    Array.isArray((value as BuilderLike).first) &&
    Array.isArray((value as BuilderLike).rest)
  );
}

function renderValue(value: unknown, values: unknown[]): string {
  if (isFragment(value)) return renderFragment(value, values);
  if (isBuilder(value)) {
    const items = [...value.first, ...value.rest].map((item) => renderValue(item, values));
    return `(${items.join(', ')})`;
  }
  values.push(value);
  return '?';
}

function renderFragment(fragment: FragmentLike, values: unknown[]): string {
  let text = '';
  fragment.strings.forEach((chunk, index) => {
    text += chunk;
    if (index < fragment.args.length) text += renderValue(fragment.args[index], values);
  });
  return text.replace(/\s+/g, ' ').trim();
}

function compile(rules: SmartRules): { text: string; values: unknown[] } {
  const values: unknown[] = [];
  const text = renderFragment(rulesCondition(sql, rules) as unknown as FragmentLike, values);
  return { text, values };
}

/**
 * Rules `validateRules` rejects before the compiler ever runs (wrong value
 * type for the operator, a scalar for `in`, an unknown field or operator).
 * The compiler is the last code before SQL is built, so its fallbacks for
 * those inputs are pinned here rather than left to drift silently.
 */
function raw(rules: unknown): SmartRules {
  return rules as SmartRules;
}

describe('rulesCondition: every field compiles to its track-query expression', () => {
  const cases: Array<{ field: string; rule: SmartRules; text: string; values: unknown[] }> = [
    { field: 'year', rule: { all: [{ field: 'year', op: 'eq', value: 2020 }] }, text: '(t.year = ?)', values: [2020] },
    { field: 'addedAt', rule: { all: [{ field: 'addedAt', op: 'eq', value: '2026-01-01T00:00:00.000Z' }] }, text: '(t.added_at = ?)', values: [new Date('2026-01-01T00:00:00.000Z')] },
    { field: 'genre', rule: { all: [{ field: 'genre', op: 'eq', value: 'Techno' }] }, text: '(lower(g.slug) = ?)', values: ['techno'] },
    { field: 'album', rule: { all: [{ field: 'album', op: 'eq', value: 'Test Album' }] }, text: '(al.title_key = ?)', values: ['test album'] },
    { field: 'playCount', rule: { all: [{ field: 'playCount', op: 'eq', value: 5 }] }, text: '(COALESCE(ps.play_count, 0) = ?)', values: [5] },
    { field: 'lastPlayedAt', rule: { all: [{ field: 'lastPlayedAt', op: 'eq', value: '2026-02-01T00:00:00.000Z' }] }, text: '(ps.last_played_at = ?)', values: [new Date('2026-02-01T00:00:00.000Z')] },
    { field: 'bitrateMode', rule: { all: [{ field: 'bitrateMode', op: 'eq', value: 'lossless' }] }, text: '(lower(t.bitrate_mode) = ?)', values: ['lossless'] },
    { field: 'durationMs', rule: { all: [{ field: 'durationMs', op: 'eq', value: 180000 }] }, text: '(t.duration_ms = ?)', values: [180000] },
    { field: 'codec', rule: { all: [{ field: 'codec', op: 'eq', value: 'flac' }] }, text: '(lower(t.codec) = ?)', values: ['flac'] },
    { field: 'metadataConfidence', rule: { all: [{ field: 'metadataConfidence', op: 'eq', value: 'high' }] }, text: '(lower(t.metadata_confidence) = ?)', values: ['high'] },
  ];

  for (const item of cases) {
    it(`compiles ${item.field}`, () => {
      const compiled = compile(item.rule);
      expect(compiled.text).toBe(item.text);
      expect(compiled.values).toEqual(item.values);
    });
  }

  it('normalises text values: case, surrounding space and compatibility forms fold', () => {
    const compiled = compile({ all: [{ field: 'genre', op: 'eq', value: '  ＴＥＣＨＮＯ ' }] });
    expect(compiled.text).toBe('(lower(g.slug) = ?)');
    expect(compiled.values).toEqual(['techno']);
  });

  it('keeps a hostile value a bound parameter, never SQL text', () => {
    const compiled = compile({ all: [{ field: 'genre', op: 'eq', value: "x'; DROP TABLE tracks; --" }] });
    expect(compiled.text).toBe('(lower(g.slug) = ?)');
    expect(compiled.values).toEqual(["x'; drop table tracks; --"]);
  });
});

describe('rulesCondition: comparison operators', () => {
  const operators: Array<{ op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte'; sql: string }> = [
    { op: 'eq', sql: '=' },
    { op: 'neq', sql: 'IS DISTINCT FROM' },
    { op: 'gt', sql: '>' },
    { op: 'gte', sql: '>=' },
    { op: 'lt', sql: '<' },
    { op: 'lte', sql: '<=' },
  ];

  for (const { op, sql: operator } of operators) {
    it(`compiles ${op} on a numeric field`, () => {
      const compiled = compile({ all: [{ field: 'year', op, value: 2020 }] });
      expect(compiled.text).toBe(`(t.year ${operator} ?)`);
      expect(compiled.values).toEqual([2020]);
    });
  }

  it('compiles comparisons on date fields with Date values', () => {
    const compiled = compile({
      all: [{ field: 'lastPlayedAt', op: 'lt', value: '2026-03-01T00:00:00.000Z' }],
    });
    expect(compiled.text).toBe('(ps.last_played_at < ?)');
    expect(compiled.values).toEqual([new Date('2026-03-01T00:00:00.000Z')]);
  });
});

describe('rulesCondition: in, contains and withinDays', () => {
  it('compiles `in` on a text field, normalising each value', () => {
    const compiled = compile({ all: [{ field: 'genre', op: 'in', value: ['Techno', ' AMBIENT '] }] });
    expect(compiled.text).toBe('(lower(g.slug) IN (?, ?))');
    expect(compiled.values).toEqual(['techno', 'ambient']);
  });

  it('compiles `in` on a numeric field, values untouched', () => {
    const compiled = compile({ all: [{ field: 'year', op: 'in', value: [2020, 2021] }] });
    expect(compiled.text).toBe('(t.year IN (?, ?))');
    expect(compiled.values).toEqual([2020, 2021]);
  });

  it('wraps a scalar `in` value in a one-element list (compiler fallback)', () => {
    const compiled = compile(raw({ all: [{ field: 'codec', op: 'in', value: 'FLAC' }] }));
    expect(compiled.text).toBe('(lower(t.codec) IN (?))');
    expect(compiled.values).toEqual(['flac']);
  });

  it('compiles `contains` as a bound ILIKE pattern, case preserved', () => {
    const compiled = compile({ all: [{ field: 'album', op: 'contains', value: 'Test' }] });
    expect(compiled.text).toBe('(al.title_key ILIKE ?)');
    expect(compiled.values).toEqual(['%Test%']);
  });

  it('compiles `withinDays` on both date fields as a make_interval bound', () => {
    const added = compile({ all: [{ field: 'addedAt', op: 'withinDays', value: 7 }] });
    expect(added.text).toBe('(t.added_at >= now() - make_interval(days => ?))');
    expect(added.values).toEqual([7]);

    const played = compile({ all: [{ field: 'lastPlayedAt', op: 'withinDays', value: 30 }] });
    expect(played.text).toBe('(ps.last_played_at >= now() - make_interval(days => ?))');
    expect(played.values).toEqual([30]);
  });

  it('coerces a string `withinDays` value with Number() (compiler fallback)', () => {
    const compiled = compile(raw({ all: [{ field: 'addedAt', op: 'withinDays', value: '7' }] }));
    expect(compiled.text).toBe('(t.added_at >= now() - make_interval(days => ?))');
    expect(compiled.values).toEqual([7]);
  });
});

describe('rulesCondition: artist rules compile to EXISTS over track_artists', () => {
  const exists = 'EXISTS ( SELECT 1 FROM track_artists ta2 JOIN artists a2 ON a2.id = ta2.artist_id WHERE ta2.track_id = t.id AND';

  it('compiles `contains` against the artist name, unnormalised pattern', () => {
    const compiled = compile({ all: [{ field: 'artist', op: 'contains', value: 'Test' }] });
    expect(compiled.text).toBe(`(${exists} a2.name ILIKE ? ))`);
    expect(compiled.values).toEqual(['%Test%']);
  });

  it('compiles `in` against name_key, normalising each value', () => {
    const compiled = compile({ all: [{ field: 'artist', op: 'in', value: ['Test', ' OTHER '] }] });
    expect(compiled.text).toBe(`(${exists} a2.name_key IN (?, ?) ))`);
    expect(compiled.values).toEqual(['test', 'other']);
  });

  it('compiles `eq` and `neq` against name_key', () => {
    const eq = compile({ all: [{ field: 'artist', op: 'eq', value: 'Test' }] });
    expect(eq.text).toBe(`(${exists} a2.name_key = ? ))`);
    expect(eq.values).toEqual(['test']);

    const neq = compile({ all: [{ field: 'artist', op: 'neq', value: 'Test' }] });
    expect(neq.text).toBe(`(${exists} a2.name_key <> ? ))`);
    expect(neq.values).toEqual(['test']);
  });

  it('falls back to an equality EXISTS for any other artist operator (compiler fallback)', () => {
    const gt = compile(raw({ all: [{ field: 'artist', op: 'gt', value: 'Test' }] }));
    expect(gt.text).toBe(`(${exists} a2.name_key = ? ))`);
    expect(gt.values).toEqual(['test']);
  });

  it('falls back likewise for a scalar `in` value (compiler fallback)', () => {
    const compiled = compile(raw({ all: [{ field: 'artist', op: 'in', value: 'Test' }] }));
    expect(compiled.text).toBe(`(${exists} a2.name_key = ? ))`);
    expect(compiled.values).toEqual(['test']);
  });
});

describe('rulesCondition: combining rules', () => {
  it('wraps a single `all` rule without a join operator', () => {
    const compiled = compile({ all: [{ field: 'year', op: 'gte', value: 2020 }] });
    expect(compiled.text).toBe('(t.year >= ?)');
    expect(compiled.values).toEqual([2020]);
  });

  it('joins multiple `all` rules with AND', () => {
    const compiled = compile({
      all: [
        { field: 'year', op: 'gte', value: 2020 },
        { field: 'genre', op: 'eq', value: 'techno' },
        { field: 'playCount', op: 'gt', value: 0 },
      ],
    });
    expect(compiled.text).toBe('(t.year >= ? AND lower(g.slug) = ? AND COALESCE(ps.play_count, 0) > ?)');
    expect(compiled.values).toEqual([2020, 'techno', 0]);
  });

  it('joins multiple `any` rules with OR', () => {
    const compiled = compile({
      any: [
        { field: 'year', op: 'gte', value: 2020 },
        { field: 'genre', op: 'eq', value: 'techno' },
      ],
    });
    expect(compiled.text).toBe('(t.year >= ? OR lower(g.slug) = ?)');
    expect(compiled.values).toEqual([2020, 'techno']);
  });

  it('wraps a single `any` rule without a join operator', () => {
    const compiled = compile({ any: [{ field: 'codec', op: 'eq', value: 'mp3' }] });
    expect(compiled.text).toBe('(lower(t.codec) = ?)');
    expect(compiled.values).toEqual(['mp3']);
  });

  it('compiles an empty rule list to a true condition (compiler fallback)', () => {
    // `smartRulesSchema` requires at least one rule; an empty list reaching
    // the compiler joins zero fragments, which is `true`.
    expect(compile(raw({ all: [] }))).toEqual({ text: '(true)', values: [] });
    expect(compile(raw({ any: [] }))).toEqual({ text: '(true)', values: [] });
  });
});

describe('rulesCondition: defensive value and operator fallbacks', () => {
  it('maps boolean values to 1 and 0 on numeric fields (compiler fallback)', () => {
    const yes = compile(raw({ all: [{ field: 'year', op: 'eq', value: true }] }));
    expect(yes.text).toBe('(t.year = ?)');
    expect(yes.values).toEqual([1]);

    const no = compile(raw({ all: [{ field: 'year', op: 'eq', value: false }] }));
    expect(no.text).toBe('(t.year = ?)');
    expect(no.values).toEqual([0]);
  });

  it('compiles an unknown operator to a true condition (compiler fallback)', () => {
    const compiled = compile(raw({ all: [{ field: 'year', op: 'between', value: 2020 }] }));
    expect(compiled.text).toBe('(true)');
    expect(compiled.values).toEqual([]);
  });

  it('binds an unknown field as a parameter in the exhaustive default (compiler fallback)', () => {
    const compiled = compile(raw({ all: [{ field: 'bogus', op: 'eq', value: 'x' }] }));
    expect(compiled.text).toBe('(? = ?)');
    expect(compiled.values).toEqual(['bogus', 'x']);
  });
});

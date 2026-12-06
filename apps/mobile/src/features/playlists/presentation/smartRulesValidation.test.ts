/**
 * AC-27: the rule vocabulary is closed, and a pair the contract does not allow is refused
 * **before** any request is made — never sent, never silently empty.
 *
 * Ported from `smart_rule_validation_test.dart`, against the same `smartRules.ts` the screens use.
 */

import { SMART_RULE_FIELDS, SMART_RULE_OPS } from '@/api/smartRule';
import type { ApiFailure } from '@/core/errors/apiFailure';

import {
  changeDraft,
  draftFromRule,
  groupFromDrafts,
  opsFor,
  parseRule,
  ruleFields,
  ruleGroupToJson,
  validateRule,
} from '../domain/smartRules';
import { FakePlaylistsRepository } from '../data/testFixtures';
import { SmartRulesEditor } from './smartRulesEditor';

describe('the closed vocabulary', () => {
  it('lists every contract field exactly once, with its own operators', () => {
    expect(ruleFields.map((spec) => spec.field).sort()).toEqual([...SMART_RULE_FIELDS].sort());
    for (const spec of ruleFields) {
      expect(spec.ops.length).toBeGreaterThan(0);
      for (const op of spec.ops) {
        expect(SMART_RULE_OPS).toContain(op);
      }
    }
  });

  it('refuses an operator outside the field type', () => {
    // `withinDays` is a day count on a date, not a genre comparison.
    expect(validateRule({ field: 'genre', op: 'withinDays', value: '30' })).toBe(
      'That operator does not fit this field.',
    );
    // `contains` is substring matching on text, not on a number.
    expect(validateRule({ field: 'year', op: 'contains', value: '199' })).toBe(
      'That operator does not fit this field.',
    );
    // The form does not even offer these pairs.
    expect(opsFor('year')).not.toContain('contains');
    expect(opsFor('genre')).not.toContain('withinDays');
  });

  it('types operands by the contract', () => {
    expect(validateRule({ field: 'year', op: 'gte', value: 'nineteen' })).toBe(
      'Enter a whole number.',
    );
    expect(validateRule({ field: 'addedAt', op: 'withinDays', value: '0' })).toBe(
      'Enter a number of days.',
    );
    expect(validateRule({ field: 'addedAt', op: 'gt', value: 'last year' })).toBe(
      'Enter a date as 2026-01-31.',
    );
    expect(validateRule({ field: 'bitrateMode', op: 'eq', value: 'flac' })).toBe(
      'Choose lossless or lossy.',
    );
    expect(validateRule({ field: 'genre', op: 'eq', value: '  ' })).toBe('Enter a value.');
    expect(validateRule({ field: 'genre', op: 'eq', value: 'techno' })).toBeNull();
    expect(validateRule({ field: 'year', op: 'gte', value: '2010' })).toBeNull();
  });

  it('serialises a valid rule exactly as the contract declares it', () => {
    expect(parseRule({ field: 'addedAt', op: 'withinDays', value: '30' })).toEqual({
      field: 'addedAt',
      op: 'withinDays',
      value: 30,
    });

    const genre = parseRule({ field: 'genre', op: 'eq', value: 'techno' });
    expect(genre?.field).toBe('genre');
    expect(genre?.value).toBe('techno');

    const inList = parseRule({ field: 'year', op: 'in', value: '1999, 2000' });
    expect(inList?.op).toBe('in');
    expect(inList?.value).toEqual([1999, 2000]);
  });

  it('emits exactly one of all/any, with the chosen mode', () => {
    const built = groupFromDrafts('any', [
      { field: 'year', op: 'gte', value: '1990' },
      { field: 'genre', op: 'eq', value: 'techno' },
    ]);
    expect(built.error).toBeNull();
    if (!built.group) throw new Error('expected a group');
    const wire = ruleGroupToJson(built.group);
    expect(Object.keys(wire)).toEqual(['any']);
    if (!('any' in wire)) throw new Error('expected the any variant');
    expect(wire.any).toHaveLength(2);

    const all = groupFromDrafts('all', [{ field: 'year', op: 'gte', value: '1990' }]);
    if (!all.group) throw new Error('expected a group');
    expect(Object.keys(ruleGroupToJson(all.group))).toEqual(['all']);
  });

  it('keeps a still-valid operator on a field change and clears the operand', () => {
    const draft = { field: 'year' as const, op: 'gte' as const, value: '2010' };

    // `gte` means something on an instant too, so it survives the field change.
    const instant = changeDraft(draft, { field: 'addedAt' });
    expect(instant.op).toBe('gte');
    expect(instant.value).toBe('');

    // `gte` is not a text operator: the form falls back to the field's first one.
    const text = changeDraft(draft, { field: 'genre' });
    expect(text.op).toBe('eq');
    expect(text.value).toBe('');

    // Changing only the operand keeps both the field and the operator.
    const value = changeDraft(draft, { value: '1999' });
    expect(value).toEqual({ field: 'year', op: 'gte', value: '1999' });
  });

  it('round-trips a saved rule back into a draft', () => {
    const draft = draftFromRule({ field: 'bitrateMode', op: 'eq', value: 'lossless' });
    expect(draft.field).toBe('bitrateMode');
    expect(draft.value).toBe('lossless');
    expect(validateRule(draft)).toBeNull();
  });
});

describe('saving the form', () => {
  let repository: FakePlaylistsRepository;
  let failures: ApiFailure[];
  let changed: string[];
  let editor: SmartRulesEditor;

  beforeEach(() => {
    repository = new FakePlaylistsRepository();
    failures = [];
    changed = [];
    editor = new SmartRulesEditor({
      repository,
      onFailure: (failure) => failures.push(failure),
      onChanged: (id) => changed.push(id),
    });
  });

  it('refuses an invalid field/op pair without a request', async () => {
    const result = await editor.save({
      name: 'Late night',
      match: 'all',
      drafts: [{ field: 'genre', op: 'withinDays', value: '30' }],
    });

    expect(result.playlist).toBeNull();
    expect(result.error).toBe('That operator does not fit this field.');
    expect(repository.createdSmart).toHaveLength(0);
    expect(repository.updatedRules).toHaveLength(0);
    expect(failures).toHaveLength(0);
  });

  it('refuses an empty rule list locally', async () => {
    const result = await editor.save({ name: 'Late night', match: 'all', drafts: [] });

    expect(result.error).toBe('Add at least one rule.');
    expect(repository.createdSmart).toHaveLength(0);
  });

  it('refuses a nameless new playlist locally', async () => {
    const result = await editor.save({
      name: '   ',
      match: 'all',
      drafts: [{ field: 'year', op: 'eq', value: '2000' }],
    });

    expect(result.error).toBe('Enter a name.');
    expect(repository.createdSmart).toHaveLength(0);
  });

  it('sends a valid group once and tells the caches', async () => {
    const result = await editor.save({
      name: '90s techno',
      match: 'all',
      drafts: [
        { field: 'year', op: 'gte', value: '2010' },
        { field: 'genre', op: 'eq', value: 'techno' },
      ],
    });

    expect(result.playlist).not.toBeNull();
    expect(repository.createdSmart).toHaveLength(1);
    expect(repository.createdSmart[0]?.match).toBe('all');
    expect(repository.createdSmart[0]?.rules).toHaveLength(2);
    expect(changed).toEqual(['smart-created']);
    // The server evaluated the rules on write: the count is the server's, not a client guess.
    expect(result.playlist?.itemCount).toBe(7);
  });

  it('PATCHes existing rules instead of creating a playlist', async () => {
    const result = await editor.save({
      playlistId: 'p1',
      match: 'any',
      drafts: [{ field: 'playCount', op: 'eq', value: '0' }],
    });

    expect(result.playlist).not.toBeNull();
    expect(repository.updatedRules).toHaveLength(1);
    expect(repository.createdSmart).toHaveLength(0);
    expect(repository.updatedRules[0]?.match).toBe('any');
  });
});

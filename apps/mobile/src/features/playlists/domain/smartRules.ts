import {
  SMART_RULE_OPS,
  smartRuleToJson,
  type RuleGroup,
  type RuleMatch,
  type SmartRule,
  type SmartRuleField,
  type SmartRuleOp,
  ruleGroupToJson,
} from '@/api/smartRule';

/** Shape of a rule's operand, which decides the input and the parse. */
export type RuleOperandKind = 'text' | 'integer' | 'instant' | 'choice';

export type RuleFieldSpec = {
  field: SmartRuleField;
  /** One or two words, for the field picker. */
  label: string;
  kind: RuleOperandKind;
  ops: readonly SmartRuleOp[];
  /** Closed values for `choice`. */
  choices?: readonly string[];
};

const numericOps = ['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte'] as const;
const rangeOps = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte'] as const;
const instantOps = ['withinDays', 'gt', 'gte', 'lt', 'lte'] as const;
const textOps = ['eq', 'neq', 'in', 'contains'] as const;
const closedOps = ['eq', 'neq', 'in'] as const;

/**
 * Every field of the contract, in the order the picker shows them.
 *
 * The operator set is the contract's enum narrowed to what the field's type can mean:
 * `contains` on a number is not a rule, and `withinDays` on a genre is not a rule either
 * (ADR-0006).
 */
export const ruleFields: readonly RuleFieldSpec[] = [
  { field: 'year', label: 'Year', kind: 'integer', ops: numericOps },
  { field: 'playCount', label: 'Plays', kind: 'integer', ops: numericOps },
  { field: 'durationMs', label: 'Duration', kind: 'integer', ops: rangeOps },
  { field: 'addedAt', label: 'Added', kind: 'instant', ops: instantOps },
  { field: 'lastPlayedAt', label: 'Last played', kind: 'instant', ops: instantOps },
  { field: 'genre', label: 'Genre', kind: 'text', ops: textOps },
  { field: 'artist', label: 'Artist', kind: 'text', ops: textOps },
  { field: 'album', label: 'Album', kind: 'text', ops: textOps },
  { field: 'codec', label: 'Codec', kind: 'text', ops: closedOps },
  {
    field: 'bitrateMode',
    label: 'Bitrate',
    kind: 'choice',
    choices: ['lossless', 'lossy'],
    ops: closedOps,
  },
  {
    field: 'metadataConfidence',
    label: 'Confidence',
    kind: 'choice',
    choices: ['low', 'medium', 'high'],
    ops: closedOps,
  },
] as const;

export function specFor(field: SmartRuleField): RuleFieldSpec {
  const spec = ruleFields.find((entry) => entry.field === field);
  if (!spec) throw new Error(`No spec for smart-rule field ${field}`);
  return spec;
}

/** Operators valid for a field, in the order the picker shows them. */
export function opsFor(field: SmartRuleField): SmartRuleOp[] {
  const allowed = specFor(field).ops;
  return SMART_RULE_OPS.filter((op) => allowed.includes(op));
}

/** The operand shape of one `(field, op)` pair. `withinDays` is always a day count. */
export function kindFor(field: SmartRuleField, op: SmartRuleOp): RuleOperandKind {
  if (op === 'withinDays') return 'integer';
  return specFor(field).kind;
}

export type SmartRuleDraft = {
  field: SmartRuleField;
  op: SmartRuleOp;
  /** Raw operand text, comma separated for `in`. */
  value: string;
};

/** A draft for a field with its first operator and a start value that is already valid. */
export function initialDraft(field: SmartRuleField = 'year'): SmartRuleDraft {
  const spec = specFor(field);
  const op = opsFor(field)[0] ?? 'eq';
  const kind = kindFor(field, op);
  const value =
    kind === 'integer'
      ? op === 'withinDays'
        ? '30'
        : '2000'
      : kind === 'instant'
        ? '2020-01-01'
        : kind === 'choice'
          ? (spec.choices?.[0] ?? '')
          : '';
  return { field, op, value };
}

/** Builds a draft from an already-valid rule. */
export function draftFromRule(rule: SmartRule): SmartRuleDraft {
  const value = Array.isArray(rule.value)
    ? rule.value.map(String).join(', ')
    : String(rule.value);
  return { field: rule.field, op: rule.op, value };
}

/**
 * Changes a draft's field/op, keeping the operator when it still applies and falling back to
 * the field's first one when it does not. Changing the field clears the operand.
 */
export function changeDraft(
  draft: SmartRuleDraft,
  change: { field?: SmartRuleField; op?: SmartRuleOp; value?: string },
): SmartRuleDraft {
  const field = change.field ?? draft.field;
  const ops = opsFor(field);
  const op = change.op ?? (ops.includes(draft.op) ? draft.op : (ops[0] ?? 'eq'));
  return {
    field,
    op,
    value: change.value ?? (change.field === undefined ? draft.value : ''),
  };
}

function split(raw: string): string[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function validateScalar(field: SmartRuleField, op: SmartRuleOp, raw: string): string | null {
  const spec = specFor(field);
  switch (kindFor(field, op)) {
    case 'integer':
      return /^-?\d+$/.test(raw) ? null : 'Enter a whole number.';
    case 'instant':
      return Number.isNaN(Date.parse(raw)) ? 'Enter a date as 2026-01-31.' : null;
    case 'choice':
      return spec.choices?.includes(raw.toLowerCase())
        ? null
        : `Choose ${(spec.choices ?? []).join(' or ')}.`;
    case 'text':
      return raw ? null : 'Enter a value.';
  }
}

/**
 * Validates one rule against the contract's closed vocabulary. Returns null when the rule may
 * be sent, or a one-line message. A rejected rule never becomes a request (AC-27).
 */
export function validateRule(draft: SmartRuleDraft): string | null {
  const { field, op, value } = draft;
  const spec = specFor(field);
  if (!spec.ops.includes(op)) return 'That operator does not fit this field.';
  // Every field has at least one operator, so `op` is a member of `spec.ops` from here on.
  const raw = value.trim();
  if (!raw) return 'Enter a value.';
  if (op === 'in') {
    const parts = split(raw);
    if (parts.length === 0) return 'Enter at least one value.';
    for (const part of parts) {
      const problem = validateScalar(field, op, part);
      if (problem) return problem;
    }
    return null;
  }
  if (op === 'withinDays') {
    const days = Number(raw);
    return Number.isInteger(days) && days >= 1 ? null : 'Enter a number of days.';
  }
  if (op === 'contains') {
    return spec.kind === 'text' ? null : 'That operator does not fit this field.';
  }
  return validateScalar(field, op, raw);
}

function rawValue(field: SmartRuleField, op: SmartRuleOp, raw: string): string | number {
  switch (kindFor(field, op)) {
    case 'integer':
      return Number.parseInt(raw, 10);
    case 'instant':
      return new Date(raw).toISOString();
    case 'choice':
      return raw.toLowerCase();
    case 'text':
      return raw;
  }
}

/** Parses a validated draft, or returns null when it is not valid. */
export function parseRule(draft: SmartRuleDraft): SmartRule | null {
  if (validateRule(draft) !== null) return null;
  const raw = draft.value.trim();
  if (draft.op === 'in') {
    return {
      field: draft.field,
      op: draft.op,
      value: split(raw).map((part) => rawValue(draft.field, draft.op, part)),
    };
  }
  return {
    field: draft.field,
    op: draft.op,
    value: rawValue(draft.field, draft.op, raw),
  };
}

export function validateGroup(group: RuleGroup): string | null {
  if (group.rules.length === 0) return 'Add at least one rule.';
  for (const rule of group.rules) {
    const problem = validateRule(draftFromRule(rule));
    if (problem) return problem;
  }
  return null;
}

/**
 * Assembles the form into a rule tree, or explains why it cannot. A draft whose `(field, op)`
 * pair or operand type the contract does not allow produces an error and no group — the gate
 * AC-27 asks for on the client side, before any request.
 */
export function groupFromDrafts(
  match: RuleMatch,
  drafts: readonly SmartRuleDraft[],
): { group: RuleGroup | null; error: string | null } {
  if (drafts.length === 0) return { group: null, error: 'Add at least one rule.' };
  const rules: SmartRule[] = [];
  for (const draft of drafts) {
    const rule = parseRule(draft);
    if (!rule) return { group: null, error: validateRule(draft) ?? 'That rule is not valid.' };
    rules.push(rule);
  }
  return { group: { match, rules }, error: null };
}

/** One-line summary of a saved rule, for the read-only view above the list. */
export function summarizeGroup(group: RuleGroup): string {
  return `${group.match === 'all' ? 'MATCH ALL' : 'MATCH ANY'}`;
}

export { ruleGroupToJson, smartRuleToJson };

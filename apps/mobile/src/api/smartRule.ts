/**
 * Hand-written codec for `SmartRule` (`docs/api/openapi.yaml`, `components.schemas.SmartRule`).
 *
 * The contract models the operand as `string | number | boolean | array of string|number`. That
 * union has no single generated TypeScript type that is safe to *write*, so the wire shape is
 * decoded and validated here — the same choice ADR-0014 makes for request bodies and the Flutter
 * client made with `swagger_parser` type mappings.
 *
 * This is contract code, not a second source of truth: both enums are closed and come from the
 * document.
 */

export const SMART_RULE_FIELDS = [
  'year',
  'addedAt',
  'genre',
  'artist',
  'album',
  'playCount',
  'lastPlayedAt',
  'bitrateMode',
  'durationMs',
  'codec',
  'metadataConfidence',
] as const;

export type SmartRuleField = (typeof SMART_RULE_FIELDS)[number];

export const SMART_RULE_OPS = [
  'eq',
  'neq',
  'in',
  'gt',
  'gte',
  'lt',
  'lte',
  'withinDays',
  'contains',
] as const;

export type SmartRuleOp = (typeof SMART_RULE_OPS)[number];

export type SmartRuleValue = string | number | boolean | (string | number)[];

export type SmartRule = {
  field: SmartRuleField;
  op: SmartRuleOp;
  value: SmartRuleValue;
};

export type RuleMatch = 'all' | 'any';

export type RuleGroup = {
  match: RuleMatch;
  rules: SmartRule[];
};

/** Wire shape of a rule tree: exactly one of `all` / `any`. */
export type RuleGroupJson = { all: SmartRuleJson[] } | { any: SmartRuleJson[] };
export type SmartRuleJson = { field: string; op: string; value: unknown };

export class SmartRuleFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SmartRuleFormatError';
  }
}

export function isSmartRuleField(value: unknown): value is SmartRuleField {
  return typeof value === 'string' && (SMART_RULE_FIELDS as readonly string[]).includes(value);
}

export function isSmartRuleOp(value: unknown): value is SmartRuleOp {
  return typeof value === 'string' && (SMART_RULE_OPS as readonly string[]).includes(value);
}

/** Decodes an operand from its wire form. Throws on a shape the contract cannot produce. */
export function operandFromJson(json: unknown): SmartRuleValue {
  if (typeof json === 'boolean' || typeof json === 'string') return json;
  if (typeof json === 'number') return json;
  if (Array.isArray(json)) {
    const values: (string | number)[] = [];
    for (const entry of json) {
      if (typeof entry === 'string' || typeof entry === 'number') values.push(entry);
      else throw new SmartRuleFormatError(`Unsupported smart-rule operand: ${typeof entry}`);
    }
    return values;
  }
  throw new SmartRuleFormatError(`Unsupported smart-rule operand: ${typeof json}`);
}

export function smartRuleFromJson(json: unknown): SmartRule {
  if (!json || typeof json !== 'object') {
    throw new SmartRuleFormatError('A smart rule must be an object.');
  }
  const { field, op, value } = json as { field?: unknown; op?: unknown; value?: unknown };
  if (!isSmartRuleField(field)) {
    throw new SmartRuleFormatError(`Unknown smart-rule field: ${String(field)}`);
  }
  if (!isSmartRuleOp(op)) {
    throw new SmartRuleFormatError(`Unknown smart-rule operator: ${String(op)}`);
  }
  return { field, op, value: operandFromJson(value) };
}

export function smartRuleToJson(rule: SmartRule): SmartRuleJson {
  return { field: rule.field, op: rule.op, value: rule.value };
}

export function ruleGroupFromJson(json: unknown): RuleGroup {
  if (!json || typeof json !== 'object') throw new SmartRuleFormatError('A rule group must be an object.');
  const record = json as { all?: unknown; any?: unknown };
  if (Array.isArray(record.all)) {
    return { match: 'all', rules: record.all.map(smartRuleFromJson) };
  }
  if (Array.isArray(record.any)) {
    return { match: 'any', rules: record.any.map(smartRuleFromJson) };
  }
  throw new SmartRuleFormatError('A rule group carries exactly one of all/any.');
}

/** Serialises a tree with exactly one of `all` / `any`, as the contract requires. */
export function ruleGroupToJson(group: RuleGroup): RuleGroupJson {
  const rules = group.rules.map(smartRuleToJson);
  return group.match === 'all' ? { all: rules } : { any: rules };
}

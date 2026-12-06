/**
 * How a rule reads, as opposed to how it is spelled on the wire.
 *
 * The same closed vocabulary the server evaluated is what the summary prints (ADR-0006): nothing
 * is paraphrased, so the explanation of "why is this track here" cannot drift from the rules.
 */

import type { RuleMatch, SmartRule, SmartRuleOp, SmartRuleValue } from '@/api/smartRule';
import { specFor } from '../../domain/smartRules';

export function opSymbol(op: SmartRuleOp): string {
  switch (op) {
    case 'eq':
      return '=';
    case 'neq':
      return '≠';
    case 'gt':
      return '>';
    case 'gte':
      return '≥';
    case 'lt':
      return '<';
    case 'lte':
      return '≤';
    case 'withinDays':
      return 'within';
    case 'contains':
      return 'contains';
    case 'in':
      return 'in';
  }
}

/** `Match all`, `Match any`: the chips, and the words a person says. */
export function matchModeLabel(match: RuleMatch): string {
  return match === 'all' ? 'Match all' : 'Match any';
}

/** The left half of a rule line: `Added within`. */
export function ruleFieldLine(rule: SmartRule): string {
  return `${specFor(rule.field).label} ${opSymbol(rule.op)}`;
}

/** The right half: the operand as data, comma separated for `in`. */
export function ruleOperand(value: SmartRuleValue): string {
  return Array.isArray(value) ? value.join(', ') : String(value);
}

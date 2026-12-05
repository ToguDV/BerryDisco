import type { ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import {
  BITRATE_MODES,
  CODECS,
  METADATA_CONFIDENCES,
  type SmartRule,
  type SmartRuleField,
  type SmartRuleOp,
  type SmartRules,
} from '@berrydisco/contracts';
import { IconButton } from './ui';

interface EditableRule {
  field: SmartRuleField;
  op: SmartRuleOp;
  value: string;
}

const FIELDS: Array<{ value: SmartRuleField; label: string }> = [
  { value: 'year', label: 'Year' },
  { value: 'genre', label: 'Genre' },
  { value: 'artist', label: 'Artist' },
  { value: 'album', label: 'Album' },
  { value: 'playCount', label: 'Play count' },
  { value: 'lastPlayedAt', label: 'Last played' },
  { value: 'addedAt', label: 'Added' },
  { value: 'bitrateMode', label: 'Bitrate mode' },
  { value: 'durationMs', label: 'Duration' },
  { value: 'codec', label: 'Codec' },
  { value: 'metadataConfidence', label: 'Confidence' },
];

const TEXT_FIELDS = new Set<SmartRuleField>(['genre', 'artist', 'album']);
const ENUM_FIELDS = new Set<SmartRuleField>(['bitrateMode', 'metadataConfidence', 'codec']);
const NUMBER_FIELDS = new Set<SmartRuleField>(['year', 'playCount', 'durationMs']);
const DATE_FIELDS = new Set<SmartRuleField>(['addedAt', 'lastPlayedAt']);

const OPS: Array<{ value: SmartRuleOp; label: string }> = [
  { value: 'eq', label: 'is' },
  { value: 'neq', label: 'is not' },
  { value: 'in', label: 'is one of' },
  { value: 'gt', label: 'after' },
  { value: 'gte', label: 'at least' },
  { value: 'lt', label: 'before' },
  { value: 'lte', label: 'at most' },
  { value: 'withinDays', label: 'within days' },
  { value: 'contains', label: 'contains' },
];

function opsFor(field: SmartRuleField): SmartRuleOp[] {
  if (DATE_FIELDS.has(field)) return ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'withinDays'];
  if (NUMBER_FIELDS.has(field)) return ['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte'];
  if (TEXT_FIELDS.has(field)) return ['eq', 'neq', 'in', 'contains'];
  return ['eq', 'neq', 'in'];
}

function defaultValue(field: SmartRuleField): string {
  if (field === 'bitrateMode') return 'lossless';
  if (field === 'metadataConfidence') return 'low';
  if (field === 'codec') return 'flac';
  return '';
}

function localDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toEditable(rules: SmartRules): EditableRule[] {
  const list = 'all' in rules ? rules.all : rules.any;
  return list.map((rule) => ({
    field: rule.field,
    op: rule.op,
    value: Array.isArray(rule.value)
      ? rule.value.join(', ')
      : DATE_FIELDS.has(rule.field) && rule.op !== 'withinDays'
        ? localDateTime(String(rule.value))
        : String(rule.value),
  }));
}

export function serializeRules(rules: EditableRule[], mode: 'all' | 'any'): SmartRules {
  if (rules.length === 0) throw new Error('validation_failed');
  const serialized: SmartRule[] = rules.map((rule) => serializeRule(rule));
  return mode === 'all' ? { all: serialized } : { any: serialized };
}

function serializeRule(rule: EditableRule): SmartRule {
  const raw = rule.value.trim();
  if (!raw) throw new Error('validation_failed');
  if (NUMBER_FIELDS.has(rule.field)) {
    if (rule.op === 'in') {
      const values = raw.split(',').map((part) => Number(part.trim()));
      if (values.some((value) => !Number.isFinite(value))) throw new Error('validation_failed');
      return { field: rule.field, op: rule.op, value: values };
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error('validation_failed');
    return { field: rule.field, op: rule.op, value };
  }
  if (DATE_FIELDS.has(rule.field)) {
    if (rule.op === 'withinDays') {
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 0) throw new Error('validation_failed');
      return { field: rule.field, op: rule.op, value };
    }
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) throw new Error('validation_failed');
    return { field: rule.field, op: rule.op, value: date.toISOString() };
  }
  if (rule.op === 'in') {
    const values = raw.split(',').map((part) => part.trim()).filter(Boolean);
    if (values.length === 0) throw new Error('validation_failed');
    return { field: rule.field, op: rule.op, value: values };
  }
  if (rule.field === 'bitrateMode' && !BITRATE_MODES.includes(raw as (typeof BITRATE_MODES)[number])) {
    throw new Error('validation_failed');
  }
  if (
    rule.field === 'metadataConfidence' &&
    !METADATA_CONFIDENCES.includes(raw as (typeof METADATA_CONFIDENCES)[number])
  ) {
    throw new Error('validation_failed');
  }
  if (rule.field === 'codec' && !CODECS.includes(raw as (typeof CODECS)[number])) {
    throw new Error('validation_failed');
  }
  return { field: rule.field, op: rule.op, value: raw };
}

export function RuleEditor({
  value,
  mode,
  onChange,
}: {
  value: EditableRule[];
  mode: 'all' | 'any';
  onChange: (rules: EditableRule[], mode: 'all' | 'any') => void;
}): ReactNode {
  const update = (index: number, next: EditableRule): void => {
    onChange(value.map((rule, position) => (position === index ? next : rule)), mode);
  };

  return (
    <div className="rule-editor">
      <div className="rule-mode">
        <label className="field">
          <span className="field-label">Match</span>
          <select
            value={mode}
            onChange={(event) => onChange(value, event.target.value === 'any' ? 'any' : 'all')}
          >
            <option value="all">All rules</option>
            <option value="any">Any rule</option>
          </select>
        </label>
      </div>
      {value.map((rule, index) => {
        const ops = opsFor(rule.field);
        return (
          <div className="rule-row" key={index}>
            <select
              aria-label="Rule field"
              value={rule.field}
              onChange={(event) => {
                const field = event.target.value as SmartRuleField;
                update(index, { field, op: opsFor(field)[0] ?? 'eq', value: defaultValue(field) });
              }}
            >
              {FIELDS.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Rule operator"
              value={rule.op}
              onChange={(event) => {
                const op = event.target.value as SmartRuleOp;
                update(index, { ...rule, op });
              }}
            >
              {ops.map((op) => (
                <option key={op} value={op}>
                  {OPS.find((candidate) => candidate.value === op)?.label ?? op}
                </option>
              ))}
            </select>
            {ENUM_FIELDS.has(rule.field) && rule.op !== 'in' ? (
              <select
                aria-label="Rule value"
                value={rule.value}
                onChange={(event) => update(index, { ...rule, value: event.target.value })}
              >
                {rule.field === 'bitrateMode'
                  ? BITRATE_MODES.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))
                  : null}
                {rule.field === 'metadataConfidence'
                  ? METADATA_CONFIDENCES.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))
                  : null}
                {rule.field === 'codec'
                  ? CODECS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))
                  : null}
              </select>
            ) : DATE_FIELDS.has(rule.field) && rule.op !== 'withinDays' ? (
              <input
                aria-label="Rule value"
                type="datetime-local"
                value={rule.value}
                onChange={(event) => update(index, { ...rule, value: event.target.value })}
              />
            ) : (
              <input
                aria-label="Rule value"
                type={rule.op !== 'in' && (NUMBER_FIELDS.has(rule.field) || rule.op === 'withinDays') ? 'number' : 'text'}
                inputMode={rule.op !== 'in' && (NUMBER_FIELDS.has(rule.field) || rule.op === 'withinDays') ? 'numeric' : undefined}
                value={rule.value}
                onChange={(event) => update(index, { ...rule, value: event.target.value })}
              />
            )}
            <IconButton
              label="Remove rule"
              size="sm"
              onClick={() => onChange(value.filter((_, position) => position !== index), mode)}
            >
              <X className="icon-sm" aria-hidden />
            </IconButton>
          </div>
        );
      })}
      <button
        type="button"
        className="nav-item nav-add rule-add"
        onClick={() =>
          onChange(
            [...value, { field: 'year', op: 'gte', value: '1990' }],
            mode,
          )
        }
      >
        <span className="nav-icon" aria-hidden>
          <Plus className="icon" />
        </span>
        <span className="nav-label">Add rule</span>
      </button>
    </div>
  );
}

export function rulesToEditable(rules: SmartRules | null | undefined): EditableRule[] {
  if (!rules) return [{ field: 'year', op: 'gte', value: '1990' }];
  return toEditable(rules);
}

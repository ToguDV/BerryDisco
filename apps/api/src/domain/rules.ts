import type { SmartRule, SmartRules } from '@berrydisco/contracts';
import type { Sql, SqlFragment } from '@berrydisco/db';
import { joinFragments } from '../lib/sql.js';

type Fragment = SqlFragment;

function textValue(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US').trim();
}

// `artist` is excluded here, not just handled elsewhere: `singleCondition`
// routes it to `artistCondition` before calling this, so a case for it would
// be unreachable (the map ADR-0010 branch gate reads has no way to say so).
function expression(sql: Sql, field: Exclude<SmartRule['field'], 'artist'>): Fragment {
  switch (field) {
    case 'year':
      return sql`t.year`;
    case 'addedAt':
      return sql`t.added_at`;
    case 'genre':
      return sql`lower(g.slug)`;
    case 'album':
      return sql`al.title_key`;
    case 'playCount':
      return sql`COALESCE(ps.play_count, 0)`;
    case 'lastPlayedAt':
      return sql`ps.last_played_at`;
    case 'bitrateMode':
      return sql`lower(t.bitrate_mode)`;
    case 'durationMs':
      return sql`t.duration_ms`;
    case 'codec':
      return sql`lower(t.codec)`;
    case 'metadataConfidence':
      return sql`lower(t.metadata_confidence)`;
    default: {
      const exhaustive: never = field;
      return sql`${exhaustive}`;
    }
  }
}

function artistCondition(sql: Sql, rule: SmartRule): Fragment {
  const needle = String(rule.value);
  if (rule.op === 'contains') {
    return sql`EXISTS (
      SELECT 1 FROM track_artists ta2 JOIN artists a2 ON a2.id = ta2.artist_id
      WHERE ta2.track_id = t.id AND a2.name ILIKE ${`%${needle}%`}
    )`;
  }
  if (rule.op === 'in' && Array.isArray(rule.value)) {
    const keys = rule.value.map((value) => textValue(String(value)));
    return sql`EXISTS (
      SELECT 1 FROM track_artists ta2 JOIN artists a2 ON a2.id = ta2.artist_id
      WHERE ta2.track_id = t.id AND a2.name_key IN ${sql(keys)}
    )`;
  }
  if (rule.op === 'eq' || rule.op === 'neq') {
    const op = rule.op === 'eq' ? sql`=` : sql`<>`;
    return sql`EXISTS (
      SELECT 1 FROM track_artists ta2 JOIN artists a2 ON a2.id = ta2.artist_id
      WHERE ta2.track_id = t.id AND a2.name_key ${op} ${textValue(needle)}
    )`;
  }
  return sql`EXISTS (
    SELECT 1 FROM track_artists ta2 JOIN artists a2 ON a2.id = ta2.artist_id
    WHERE ta2.track_id = t.id AND a2.name_key = ${textValue(needle)}
  )`;
}

function singleCondition(sql: Sql, rule: SmartRule): Fragment {
  if (rule.field === 'artist') return artistCondition(sql, rule);

  const expr = expression(sql, rule.field);
  const isText =
    rule.field === 'genre' ||
    rule.field === 'album' ||
    rule.field === 'bitrateMode' ||
    rule.field === 'codec' ||
    rule.field === 'metadataConfidence';
  const isDate = rule.field === 'addedAt' || rule.field === 'lastPlayedAt';

  if (rule.op === 'withinDays') {
    const days = Number(rule.value);
    return sql`${expr} >= now() - make_interval(days => ${days})`;
  }

  if (rule.op === 'in') {
    const values = Array.isArray(rule.value) ? rule.value : [rule.value];
    const typed = isText ? values.map((value) => textValue(String(value))) : values;
    return sql`${expr} IN ${sql(typed)}`;
  }

  if (rule.op === 'contains') {
    return sql`${expr} ILIKE ${`%${String(rule.value)}%`}`;
  }

  let value: unknown = rule.value;
  if (isText) value = textValue(String(value));
  else if (isDate) value = new Date(String(value));
  else if (typeof value === 'boolean') value = value ? 1 : 0;

  switch (rule.op) {
    case 'eq':
      return sql`${expr} = ${value as string | number | Date}`;
    case 'neq':
      return sql`${expr} IS DISTINCT FROM ${value as string | number | Date}`;
    case 'gt':
      return sql`${expr} > ${value as string | number | Date}`;
    case 'gte':
      return sql`${expr} >= ${value as string | number | Date}`;
    case 'lt':
      return sql`${expr} < ${value as string | number | Date}`;
    case 'lte':
      return sql`${expr} <= ${value as string | number | Date}`;
    default:
      return sql`true`;
  }
}

/**
 * Compiles the closed rule vocabulary into a SQL condition over the track
 * query aliases: `t`, `al`, `g`, `pa`, `ps`. No user string is interpolated as
 * SQL; every value is a bound parameter.
 */
export function rulesCondition(sql: Sql, rules: SmartRules): Fragment {
  const list = 'all' in rules ? rules.all : rules.any;
  const operator = 'all' in rules ? sql` AND ` : sql` OR `;
  const conditions = list.map((rule) => singleCondition(sql, rule));
  return conditions.length === 1
    ? sql`(${conditions[0]!})`
    : sql`(${joinFragments(sql, conditions, operator)})`;
}

import type { Sql, SqlFragment } from '@berrydisco/db';

export function sqlOrder(sql: Sql, direction: 'ASC' | 'DESC'): SqlFragment {
  return direction === 'ASC' ? sql`ASC` : sql`DESC`;
}

export function joinFragments(
  sql: Sql,
  parts: SqlFragment[],
  separator: SqlFragment,
): SqlFragment {
  if (parts.length === 0) return sql`true`;
  return parts.reduce((acc, part) => sql`${acc} ${separator} ${part}`);
}

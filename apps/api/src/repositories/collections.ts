import type {
  Collection,
  CollectionTrackQuery,
  SmartRules,
  Track,
} from '@berrydisco/contracts';
import type { Sql, SqlFragment } from '@berrydisco/db';
import { joinFragments, sqlOrder } from '../lib/sql.js';
import { rulesCondition } from '../domain/rules.js';
import { errors } from '../lib/errors.js';
import { decodeCursor, encodeCursor, queryFingerprint } from '../lib/pagination.js';
import { requiredIso } from '../lib/time.js';
import { listTracks, type TrackPage } from './tracks.js';

type Fragment = SqlFragment;

interface RawCollectionRow {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  is_smart: boolean;
  is_built_in: boolean;
  rules: SmartRules;
  created_at: Date | string;
  updated_at: Date | string;
  sort_value: string | Date | null;
  total?: string | number;
}

interface Counts {
  trackCount: number;
  coverTrackIds: string[];
}

const SMART_FROM = (sql: Sql) => sql`
  FROM tracks t
  JOIN albums al ON al.id = t.album_id
  JOIN artists aa ON aa.id = al.album_artist_id
  LEFT JOIN genres g ON g.id = t.genre_id
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS play_count, max(pe.started_at) AS last_played_at
    FROM play_events pe WHERE pe.track_id = t.id
  ) ps ON true
  LEFT JOIN LATERAL (
    SELECT a.name_key
    FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
    WHERE ta.track_id = t.id
    ORDER BY ta.position, a.name
    LIMIT 1
  ) pa ON true
`;

async function collectionCounts(sql: Sql, rules: SmartRules): Promise<Counts> {
  const rows = await sql<{ count: number; ids: string[] | null }[]>`
    SELECT count(*)::int AS count,
           (array_agg(t.id ORDER BY t.title_key, t.id))[1:4] AS ids
    ${SMART_FROM(sql)}
    WHERE ${rulesCondition(sql, rules)}
  `;
  return {
    trackCount: Number(rows[0]?.count ?? 0),
    coverTrackIds: rows[0]?.ids ?? [],
  };
}

function mapCollection(row: RawCollectionRow, counts: Counts): Collection {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    isSmart: row.is_smart,
    isBuiltIn: row.is_built_in,
    rules: row.rules,
    trackCount: counts.trackCount,
    coverTrackIds: counts.coverTrackIds,
    createdAt: requiredIso(row.created_at),
    updatedAt: requiredIso(row.updated_at),
  };
}

export interface CollectionQuery {
  limit: number;
  cursor?: string;
  sort: string;
}

export async function listCollections(
  sql: Sql,
  query: CollectionQuery,
): Promise<{ items: Collection[]; nextCursor: string | null }> {
  const descending = query.sort.startsWith('-');
  const field = descending ? query.sort.slice(1) : query.sort;
  const direction = descending ? 'DESC' : 'ASC';
  const expr = field === 'addedAt' ? sql`c.created_at` : sql`lower(c.name)`;
  const fingerprint = queryFingerprint({ sort: query.sort, collections: true });

  const conditions: Fragment[] = [];
  if (query.cursor) {
    const payload = decodeCursor(query.cursor, fingerprint);
    if (payload.k === null) {
      conditions.push(
        direction === 'ASC'
          ? sql`((${expr} IS NULL) AND c.id > ${payload.id})`
          : sql`((${expr} IS NULL) AND c.id < ${payload.id})`,
      );
    } else {
      const value = field === 'addedAt' ? new Date(String(payload.k)) : String(payload.k);
      if (direction === 'ASC') {
        conditions.push(sql`(
          (${expr} > ${value as string | Date})
          OR (${expr} = ${value as string | Date} AND c.id > ${payload.id})
          OR (${expr} IS NULL)
        )`);
      } else {
        conditions.push(sql`(
          (${expr} < ${value as string | Date})
          OR (${expr} = ${value as string | Date} AND c.id < ${payload.id})
          OR (${expr} IS NULL)
        )`);
      }
    }
  }

  const rows = await sql<RawCollectionRow[]>`
    SELECT c.id, c.slug, c.name, c.description, c.is_smart, c.is_built_in, c.rules,
           c.created_at, c.updated_at, ${expr} AS sort_value
    FROM collections c
    ${conditions.length ? sql`WHERE ${joinFragments(sql, conditions, sql`AND`)}` : sql``}
    ORDER BY ${expr} ${sqlOrder(sql, direction)} NULLS LAST, c.id ${sqlOrder(sql, direction)}
    LIMIT ${query.limit + 1}
  `;

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const items: Collection[] = [];
  for (const row of page) {
    items.push(mapCollection(row, await collectionCounts(sql, row.rules)));
  }
  const last = page[page.length - 1];
  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeCursor({
            k: last.sort_value instanceof Date ? last.sort_value.toISOString() : last.sort_value ?? null,
            id: last.id,
            q: fingerprint,
          })
        : null,
  };
}

export async function getCollection(sql: Sql, id: string): Promise<Collection | null> {
  const rows = await sql<RawCollectionRow[]>`
    SELECT c.id, c.slug, c.name, c.description, c.is_smart, c.is_built_in, c.rules,
           c.created_at, c.updated_at, NULL AS sort_value
    FROM collections c WHERE c.id = ${id}
  `;
  const row = rows[0];
  if (!row) return null;
  return mapCollection(row, await collectionCounts(sql, row.rules));
}

export async function listCollectionTracks(
  sql: Sql,
  collection: Collection,
  query: CollectionTrackQuery,
): Promise<TrackPage & { items: Track[] }> {
  if (!collection.rules) {
    throw errors.conflict('This collection has no rules.', { reason: 'collection_without_rules' });
  }
  return listTracks(sql, {
    query: {
      limit: query.limit,
      cursor: query.cursor,
      sort: query.sort,
      genreId: query.genreId,
      year: query.year,
      addedAfter: query.addedAfter,
    },
    rules: collection.rules,
  });
}

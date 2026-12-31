import type {
  Album,
  AlbumEnrichment,
  AlbumQuery,
  Artist,
  ArtistEnrichment,
  ArtistQuery,
  Genre,
  GenreQuery,
  RelatedArtistList,
} from '@berrydisco/contracts';
import type { Sql, SqlFragment } from '@berrydisco/db';
import { errors } from '../lib/errors.js';
import { decodeCursor, encodeCursor, queryFingerprint } from '../lib/pagination.js';
import { joinFragments } from '../lib/sql.js';
import { requiredIso } from '../lib/time.js';
import { decodeStoredEnrichment } from '@berrydisco/enrichment';

type Fragment = SqlFragment;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
}

function directionOf(sort: string): { field: string; direction: 'ASC' | 'DESC' } {
  const descending = sort.startsWith('-');
  return { field: descending ? sort.slice(1) : sort, direction: descending ? 'DESC' : 'ASC' };
}

function order(sql: Sql, direction: 'ASC' | 'DESC'): Fragment {
  return direction === 'ASC' ? sql`ASC` : sql`DESC`;
}

function typedValue(field: string, value: string | number): string | number | Date {
  if (field === 'year') return Number(value);
  if (field === 'addedAt') return new Date(String(value));
  return String(value);
}

function cursorCondition(
  sql: Sql,
  expr: Fragment,
  idExpr: Fragment,
  field: string,
  direction: 'ASC' | 'DESC',
  cursor: string | null,
  fingerprint: string,
): Fragment | null {
  if (!cursor) return null;
  const payload = decodeCursor(cursor, fingerprint);
  if (payload.k === null) {
    return direction === 'ASC'
      ? sql`(${expr} IS NULL AND ${idExpr} > ${payload.id})`
      : sql`(${expr} IS NULL AND ${idExpr} < ${payload.id})`;
  }
  const value = typedValue(field, payload.k);
  if (direction === 'ASC') {
    return sql`(
      (${expr} > ${value as string | number | Date})
      OR (${expr} = ${value as string | number | Date} AND ${idExpr} > ${payload.id})
      OR (${expr} IS NULL)
    )`;
  }
  return sql`(
    (${expr} < ${value as string | number | Date})
    OR (${expr} = ${value as string | number | Date} AND ${idExpr} < ${payload.id})
    OR (${expr} IS NULL)
  )`;
}

function cursorK(value: unknown, field: string): string | number | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (field === 'year') return Number(value);
  return String(value);
}

export interface RawAlbumRow {
  id: string;
  title: string;
  album_artist_id: string;
  album_artist_name: string;
  year: number | null;
  track_count: number;
  duration_ms: number | string;
  added_at: Date | string;
  cover_sha256: string | null;
  has_external_cover?: boolean | null;
  sort_value: string | number | Date | null;
  total: string | number;
  enrichment_payload?: unknown;
  enrichment_fetched_at?: Date | string | null;
}

/**
 * Presence of the cached external album cover inside the enrichment payload, the same field
 * `GET /albums/{albumId}/cover` serves (ADR-0029). Needs `metadata_enrichments` joined under
 * `alias`, because track reads already join the table for the track's own enrichment.
 */
export const albumExternalCoverPresent = (sql: Sql, alias = 'me'): Fragment =>
  sql`(NULLIF(${sql(alias)}.payload -> 'cover' -> 'sha256', 'null'::jsonb) IS NOT NULL)`;

export function mapAlbum(row: RawAlbumRow): Album {
  return {
    id: row.id,
    title: row.title,
    albumArtistId: row.album_artist_id,
    albumArtistName: row.album_artist_name,
    year: row.year,
    trackCount: Number(row.track_count),
    durationMs: Number(row.duration_ms),
    addedAt: requiredIso(row.added_at),
    hasCover: Boolean(row.cover_sha256),
    hasExternalCover: Boolean(row.has_external_cover),
  };
}

function mapAlbumDetail(row: RawAlbumRow): Album {
  return {
    ...mapAlbum(row),
    enrichment: decodeStoredEnrichment<AlbumEnrichment>(
      row.enrichment_payload,
      row.enrichment_fetched_at,
    ),
  };
}

export async function listAlbums(sql: Sql, query: AlbumQuery): Promise<Page<Album>> {
  const { field, direction } = directionOf(query.sort);
  const expr =
    field === 'artist'
      ? sql`aa.name_key`
      : field === 'year'
        ? sql`al.year`
        : field === 'addedAt'
          ? sql`agg.added_at`
          : sql`al.title_key`;

  const fingerprint = queryFingerprint({
    sort: query.sort,
    artistId: query.artistId ?? null,
    year: query.year ?? null,
    addedAfter: query.addedAfter ?? null,
  });

  const conditions: Fragment[] = [sql`agg.track_count > 0`];
  if (query.artistId) conditions.push(sql`al.album_artist_id = ${query.artistId}`);
  if (query.year !== undefined) conditions.push(sql`al.year = ${query.year}`);
  if (query.addedAfter) conditions.push(sql`agg.added_at >= ${new Date(query.addedAfter)}`);

  const totalRows = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM albums al
    JOIN LATERAL (
      SELECT count(*)::int AS track_count, max(t.added_at) AS added_at
      FROM tracks t WHERE t.album_id = al.id
    ) agg ON true
    WHERE ${joinFragments(sql, conditions, sql`AND`)}
  `;

  const cursor = cursorCondition(
    sql,
    expr,
    sql`al.id`,
    field,
    direction,
    query.cursor ?? null,
    fingerprint,
  );
  if (cursor) conditions.push(cursor);

  const rows = await sql<RawAlbumRow[]>`
    SELECT al.id, al.title, al.album_artist_id, aa.name AS album_artist_name, al.year,
           al.cover_sha256, agg.track_count::int, agg.duration_ms, agg.added_at,
           ${albumExternalCoverPresent(sql)} AS has_external_cover,
           ${expr} AS sort_value
    FROM albums al
    JOIN artists aa ON aa.id = al.album_artist_id
    JOIN LATERAL (
      SELECT count(*)::int AS track_count,
             COALESCE(sum(t.duration_ms), 0)::bigint AS duration_ms,
             max(t.added_at) AS added_at
      FROM tracks t WHERE t.album_id = al.id
    ) agg ON true
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'album' AND me.entity_id = al.id
    WHERE ${joinFragments(sql, conditions, sql`AND`)}
    ORDER BY ${expr} ${order(sql, direction)} NULLS LAST, al.id ${order(sql, direction)}
    LIMIT ${query.limit + 1}
  `;

  const hasMore = rows.length > query.limit;
  const items = hasMore ? rows.slice(0, query.limit) : rows;
  const last = items[items.length - 1];
  return {
    items: items.map(mapAlbum),
    nextCursor:
      hasMore && last
        ? encodeCursor({ k: cursorK(last.sort_value, field), id: last.id, q: fingerprint })
        : null,
    total: Number(totalRows[0]?.count ?? 0),
  };
}

export async function getAlbum(sql: Sql, id: string): Promise<Album | null> {
  const rows = await sql<RawAlbumRow[]>`
    SELECT al.id, al.title, al.album_artist_id, aa.name AS album_artist_name, al.year,
           al.cover_sha256, agg.track_count::int, agg.duration_ms, agg.added_at,
           ${albumExternalCoverPresent(sql)} AS has_external_cover,
           NULL AS sort_value, 1 AS total,
           me.payload AS enrichment_payload, me.fetched_at AS enrichment_fetched_at
    FROM albums al
    JOIN artists aa ON aa.id = al.album_artist_id
    JOIN LATERAL (
      SELECT count(*)::int AS track_count,
             COALESCE(sum(t.duration_ms), 0)::bigint AS duration_ms,
             max(t.added_at) AS added_at
      FROM tracks t WHERE t.album_id = al.id
    ) agg ON true
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'album' AND me.entity_id = al.id
    WHERE al.id = ${id} AND agg.track_count > 0
  `;
  return rows[0] ? mapAlbumDetail(rows[0]) : null;
}

export interface RawArtistRow {
  id: string;
  name: string;
  sort_name: string;
  album_count: number;
  track_count: number;
  has_image?: boolean | null;
  sort_value: string | null;
  total: string | number;
  enrichment_payload?: unknown;
  enrichment_fetched_at?: Date | string | null;
}

export function mapArtist(row: RawArtistRow): Artist {
  return {
    id: row.id,
    name: row.name,
    sortName: row.sort_name,
    albumCount: Number(row.album_count),
    trackCount: Number(row.track_count),
    hasImage: Boolean(row.has_image),
  };
}

/**
 * Presence of the cached artist photo inside the enrichment payload, the same field
 * `GET /artists/{artistId}/image` serves. Needs `metadata_enrichments` joined as `me`.
 */
export const artistImagePresent = (sql: Sql): Fragment =>
  sql`(NULLIF(me.payload -> 'image', 'null'::jsonb) IS NOT NULL)`;

function mapArtistDetail(row: RawArtistRow): Artist {
  return {
    ...mapArtist(row),
    enrichment: decodeStoredEnrichment<ArtistEnrichment>(
      row.enrichment_payload,
      row.enrichment_fetched_at,
    ),
  };
}

export async function listArtists(sql: Sql, query: ArtistQuery): Promise<Page<Artist>> {
  const { direction } = directionOf(query.sort);
  const fingerprint = queryFingerprint({ sort: query.sort });
  const conditions: Fragment[] = [sql`ac.album_count + tc.track_count > 0`];

  const totalRows = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM artists a
    JOIN LATERAL (
      SELECT count(*)::int AS album_count FROM albums al WHERE al.album_artist_id = a.id
    ) ac ON true
    JOIN LATERAL (
      SELECT count(*)::int AS track_count FROM track_artists ta WHERE ta.artist_id = a.id
    ) tc ON true
    WHERE ${joinFragments(sql, conditions, sql`AND`)}
  `;

  const cursor = cursorCondition(
    sql,
    sql`a.name_key`,
    sql`a.id`,
    'title',
    direction,
    query.cursor ?? null,
    fingerprint,
  );
  if (cursor) conditions.push(cursor);

  const rows = await sql<RawArtistRow[]>`
    SELECT a.id, a.name, a.sort_name, ac.album_count::int, tc.track_count::int,
           ${artistImagePresent(sql)} AS has_image,
           a.name_key AS sort_value
    FROM artists a
    JOIN LATERAL (
      SELECT count(*)::int AS album_count FROM albums al WHERE al.album_artist_id = a.id
    ) ac ON true
    JOIN LATERAL (
      SELECT count(*)::int AS track_count FROM track_artists ta WHERE ta.artist_id = a.id
    ) tc ON true
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'artist' AND me.entity_id = a.id
    WHERE ${joinFragments(sql, conditions, sql`AND`)}
    ORDER BY a.name_key ${order(sql, direction)}, a.id ${order(sql, direction)}
    LIMIT ${query.limit + 1}
  `;

  const hasMore = rows.length > query.limit;
  const items = hasMore ? rows.slice(0, query.limit) : rows;
  const last = items[items.length - 1];
  return {
    items: items.map(mapArtist),
    nextCursor:
      hasMore && last
        ? encodeCursor({ k: cursorK(last.sort_value, 'title'), id: last.id, q: fingerprint })
        : null,
    total: Number(totalRows[0]?.count ?? 0),
  };
}

export async function getArtist(sql: Sql, id: string): Promise<Artist | null> {
  const rows = await sql<RawArtistRow[]>`
    SELECT a.id, a.name, a.sort_name, ac.album_count::int, tc.track_count::int,
           ${artistImagePresent(sql)} AS has_image,
           NULL AS sort_value, 1 AS total,
           me.payload AS enrichment_payload, me.fetched_at AS enrichment_fetched_at
    FROM artists a
    JOIN LATERAL (
      SELECT count(*)::int AS album_count FROM albums al WHERE al.album_artist_id = a.id
    ) ac ON true
    JOIN LATERAL (
      SELECT count(*)::int AS track_count FROM track_artists ta WHERE ta.artist_id = a.id
    ) tc ON true
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'artist' AND me.entity_id = a.id
    WHERE a.id = ${id}
  `;
  return rows[0] ? mapArtistDetail(rows[0]) : null;
}

/**
 * Artists related to one artist from stored library metadata only, as documented on
 * `getRelatedArtists`: 2 points per genre shared with the seed's top eight genres (ordered by
 * track count descending, then genre id ascending) and 1 point per album on which both artists
 * are credited (album artist or track artist). Deterministic: score descending, display name
 * ascending, id ascending. The seed's genres are capped at eight before the overlap, so the
 * query does not grow with the catalogue. Returns null when the seed artist does not exist.
 */
export async function getRelatedArtists(
  sql: Sql,
  id: string,
  limit: number,
): Promise<RelatedArtistList | null> {
  const exists = await sql<{ id: string }[]>`SELECT id FROM artists WHERE id = ${id} LIMIT 1`;
  if (!exists[0]) return null;

  const rows = await sql<RawArtistRow[]>`
    WITH seed_genres AS (
      SELECT t.genre_id
      FROM tracks t
      JOIN albums al ON al.id = t.album_id
      WHERE t.genre_id IS NOT NULL
        AND (
          al.album_artist_id = ${id}
          OR EXISTS (
            SELECT 1 FROM track_artists ta WHERE ta.track_id = t.id AND ta.artist_id = ${id}
          )
        )
      GROUP BY t.genre_id
      ORDER BY count(*) DESC, t.genre_id ASC
      LIMIT 8
    ),
    seed_albums AS (
      SELECT al.id AS album_id
      FROM albums al
      WHERE al.album_artist_id = ${id}
      UNION
      SELECT t.album_id
      FROM tracks t
      JOIN track_artists ta ON ta.track_id = t.id
      WHERE ta.artist_id = ${id}
    ),
    genre_overlap AS (
      SELECT credited.artist_id, count(DISTINCT t.genre_id)::int AS shared_genres
      FROM seed_genres sg
      JOIN tracks t ON t.genre_id = sg.genre_id
      JOIN albums al ON al.id = t.album_id
      CROSS JOIN LATERAL (
        SELECT al.album_artist_id AS artist_id
        UNION
        SELECT ta.artist_id FROM track_artists ta WHERE ta.track_id = t.id
      ) credited
      WHERE credited.artist_id <> ${id}
      GROUP BY credited.artist_id
    ),
    album_overlap AS (
      SELECT credited.artist_id, count(DISTINCT credited.album_id)::int AS shared_albums
      FROM (
        SELECT al.id AS album_id, al.album_artist_id AS artist_id
        FROM albums al
        JOIN seed_albums sa ON sa.album_id = al.id
        UNION
        SELECT t.album_id, ta.artist_id
        FROM tracks t
        JOIN seed_albums sa ON sa.album_id = t.album_id
        JOIN track_artists ta ON ta.track_id = t.id
      ) credited
      WHERE credited.artist_id <> ${id}
      GROUP BY credited.artist_id
    ),
    scores AS (
      SELECT artist_id, sum(points)::int AS score
      FROM (
        SELECT artist_id, shared_genres * 2 AS points FROM genre_overlap
        UNION ALL
        SELECT artist_id, shared_albums AS points FROM album_overlap
      ) parts
      GROUP BY artist_id
    ),
    related AS (
      SELECT a.id, a.name, a.sort_name, ac.album_count::int, tc.track_count::int,
             ${artistImagePresent(sql)} AS has_image,
             a.name_key AS sort_value,
             s.score,
             count(*) OVER ()::int AS total
      FROM scores s
      JOIN artists a ON a.id = s.artist_id
      JOIN LATERAL (
        SELECT count(*)::int AS album_count FROM albums al WHERE al.album_artist_id = a.id
      ) ac ON true
      JOIN LATERAL (
        SELECT count(*)::int AS track_count FROM track_artists ta WHERE ta.artist_id = a.id
      ) tc ON true
      LEFT JOIN metadata_enrichments me
        ON me.entity_type = 'artist' AND me.entity_id = a.id
      WHERE s.score > 0 AND ac.album_count + tc.track_count > 0
    )
    SELECT id, name, sort_name, album_count, track_count, has_image, sort_value, total
    FROM related
    ORDER BY score DESC, sort_value ASC, id ASC
    LIMIT ${limit}
  `;
  return {
    items: rows.map(mapArtist),
    total: Number(rows[0]?.total ?? 0),
  };
}

interface RawGenreRow {
  id: string;
  slug: string;
  name: string;
  track_count: number;
  sort_value: string | null;
  total: string | number;
}

function mapGenre(row: RawGenreRow): Genre {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    trackCount: Number(row.track_count),
  };
}

export async function listGenres(sql: Sql, query: GenreQuery): Promise<Page<Genre>> {
  const { direction } = directionOf(query.sort);
  const fingerprint = queryFingerprint({ sort: query.sort });
  const conditions: Fragment[] = [sql`tc.track_count > 0`];
  const cursor = cursorCondition(
    sql,
    sql`lower(g.name)`,
    sql`g.id`,
    'title',
    direction,
    query.cursor ?? null,
    fingerprint,
  );
  if (cursor) conditions.push(cursor);

  const rows = await sql<RawGenreRow[]>`
    SELECT g.id, g.slug, g.name, tc.track_count::int, lower(g.name) AS sort_value,
           count(*) OVER() AS total
    FROM genres g
    JOIN LATERAL (
      SELECT count(*)::int AS track_count FROM tracks t WHERE t.genre_id = g.id
    ) tc ON true
    WHERE ${joinFragments(sql, conditions, sql`AND`)}
    ORDER BY lower(g.name) ${order(sql, direction)}, g.id ${order(sql, direction)}
    LIMIT ${query.limit + 1}
  `;

  const hasMore = rows.length > query.limit;
  const items = hasMore ? rows.slice(0, query.limit) : rows;
  const last = items[items.length - 1];
  return {
    items: items.map(mapGenre),
    nextCursor:
      hasMore && last
        ? encodeCursor({ k: cursorK(last.sort_value, 'title'), id: last.id, q: fingerprint })
        : null,
    total: Number(rows[0]?.total ?? 0),
  };
}

export async function getGenre(sql: Sql, id: string): Promise<Genre | null> {
  const rows = await sql<RawGenreRow[]>`
    SELECT g.id, g.slug, g.name, tc.track_count::int, NULL AS sort_value, 1 AS total
    FROM genres g
    JOIN LATERAL (
      SELECT count(*)::int AS track_count FROM tracks t WHERE t.genre_id = g.id
    ) tc ON true
    WHERE g.id = ${id}
  `;
  return rows[0] ? mapGenre(rows[0]) : null;
}

export async function renameGenre(sql: Sql, id: string, name: string): Promise<Genre> {
  const clean = name.trim();
  if (!clean) throw errors.validation('The genre name must not be empty.');
  const updated = await sql<{ id: string }[]>`
    UPDATE genres SET name = ${clean} WHERE id = ${id} RETURNING id
  `;
  if (!updated[0]) throw errors.notFound('The requested genre does not exist.', { resource: 'genre', id });
  return (await getGenre(sql, id)) as Genre;
}

import type { SmartRules, Track, TrackEnrichment, TrackQuery } from '@berrydisco/contracts';
import type { Sql, SqlFragment, Tx } from '@berrydisco/db';
import { uuidv7 } from '@berrydisco/db';
import { cleanDisplayName, normalizeNameKey, resolveLibraryPath, sortName } from '@berrydisco/fs';
import { rulesCondition } from '../domain/rules.js';
import { ApiError, errors } from '../lib/errors.js';
import { decodeCursor, encodeCursor, queryFingerprint } from '../lib/pagination.js';
import { joinFragments, sqlOrder } from '../lib/sql.js';
import { iso, requiredIso } from '../lib/time.js';
import { inTransaction } from '../lib/tx.js';
import { albumExternalCoverPresent } from './browse.js';
import { decodeStoredEnrichment } from '@berrydisco/enrichment';

type Fragment = SqlFragment;

export interface RawTrackRow {
  id: string;
  title: string;
  album_id: string;
  album_title: string;
  album_artist_id: string;
  album_artist_name: string;
  artists: unknown;
  genre_id: string | null;
  genre_slug: string | null;
  genre_name: string | null;
  track_no: number;
  disc_no: number;
  year: number | null;
  duration_ms: number;
  codec: string;
  container: string;
  bitrate_kbps: number;
  bitrate_mode: string;
  sample_rate_hz: number;
  channels: number;
  file_size: number | string | bigint;
  sha256: string;
  metadata_confidence: string;
  tag_write_status: string;
  tag_write_error: string | null;
  play_count: number;
  last_played_at: Date | string | null;
  added_at: Date | string;
  updated_at: Date | string;
  cover_sha256: string | null;
  has_external_cover?: boolean | null;
  sort_value?: string | number | Date | null;
  enrichment_payload?: unknown;
  enrichment_fetched_at?: Date | string | null;
}

export interface TrackPage {
  items: Track[];
  nextCursor: string | null;
}

/** Column list shared with `GET /search`, so a new field cannot appear on one route only. */
export const SELECT_TRACK = (sql: Sql) => sql`
  t.id, t.title, t.track_no, t.disc_no, t.duration_ms, t.year, t.codec, t.container,
  t.bitrate_kbps, t.bitrate_mode, t.sample_rate_hz, t.channels, t.file_size, t.sha256,
  t.metadata_confidence, t.added_at, t.updated_at,
  t.tag_write_status, t.tag_write_error,
  al.id AS album_id, al.title AS album_title, al.cover_sha256,
  aa.id AS album_artist_id, aa.name AS album_artist_name,
  g.id AS genre_id, g.slug AS genre_slug, g.name AS genre_name,
  COALESCE(ps.play_count, 0)::int AS play_count, ps.last_played_at,
  COALESCE((
    SELECT json_agg(json_build_object('id', a.id, 'name', a.name) ORDER BY ta.position, a.name)
    FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
    WHERE ta.track_id = t.id
  ), '[]'::json) AS artists,
  ${albumExternalCoverPresent(sql, 'ma')} AS has_external_cover
`;

export const FROM_TRACK = (sql: Sql) => sql`
  FROM tracks t
  JOIN albums al ON al.id = t.album_id
  JOIN artists aa ON aa.id = al.album_artist_id
  LEFT JOIN genres g ON g.id = t.genre_id
  LEFT JOIN metadata_enrichments ma
    ON ma.entity_type = 'album' AND ma.entity_id = al.id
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

export function mapTrack(row: RawTrackRow): Track {
  const artists = Array.isArray(row.artists) && row.artists.length > 0
    ? (row.artists as { id: string; name: string }[])
    : [{ id: row.album_artist_id, name: row.album_artist_name }];

  return {
    id: row.id,
    title: row.title,
    albumId: row.album_id,
    albumTitle: row.album_title,
    albumArtistId: row.album_artist_id,
    albumArtistName: row.album_artist_name,
    artists,
    genreId: row.genre_id,
    genreSlug: row.genre_slug,
    genreName: row.genre_name,
    trackNo: row.track_no,
    discNo: row.disc_no,
    year: row.year,
    durationMs: row.duration_ms,
    codec: row.codec as Track['codec'],
    container: row.container as Track['container'],
    bitrateKbps: row.bitrate_kbps,
    bitrateMode: row.bitrate_mode as Track['bitrateMode'],
    sampleRateHz: row.sample_rate_hz,
    channels: row.channels,
    fileSizeBytes: Number(row.file_size),
    sha256: row.sha256,
    metadataConfidence: row.metadata_confidence as Track['metadataConfidence'],
    tagWriteStatus: row.tag_write_status as Track['tagWriteStatus'],
    tagWriteError: row.tag_write_error,
    playCount: row.play_count,
    lastPlayedAt: iso(row.last_played_at),
    addedAt: requiredIso(row.added_at),
    updatedAt: requiredIso(row.updated_at),
    hasCover: Boolean(row.cover_sha256),
    hasExternalCover: Boolean(row.has_external_cover),
  };
}

function mapTrackDetail(row: RawTrackRow): Track {
  return {
    ...mapTrack(row),
    enrichment: decodeStoredEnrichment<TrackEnrichment>(
      row.enrichment_payload,
      row.enrichment_fetched_at,
    ),
  };
}

function sortExpression(sql: Sql, field: string): Fragment {
  switch (field) {
    case 'title':
      return sql`t.title_key`;
    case 'artist':
      return sql`COALESCE(pa.name_key, aa.name_key)`;
    case 'album':
      return sql`al.title_key`;
    case 'year':
      return sql`t.year`;
    case 'durationMs':
      return sql`t.duration_ms`;
    case 'playCount':
      return sql`COALESCE(ps.play_count, 0)`;
    case 'addedAt':
      return sql`t.added_at`;
    default:
      return sql`t.title_key`;
  }
}

function cursorValue(row: RawTrackRow, field: string): string | number | null {
  const value = row.sort_value;
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (field === 'year' || field === 'durationMs' || field === 'playCount') return Number(value);
  return String(value);
}

function typedCursorValue(field: string, value: string | number): string | number | Date {
  if (field === 'addedAt') return new Date(String(value));
  if (field === 'year' || field === 'durationMs' || field === 'playCount') return Number(value);
  return String(value);
}

function cursorCondition(
  sql: Sql,
  expr: Fragment,
  direction: 'ASC' | 'DESC',
  field: string,
  payload: { k: string | number | null; id: string },
): Fragment {
  if (payload.k === null) {
    return direction === 'ASC'
      ? sql`(${expr} IS NULL AND t.id > ${payload.id})`
      : sql`(${expr} IS NULL AND t.id < ${payload.id})`;
  }
  const value = typedCursorValue(field, payload.k);
  if (direction === 'ASC') {
    return sql`(
      (${expr} > ${value as string | number | Date})
      OR (${expr} = ${value as string | number | Date} AND t.id > ${payload.id})
      OR (${expr} IS NULL)
    )`;
  }
  return sql`(
    (${expr} < ${value as string | number | Date})
    OR (${expr} = ${value as string | number | Date} AND t.id < ${payload.id})
    OR (${expr} IS NULL)
  )`;
}

export interface TrackFilters {
  query: TrackQuery;
  rules?: SmartRules;
}

export async function listTracks(sql: Sql, filters: TrackFilters): Promise<TrackPage> {
  const { query, rules } = filters;
  const descending = query.sort.startsWith('-');
  const field = descending ? query.sort.slice(1) : query.sort;
  const direction: 'ASC' | 'DESC' = descending ? 'DESC' : 'ASC';
  const expr = sortExpression(sql, field);

  const fingerprint = queryFingerprint({
    sort: query.sort,
    albumId: query.albumId ?? null,
    artistId: query.artistId ?? null,
    albumArtistId: query.albumArtistId ?? null,
    genreId: query.genreId ?? null,
    codec: query.codec ?? null,
    metadataConfidence: query.metadataConfidence ?? null,
    year: query.year ?? null,
    fromYear: query.fromYear ?? null,
    toYear: query.toYear ?? null,
    addedAfter: query.addedAfter ?? null,
    addedBefore: query.addedBefore ?? null,
    rules: rules ?? null,
  });

  const conditions: Fragment[] = [];
  if (query.albumId) conditions.push(sql`t.album_id = ${query.albumId}`);
  if (query.albumArtistId) conditions.push(sql`al.album_artist_id = ${query.albumArtistId}`);
  if (query.artistId) {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM track_artists ta2
      WHERE ta2.track_id = t.id AND ta2.artist_id = ${query.artistId}
    )`);
  }
  if (query.genreId) conditions.push(sql`t.genre_id = ${query.genreId}`);
  if (query.codec) conditions.push(sql`t.codec = ${query.codec}`);
  if (query.metadataConfidence) {
    conditions.push(sql`t.metadata_confidence = ${query.metadataConfidence}`);
  }
  if (query.year !== undefined) conditions.push(sql`t.year = ${query.year}`);
  if (query.fromYear !== undefined) conditions.push(sql`t.year >= ${query.fromYear}`);
  if (query.toYear !== undefined) conditions.push(sql`t.year <= ${query.toYear}`);
  if (query.addedAfter) conditions.push(sql`t.added_at >= ${new Date(query.addedAfter)}`);
  if (query.addedBefore) conditions.push(sql`t.added_at <= ${new Date(query.addedBefore)}`);

  if (query.cursor) {
    const payload = decodeCursor(query.cursor, fingerprint);
    conditions.push(cursorCondition(sql, expr, direction, field, payload));
  }
  if (rules) conditions.push(rulesCondition(sql, rules));

  const where = conditions.length
    ? sql`WHERE ${joinFragments(sql, conditions, sql`AND`)}`
    : sql``;

  const rows = await sql<RawTrackRow[]>`
    SELECT ${SELECT_TRACK(sql)}, ${expr} AS sort_value
    ${FROM_TRACK(sql)}
    ${where}
    ORDER BY ${expr} ${sqlOrder(sql, direction)} NULLS LAST, t.id ${sqlOrder(sql, direction)}
    LIMIT ${query.limit + 1}
  `;

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last
    ? encodeCursor({ k: cursorValue(last, field), id: last.id, q: fingerprint })
    : null;

  return { items: page.map(mapTrack), nextCursor };
}

export async function getTrack(sql: Sql, id: string): Promise<Track | null> {
  const rows = await sql<RawTrackRow[]>`
    SELECT ${SELECT_TRACK(sql)}, NULL AS sort_value,
           me.payload AS enrichment_payload, me.fetched_at AS enrichment_fetched_at
    ${FROM_TRACK(sql)}
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'track' AND me.entity_id = t.id
    WHERE t.id = ${id}
    LIMIT 1
  `;
  return rows[0] ? mapTrackDetail(rows[0]) : null;
}

export async function requireTrack(sql: Sql, id: string): Promise<Track> {
  const track = await getTrack(sql, id);
  if (!track) throw errors.notFound('The requested track does not exist.', { resource: 'track', id });
  return track;
}

async function findOrCreateArtist(
  tx: Tx,
  name: string,
): Promise<{ id: string; name: string }> {
  const clean = cleanDisplayName(name, 'Unknown Artist', 300);
  const key = normalizeNameKey(clean);
  const existing = await tx<{ id: string; name: string }[]>`
    SELECT id, name FROM artists WHERE name_key = ${key} LIMIT 1
  `;
  if (existing[0]) return existing[0];
  const id = uuidv7();
  await tx`
    INSERT INTO artists (id, name, name_key, sort_name)
    VALUES (${id}, ${clean}, ${key}, ${sortName(clean)})
    ON CONFLICT (name_key) DO NOTHING
  `;
  const row = await tx<{ id: string; name: string }[]>`
    SELECT id, name FROM artists WHERE name_key = ${key} LIMIT 1
  `;
  return row[0] ?? { id, name: clean };
}

async function findOrCreateAlbum(
  tx: Tx,
  albumArtistId: string,
  title: string,
  year: number | null,
): Promise<string> {
  const clean = cleanDisplayName(title, 'Unknown Album', 500);
  const key = normalizeNameKey(clean);
  const existing = await tx<{ id: string }[]>`
    SELECT id FROM albums WHERE album_artist_id = ${albumArtistId} AND title_key = ${key} LIMIT 1
  `;
  if (existing[0]) {
    if (year !== null) {
      await tx`UPDATE albums SET year = COALESCE(year, ${year}) WHERE id = ${existing[0].id}`;
    }
    return existing[0].id;
  }
  const id = uuidv7();
  await tx`
    INSERT INTO albums (id, album_artist_id, title, title_key, year)
    VALUES (${id}, ${albumArtistId}, ${clean}, ${key}, ${year})
    ON CONFLICT (album_artist_id, title_key) DO NOTHING
  `;
  const row = await tx<{ id: string }[]>`
    SELECT id FROM albums WHERE album_artist_id = ${albumArtistId} AND title_key = ${key} LIMIT 1
  `;
  return row[0]?.id ?? id;
}

interface CurrentTrackRow {
  id: string;
  album_id: string;
  title: string;
  year: number | null;
  album_title: string;
  album_artist_name: string;
  album_year: number | null;
}

export interface TrackPatchInput {
  title?: string;
  artist?: string;
  albumArtist?: string;
  album?: string;
  trackNo?: number;
  discNo?: number;
  year?: number | null;
  genreId?: string | null;
}

export interface TrackPatchResult {
  track: Track;
  /** `tracks.tag_write_revision` after this edit; the `tags.write` payload. */
  tagWriteRevision: number;
}

export async function patchTrack(
  sql: Sql,
  id: string,
  patch: TrackPatchInput,
): Promise<TrackPatchResult> {
  const revision = await sql.begin(async (tx) => {
    const rows = await tx<CurrentTrackRow[]>`
      SELECT t.id, t.album_id, t.title, t.year,
             al.title AS album_title, aa.name AS album_artist_name, al.year AS album_year
      FROM tracks t
      JOIN albums al ON al.id = t.album_id
      JOIN artists aa ON aa.id = al.album_artist_id
      WHERE t.id = ${id}
      FOR UPDATE OF t
    `;
    const current = rows[0];
    if (!current) throw errors.notFound('The requested track does not exist.', { resource: 'track', id });

    let albumId = current.album_id;
    const targetAlbumTitle = patch.album ?? current.album_title;
    const targetAlbumArtist = patch.albumArtist ?? current.album_artist_name;
    if (patch.album !== undefined || patch.albumArtist !== undefined) {
      const artist = await findOrCreateArtist(tx, targetAlbumArtist);
      albumId = await findOrCreateAlbum(
        tx,
        artist.id,
        targetAlbumTitle,
        patch.year !== undefined ? patch.year : current.album_year,
      );
    } else if (patch.year !== undefined) {
      await tx`UPDATE albums SET year = ${patch.year} WHERE id = ${albumId}`;
    }

    if (patch.genreId !== undefined && patch.genreId !== null) {
      const genre = await tx<{ id: string }[]>`SELECT id FROM genres WHERE id = ${patch.genreId}`;
      if (!genre[0]) {
        throw errors.validation('The genre does not exist.', {
          fields: [{ path: 'genreId', message: 'unknown genre' }],
        });
      }
    }

    const title = patch.title !== undefined ? cleanDisplayName(patch.title, 'Untitled') : current.title;
    await tx`
      UPDATE tracks SET
        title = ${title},
        title_key = ${normalizeNameKey(title)},
        album_id = ${albumId},
        track_no = COALESCE(${patch.trackNo ?? null}, track_no),
        disc_no = COALESCE(${patch.discNo ?? null}, disc_no),
        year = ${patch.year !== undefined ? patch.year : current.year},
        genre_id = ${patch.genreId !== undefined ? patch.genreId : sql`genre_id`},
        tag_write_revision = tag_write_revision + 1,
        tag_write_status = 'pending',
        tag_write_error = NULL,
        tag_write_sha256 = NULL,
        updated_at = now()
      WHERE id = ${id}
    `;

    if (patch.artist !== undefined) {
      const artist = await findOrCreateArtist(tx, patch.artist);
      await tx`DELETE FROM track_artists WHERE track_id = ${id}`;
      await tx`
        INSERT INTO track_artists (track_id, artist_id, position)
        VALUES (${id}, ${artist.id}, 0)
      `;
    }

    if (albumId !== current.album_id) {
      const remaining = await tx<{ count: string }[]>`
        SELECT count(*)::text AS count FROM tracks WHERE album_id = ${current.album_id}
      `;
      if (Number(remaining[0]?.count ?? 0) === 0) {
        // Delete the entity before its enrichment row: a concurrent enrich holds a KEY SHARE
        // lock on the album until its upsert commits, so the album delete waits and the
        // enrichment delete after it sees and removes that row.
        await tx`DELETE FROM albums WHERE id = ${current.album_id}`;
        await tx`
          DELETE FROM metadata_enrichments
          WHERE entity_type = 'album' AND entity_id = ${current.album_id}
        `;
        await tx`
          DELETE FROM metadata_enrichment_attempts
          WHERE entity_type = 'album' AND entity_id = ${current.album_id}
        `;
      }
    }

    await refreshSearchDoc(tx, id);

    const revisionRows = await tx<{ revision: number }[]>`
      SELECT tag_write_revision AS revision FROM tracks WHERE id = ${id}
    `;
    return revisionRows[0]?.revision ?? 0;
  });

  return { track: await requireTrack(sql, id), tagWriteRevision: revision };
}

async function refreshSearchDoc(
  tx: Tx,
  trackId: string,
): Promise<void> {
  await tx`
    UPDATE tracks t SET search_doc = to_tsvector(
      'simple',
      unaccent(
        coalesce(t.title, '') || ' ' ||
        coalesce(al.title, '') || ' ' ||
        coalesce((
          SELECT string_agg(a.name, ' ' ORDER BY ta.position, a.name)
          FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
          WHERE ta.track_id = t.id
        ), '')
      )
    )
    FROM albums al
    WHERE t.id = ${trackId} AND al.id = t.album_id
  `;
}

async function deleteTrackRowsTx(tx: Sql, id: string, albumId: string): Promise<void> {
  // Delete entity rows before their cache rows: a concurrent enrich holds FOR KEY SHARE on the
  // entity until its upsert commits, so the enrichment delete after it sees that row and removes
  // it instead of allowing a late orphan.
  await tx`DELETE FROM tracks WHERE id = ${id}`;
  await tx`DELETE FROM metadata_enrichments WHERE entity_type = 'track' AND entity_id = ${id}`;
  await tx`DELETE FROM metadata_enrichment_attempts WHERE entity_type = 'track' AND entity_id = ${id}`;
  const remaining = await tx<{ count: string }[]>`
    SELECT count(*)::text AS count FROM tracks WHERE album_id = ${albumId}
  `;
  if (Number(remaining[0]?.count ?? 0) === 0) {
    await tx`DELETE FROM albums WHERE id = ${albumId}`;
    await tx`DELETE FROM metadata_enrichments WHERE entity_type = 'album' AND entity_id = ${albumId}`;
    await tx`DELETE FROM metadata_enrichment_attempts WHERE entity_type = 'album' AND entity_id = ${albumId}`;
  }
}

async function selectTrackForDelete(
  sql: Sql,
  id: string,
): Promise<{ file_path: string; album_id: string } | undefined> {
  const rows = await sql<{ file_path: string; album_id: string }[]>`
    SELECT file_path, album_id FROM tracks WHERE id = ${id}
  `;
  return rows[0];
}

async function unlinkTrackFile(row: { file_path: string }, libraryRoot: string): Promise<void> {
  const path = await resolveLibraryPath(libraryRoot, row.file_path);
  await (await import('node:fs/promises')).unlink(path);
}

export async function deleteTrack(
  sql: Sql,
  id: string,
  deleteFiles: boolean,
  libraryRoot: string,
): Promise<void> {
  const row = await selectTrackForDelete(sql, id);
  if (!row) throw errors.notFound('The requested track does not exist.', { resource: 'track', id });

  await sql.begin(async (tx) => deleteTrackRowsTx(tx as unknown as Sql, id, row.album_id));

  if (deleteFiles) {
    try {
      await unlinkTrackFile(row, libraryRoot);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') throw error;
    }
  }
}

/**
 * `POST /tracks/delete`: the same single-row primitive, applied to a selection.
 *
 * A row another request already removed is not an error here — it goes into `missing`, because
 * the client cache that asked for it is stale and the user confirmed the removal either way
 * (ADR-0007). Any other failure aborts the batch on the row that failed rather than pretending
 * the rest succeeded: the response is the only place a client can learn what happened, so it
 * must not contain a half-true `deleted` list. Duplicate ids collapse to one deletion.
 */
export async function deleteTracks(
  sql: Sql,
  ids: readonly string[],
  deleteFiles: boolean,
  libraryRoot: string,
): Promise<{ deleted: string[]; missing: string[] }> {
  return runDeleteTracks(sql, ids, deleteFiles, libraryRoot, async (work) => {
    await sql.begin(work);
  });
}

/**
 * The same batch on a connection the caller already owns (a reserved connection
 * inside `withIdempotency`): `sql.begin()` does not exist there, so each row's
 * transaction is opened with `inTransaction`, which keeps the request on the one
 * connection it holds for its advisory lock.
 */
export async function deleteTracksOn(
  conn: Sql,
  ids: readonly string[],
  deleteFiles: boolean,
  libraryRoot: string,
): Promise<{ deleted: string[]; missing: string[] }> {
  return runDeleteTracks(conn, ids, deleteFiles, libraryRoot, async (work) => {
    await inTransaction(conn, work);
  });
}

async function runDeleteTracks(
  sql: Sql,
  ids: readonly string[],
  deleteFiles: boolean,
  libraryRoot: string,
  inTx: (work: () => Promise<void>) => Promise<void>,
): Promise<{ deleted: string[]; missing: string[] }> {
  const deleted: string[] = [];
  const missing: string[] = [];
  for (const id of new Set(ids)) {
    try {
      const row = await selectTrackForDelete(sql, id);
      if (!row) throw errors.notFound('The requested track does not exist.', { resource: 'track', id });
      await inTx(() => deleteTrackRowsTx(sql, id, row.album_id));
      if (deleteFiles) {
        try {
          await unlinkTrackFile(row, libraryRoot);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== 'ENOENT') throw error;
        }
      }
      deleted.push(id);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'not_found') {
        missing.push(id);
        continue;
      }
      throw error;
    }
  }
  return { deleted, missing };
}

export async function getTracksByIds(sql: Sql, ids: string[]): Promise<Track[]> {
  if (ids.length === 0) return [];
  const rows = await sql<RawTrackRow[]>`
    SELECT ${SELECT_TRACK(sql)}, NULL AS sort_value
    ${FROM_TRACK(sql)}
    WHERE t.id IN ${sql(ids)}
  `;
  const byId = new Map(rows.map((row) => [row.id, mapTrack(row)]));
  return ids.map((id) => byId.get(id)).filter((track): track is Track => Boolean(track));
}

/** What the media routes need to resolve bytes for one track (stream, download, cover). */
export interface TrackMediaRow {
  id: string;
  title: string;
  container: string;
  codec: string;
  sha256: string;
  file_path: string;
  cover_sha256: string | null;
}

export async function getTrackMediaRow(sql: Sql, id: string): Promise<TrackMediaRow | null> {
  const rows = await sql<TrackMediaRow[]>`
    SELECT t.id, t.title, t.container, t.codec, t.sha256, t.file_path, al.cover_sha256
    FROM tracks t JOIN albums al ON al.id = t.album_id
    WHERE t.id = ${id}
  `;
  return rows[0] ?? null;
}

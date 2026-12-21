import type {
  Playlist,
  PlaylistItem,
  PlaylistItemQuery,
  PlaylistItemsAdd,
  PlaylistItemsReplace,
  PlaylistMutation,
  PlaylistMutationResult,
  PlaylistPatch,
  PlaylistQuery,
  SmartRules,
  Track,
} from '@berrydisco/contracts';
import type { Sql, SqlFragment } from '@berrydisco/db';
import { uuidv7 } from '@berrydisco/db';
import { rulesCondition } from '../domain/rules.js';
import { ApiError, errors } from '../lib/errors.js';
import { decodeCursor, encodeCursor, queryFingerprint } from '../lib/pagination.js';
import { joinFragments, sqlOrder } from '../lib/sql.js';
import { requiredIso } from '../lib/time.js';
import { getTracksByIds } from './tracks.js';

type Fragment = SqlFragment;


interface RawPlaylistRow {
  id: string;
  name: string;
  description: string | null;
  is_smart: boolean;
  rules: SmartRules | null;
  created_at: Date | string;
  updated_at: Date | string;
  sort_value?: string | Date | null;
  total?: string | number;
}

interface Counts {
  itemCount: number;
  durationMs: number;
  coverTrackIds: string[];
}

function mapPlaylist(row: RawPlaylistRow, counts: Counts): Playlist {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isSmart: row.is_smart,
    rules: row.rules,
    itemCount: counts.itemCount,
    durationMs: counts.durationMs,
    coverTrackIds: counts.coverTrackIds,
    createdAt: requiredIso(row.created_at),
    updatedAt: requiredIso(row.updated_at),
  };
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

async function manualCounts(sql: Sql, playlistId: string): Promise<Counts> {
  const rows = await sql<{ item_count: number; duration_ms: string | number; ids: string[] | null }[]>`
    SELECT count(*)::int AS item_count,
           COALESCE(sum(t.duration_ms), 0)::bigint AS duration_ms,
           (array_agg(t.id ORDER BY pi.position, pi.id))[1:4] AS ids
    FROM playlist_items pi
    JOIN tracks t ON t.id = pi.track_id
    WHERE pi.playlist_id = ${playlistId}
  `;
  const row = rows[0];
  return {
    itemCount: Number(row?.item_count ?? 0),
    durationMs: Number(row?.duration_ms ?? 0),
    coverTrackIds: row?.ids ?? [],
  };
}

async function smartCounts(sql: Sql, rules: SmartRules): Promise<Counts> {
  const condition = rulesCondition(sql, rules);
  const rows = await sql<{ item_count: number; duration_ms: string | number; ids: string[] | null }[]>`
    SELECT count(*)::int AS item_count,
           COALESCE(sum(t.duration_ms), 0)::bigint AS duration_ms,
           (array_agg(t.id ORDER BY t.title_key, t.id))[1:4] AS ids
    ${SMART_FROM(sql)}
    WHERE ${condition}
  `;
  const row = rows[0];
  return {
    itemCount: Number(row?.item_count ?? 0),
    durationMs: Number(row?.duration_ms ?? 0),
    coverTrackIds: row?.ids ?? [],
  };
}

async function countsFor(sql: Sql, row: RawPlaylistRow): Promise<Counts> {
  return row.is_smart && row.rules ? smartCounts(sql, row.rules) : manualCounts(sql, row.id);
}

export async function listPlaylists(
  sql: Sql,
  query: PlaylistQuery,
): Promise<{ items: Playlist[]; nextCursor: string | null; total: number }> {
  const descending = query.sort.startsWith('-');
  const field = descending ? query.sort.slice(1) : query.sort;
  const direction = descending ? 'DESC' : 'ASC';
  const expr = field === 'addedAt' ? sql`p.created_at` : sql`lower(p.name)`;
  const fingerprint = queryFingerprint({ sort: query.sort });

  const conditions: Fragment[] = [];
  if (query.cursor) {
    const payload = decodeCursor(query.cursor, fingerprint);
    if (payload.k === null) {
      conditions.push(
        direction === 'ASC'
          ? sql`((${expr} IS NULL) AND p.id > ${payload.id})`
          : sql`((${expr} IS NULL) AND p.id < ${payload.id})`,
      );
    } else {
      const value = field === 'addedAt' ? new Date(String(payload.k)) : String(payload.k);
      if (direction === 'ASC') {
        conditions.push(sql`(
          (${expr} > ${value as string | Date})
          OR (${expr} = ${value as string | Date} AND p.id > ${payload.id})
          OR (${expr} IS NULL)
        )`);
      } else {
        conditions.push(sql`(
          (${expr} < ${value as string | Date})
          OR (${expr} = ${value as string | Date} AND p.id < ${payload.id})
          OR (${expr} IS NULL)
        )`);
      }
    }
  }

  const totalRows = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM playlists`;

  const rows = await sql<RawPlaylistRow[]>`
    SELECT p.id, p.name, p.description, p.is_smart, p.rules, p.created_at, p.updated_at,
           ${expr} AS sort_value
    FROM playlists p
    ${conditions.length ? sql`WHERE ${joinFragments(sql, conditions, sql`AND`)}` : sql``}
    ORDER BY ${expr} ${sqlOrder(sql, direction)} NULLS LAST, p.id ${sqlOrder(sql, direction)}
    LIMIT ${query.limit + 1}
  `;

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const items: Playlist[] = [];
  for (const row of page) {
    items.push(mapPlaylist(row, await countsFor(sql, row)));
  }
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({
          k: last.sort_value instanceof Date ? last.sort_value.toISOString() : last.sort_value ?? null,
          id: last.id,
          q: fingerprint,
        })
      : null;

  return { items, nextCursor, total: Number(totalRows[0]?.count ?? 0) };
}

export async function getPlaylist(sql: Sql, id: string): Promise<Playlist | null> {
  const rows = await sql<RawPlaylistRow[]>`
    SELECT p.id, p.name, p.description, p.is_smart, p.rules, p.created_at, p.updated_at
    FROM playlists p WHERE p.id = ${id}
  `;
  const row = rows[0];
  if (!row) return null;
  return mapPlaylist(row, await countsFor(sql, row));
}

export async function createPlaylist(
  sql: Sql,
  input: { name: string; description?: string | null; isSmart: boolean; rules?: SmartRules },
): Promise<Playlist> {
  const id = uuidv7();
  await sql`
    INSERT INTO playlists (id, name, description, is_smart, rules)
    VALUES (
      ${id}, ${input.name.trim()}, ${input.description ?? null}, ${input.isSmart},
      ${input.rules ? sql.json(input.rules) : null}
    )
  `;
  return (await getPlaylist(sql, id)) as Playlist;
}

export async function patchPlaylist(
  sql: Sql,
  id: string,
  patch: PlaylistPatch,
): Promise<Playlist> {
  const rows = await sql<{ is_smart: boolean }[]>`
    SELECT is_smart FROM playlists WHERE id = ${id}
  `;
  const row = rows[0];
  if (!row) throw errors.notFound('The requested playlist does not exist.', { resource: 'playlist', id });
  if (patch.rules !== undefined && !row.is_smart) {
    throw errors.conflict('Rules can only be set on a smart playlist.', {
      reason: 'rules_on_manual_playlist',
    });
  }

  const sets: Fragment[] = [];
  if (patch.name !== undefined) sets.push(sql`name = ${patch.name.trim()}`);
  if (patch.description !== undefined) sets.push(sql`description = ${patch.description}`);
  if (patch.rules !== undefined) sets.push(sql`rules = ${sql.json(patch.rules)}`);
  if (sets.length === 0) return (await getPlaylist(sql, id)) as Playlist;

  await sql`UPDATE playlists SET ${joinFragments(sql, sets, sql`,` )}, updated_at = now() WHERE id = ${id}`;
  return (await getPlaylist(sql, id)) as Playlist;
}

export async function deletePlaylist(sql: Sql, id: string): Promise<void> {
  const deleted = await sql<{ id: string }[]>`DELETE FROM playlists WHERE id = ${id} RETURNING id`;
  if (!deleted[0]) {
    throw errors.notFound('The requested playlist does not exist.', { resource: 'playlist', id });
  }
}

interface RawItemRow {
  id: string;
  playlist_id: string;
  track_id: string;
  position: number;
  added_at: Date | string;
}

function mapItem(row: RawItemRow, track: Track | null): PlaylistItem {
  return {
    id: row.id,
    playlistId: row.playlist_id,
    trackId: row.track_id,
    position: row.position,
    addedAt: requiredIso(row.added_at),
    track,
  };
}

/**
 * The playlist row, or 404. Mutating callers pass `forUpdate` so the row lock serialises the
 * read-modify-write that follows (`count(*)` then `INSERT`, or a `±1` position shift): without
 * it two concurrent writers read the same count and write the same position, and
 * `playlist_items` has no unique constraint on `(playlist_id, position)` to catch it. It is the
 * same row lock `UPDATE playlists SET updated_at = now()` already takes at the end of each
 * mutation, acquired before the read instead of after it.
 */
async function requirePlaylistRow(
  sql: Sql,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<RawPlaylistRow> {
  const rows = await sql<RawPlaylistRow[]>`
    SELECT p.id, p.name, p.description, p.is_smart, p.rules, p.created_at, p.updated_at
    FROM playlists p WHERE p.id = ${id}
    ${options.forUpdate ? sql`FOR UPDATE` : sql``}
  `;
  if (!rows[0]) {
    throw errors.notFound('The requested playlist does not exist.', { resource: 'playlist', id });
  }
  return rows[0];
}

export async function listPlaylistItems(
  sql: Sql,
  playlistId: string,
  query: PlaylistItemQuery,
): Promise<{ items: PlaylistItem[]; nextCursor: string | null }> {
  const playlist = await requirePlaylistRow(sql, playlistId);

  if (playlist.is_smart) {
    if (!playlist.rules) return { items: [], nextCursor: null };
    const fingerprint = queryFingerprint({ playlistId, smart: true, limit: query.limit });
    let offset = 0;
    if (query.cursor) {
      const payload = decodeCursor(query.cursor, fingerprint);
      offset = Number(payload.k ?? 0);
      if (!Number.isInteger(offset) || offset < 0) {
        throw errors.invalidRequest('The cursor is not valid for this playlist.');
      }
    }
    const condition = rulesCondition(sql, playlist.rules);
    const rows = await sql<{ id: string; added_at: Date | string }[]>`
      SELECT t.id, t.added_at
      ${SMART_FROM(sql)}
      WHERE ${condition}
      ORDER BY t.title_key, t.id
    `;
    const slice = rows.slice(offset, offset + query.limit);
    const tracks = await getTracksByIds(sql, slice.map((row) => row.id));
    const byId = new Map(tracks.map((track) => [track.id, track]));
    const items: PlaylistItem[] = slice.map((row, index) => ({
      id: row.id,
      playlistId,
      trackId: row.id,
      position: offset + index,
      addedAt: requiredIso(row.added_at),
      track: byId.get(row.id) ?? null,
    }));
    const nextOffset = offset + query.limit;
    return {
      items,
      nextCursor:
        nextOffset < rows.length
          ? encodeCursor({ k: nextOffset, id: slice[slice.length - 1]?.id ?? '', q: fingerprint })
          : null,
    };
  }

  const fingerprint = queryFingerprint({ playlistId, smart: false });
  const conditions: Fragment[] = [sql`pi.playlist_id = ${playlistId}`];
  if (query.cursor) {
    const payload = decodeCursor(query.cursor, fingerprint);
    const position = Number(payload.k ?? 0);
    conditions.push(sql`(
      pi.position > ${position}
      OR (pi.position = ${position} AND pi.id > ${payload.id})
    )`);
  }
  const rows = await sql<RawItemRow[]>`
    SELECT pi.id, pi.playlist_id, pi.track_id, pi.position, pi.added_at
    FROM playlist_items pi
    WHERE ${joinFragments(sql, conditions, sql`AND`)}
    ORDER BY pi.position ASC, pi.id ASC
    LIMIT ${query.limit + 1}
  `;
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const tracks = await getTracksByIds(sql, page.map((row) => row.track_id));
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const last = page[page.length - 1];
  return {
    items: page.map((row) => mapItem(row, byId.get(row.track_id) ?? null)),
    nextCursor:
      hasMore && last
        ? encodeCursor({ k: last.position, id: last.id, q: fingerprint })
        : null,
  };
}

async function mutationItems(
  sql: Sql,
  playlistId: string,
  itemIds: string[],
): Promise<PlaylistItem[]> {
  if (itemIds.length === 0) return [];
  const rows = await sql<RawItemRow[]>`
    SELECT pi.id, pi.playlist_id, pi.track_id, pi.position, pi.added_at
    FROM playlist_items pi
    WHERE pi.playlist_id = ${playlistId} AND pi.id IN ${sql(itemIds)}
    ORDER BY pi.position ASC, pi.id ASC
  `;
  return rows.map((row) => mapItem(row, null));
}

async function playlistItemCount(sql: Sql, playlistId: string): Promise<number> {
  const rows = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM playlist_items WHERE playlist_id = ${playlistId}
  `;
  return Number(rows[0]?.count ?? 0);
}

export async function addPlaylistItemsTx(
  tx: Sql,
  playlistId: string,
  input: PlaylistItemsAdd,
): Promise<{ playlistId: string; itemCount: number; items: PlaylistItem[] }> {
  const playlist = await requirePlaylistRow(tx as unknown as Sql, playlistId, { forUpdate: true });
  if (playlist.is_smart) {
    throw errors.conflict('Smart playlists are computed from rules and are read-only.', {
      reason: 'smart_playlist_read_only',
    });
  }

  const existing = await tx<{ track_id: string }[]>`
    SELECT id FROM tracks WHERE id IN ${tx(input.trackIds)}
  `;
  if (existing.length !== new Set(input.trackIds).size) {
    throw errors.validation('One or more tracks do not exist.', {
      fields: [{ path: 'trackIds', message: 'unknown track id' }],
    });
  }

  const countRows = await tx<{ count: number; max: number | null }[]>`
    SELECT count(*)::int AS count, max(position) AS max
    FROM playlist_items WHERE playlist_id = ${playlistId}
  `;
  const count = Number(countRows[0]?.count ?? 0);
  const position = input.position ?? count;
  if (position > count) {
    throw errors.invalidRequest('position is beyond the end of the playlist.', {
      reason: 'position_out_of_range',
    });
  }

  if (position < count) {
    await tx`
      UPDATE playlist_items SET position = position + ${input.trackIds.length}
      WHERE playlist_id = ${playlistId} AND position >= ${position}
    `;
  }

  const ids: string[] = [];
  for (let index = 0; index < input.trackIds.length; index += 1) {
    const itemId = uuidv7();
    ids.push(itemId);
    await tx`
      INSERT INTO playlist_items (id, playlist_id, track_id, position)
      VALUES (${itemId}, ${playlistId}, ${input.trackIds[index]!}, ${position + index})
    `;
  }
  await tx`UPDATE playlists SET updated_at = now() WHERE id = ${playlistId}`;

  return {
    playlistId,
    itemCount: await playlistItemCount(tx as unknown as Sql, playlistId),
    items: await mutationItems(tx as unknown as Sql, playlistId, ids),
  };
}

export async function addPlaylistItems(
  sql: Sql,
  playlistId: string,
  input: PlaylistItemsAdd,
): Promise<{ playlistId: string; itemCount: number; items: PlaylistItem[] }> {
  return sql.begin(async (tx) =>
    addPlaylistItemsTx(tx as unknown as Sql, playlistId, input),
  );
}

async function replacePlaylistItemsTx(
  tx: Sql,
  playlistId: string,
  input: PlaylistItemsReplace,
): Promise<{ playlistId: string; itemCount: number; items: PlaylistItem[] }> {
  const playlist = await requirePlaylistRow(tx as unknown as Sql, playlistId, { forUpdate: true });
  if (playlist.is_smart) {
    throw errors.conflict('Smart playlists are computed from rules and are read-only.', {
      reason: 'smart_playlist_read_only',
    });
  }

  const current = await tx<{ id: string }[]>`
    SELECT id FROM playlist_items WHERE playlist_id = ${playlistId}
  `;
  const currentIds = new Set(current.map((row) => row.id));
  const requested = new Set(input.itemIds);
  if (currentIds.size !== requested.size || [...requested].some((id) => !currentIds.has(id))) {
    throw errors.conflict('The supplied item ids are not a permutation of the playlist.', {
      reason: 'playlist_items_mismatch',
    });
  }

  // Two-phase update: offset all positions first so no intermediate state is
  // ever a duplicate of a final one.
  await tx`
    UPDATE playlist_items SET position = -1 - position WHERE playlist_id = ${playlistId}
  `;
  for (let index = 0; index < input.itemIds.length; index += 1) {
    await tx`
      UPDATE playlist_items SET position = ${index}
      WHERE playlist_id = ${playlistId} AND id = ${input.itemIds[index]!}
    `;
  }
  await tx`UPDATE playlists SET updated_at = now() WHERE id = ${playlistId}`;

  return {
    playlistId,
    itemCount: input.itemIds.length,
    items: await mutationItems(tx as unknown as Sql, playlistId, input.itemIds),
  };
}

export async function replacePlaylistItems(
  sql: Sql,
  playlistId: string,
  input: PlaylistItemsReplace,
): Promise<{ playlistId: string; itemCount: number; items: PlaylistItem[] }> {
  return sql.begin(async (tx) =>
    replacePlaylistItemsTx(tx as unknown as Sql, playlistId, input),
  );
}

async function removePlaylistItemTx(
  tx: Sql,
  playlistId: string,
  itemId: string,
): Promise<void> {
  const playlist = await requirePlaylistRow(tx as unknown as Sql, playlistId, { forUpdate: true });
  if (playlist.is_smart) {
    throw errors.conflict('Smart playlists are computed from rules and are read-only.', {
      reason: 'smart_playlist_read_only',
    });
  }
  const rows = await tx<{ position: number }[]>`
    DELETE FROM playlist_items
    WHERE id = ${itemId} AND playlist_id = ${playlistId}
    RETURNING position
  `;
  const removed = rows[0];
  if (!removed) return;
  await tx`
    UPDATE playlist_items SET position = position - 1
    WHERE playlist_id = ${playlistId} AND position > ${removed.position}
  `;
  await tx`UPDATE playlists SET updated_at = now() WHERE id = ${playlistId}`;
}

export async function removePlaylistItem(
  sql: Sql,
  playlistId: string,
  itemId: string,
): Promise<void> {
  await sql.begin(async (tx) =>
    removePlaylistItemTx(tx as unknown as Sql, playlistId, itemId),
  );
}

/**
 * Replay a queued batch of playlist mutations (ADR-0007, M3) in one transaction: every
 * operation applies in array order or the batch rolls back whole, so a failed replay leaves
 * no half-applied queue behind. A failed batch stores no idempotency key (the claiming
 * transaction rolls back with the work), so the corrected batch may be resent under the same
 * key or a new one. An error raised by an operation carries `details.index`, the position
 * of the failing operation in the batch, so the client can correct that queued edit.
 * Duplicate *delivery* of a successful batch is the caller's `Idempotency-Key` concern:
 * the route claims the key inside this transaction (`withIdempotencyTransactional`), so a
 * concurrent duplicate waits, then reads the stored result without re-entering here.
 *
 * `playlistId` on any operation after a `create_playlist` may be that create's client-side
 * `clientId`; it is resolved against the creates applied earlier in this same batch, and
 * then replaced by the server id in the result.
 */
export async function replayPlaylistMutationsTx(
  txSql: Sql,
  operations: PlaylistMutation[],
): Promise<{ appliedCount: number; results: PlaylistMutationResult[] }> {
  const byClientId = new Map<string, string>();
  const resolve = (playlistId: string): string => byClientId.get(playlistId) ?? playlistId;
  const results: PlaylistMutationResult[] = [];

  for (let index = 0; index < operations.length; index += 1) {
      const operation = operations[index]!;
      const base: { index: number; type: PlaylistMutation['type'] } = {
        index,
        type: operation.type,
      };
      try {
        switch (operation.type) {
        case 'create_playlist': {
          const playlist = await createPlaylist(txSql, {
            name: operation.playlist.name,
            description: operation.playlist.description,
            isSmart: operation.playlist.isSmart === true,
            rules: operation.playlist.rules,
          });
          if (operation.clientId) byClientId.set(operation.clientId, playlist.id);
          results.push({
            ...base,
            playlistId: playlist.id,
            clientId: operation.clientId ?? null,
            itemCount: playlist.itemCount,
            items: [],
          });
          break;
        }
        case 'patch_playlist': {
          const playlistId = resolve(operation.playlistId);
          const playlist = await patchPlaylist(txSql, playlistId, operation.playlist);
          results.push({
            ...base,
            playlistId,
            clientId: null,
            itemCount: playlist.itemCount,
            items: [],
          });
          break;
        }
        case 'add_items': {
          const playlistId = resolve(operation.playlistId);
          const mutation = await addPlaylistItemsTx(txSql, playlistId, {
            trackIds: operation.trackIds,
            position: operation.position,
          });
          results.push({
            ...base,
            playlistId,
            clientId: null,
            itemCount: mutation.itemCount,
            items: mutation.items,
          });
          break;
        }
        case 'replace_items': {
          const playlistId = resolve(operation.playlistId);
          const mutation = await replacePlaylistItemsTx(txSql, playlistId, {
            itemIds: operation.itemIds,
          });
          results.push({
            ...base,
            playlistId,
            clientId: null,
            itemCount: mutation.itemCount,
            items: mutation.items,
          });
          break;
        }
        case 'remove_item': {
          const playlistId = resolve(operation.playlistId);
          await removePlaylistItemTx(txSql, playlistId, operation.itemId);
          const playlist = (await getPlaylist(txSql, playlistId)) as Playlist;
          results.push({
            ...base,
            playlistId,
            clientId: null,
            itemCount: playlist.itemCount,
            items: [],
          });
          break;
        }
        case 'delete_playlist': {
          const playlistId = resolve(operation.playlistId);
          await deletePlaylist(txSql, playlistId);
          results.push({ ...base, playlistId, clientId: null, itemCount: 0, items: [] });
          break;
        }
        }
      } catch (error) {
        if (error instanceof ApiError) {
          throw new ApiError(error.status, error.code, error.message, {
            ...error.details,
            index,
          }, error.headers);
        }
        throw error;
      }
    }

  return { appliedCount: results.length, results };
}

export async function replayPlaylistMutations(
  sql: Sql,
  operations: PlaylistMutation[],
): Promise<{ appliedCount: number; results: PlaylistMutationResult[] }> {
  return sql.begin(async (tx) =>
    replayPlaylistMutationsTx(tx as unknown as Sql, operations),
  );
}

import type { Sql } from './client.js';

/**
 * The read side of `organise library`, shared by the API's dry-run and the
 * worker's apply so the two cannot disagree about which rows are candidates.
 * Columns are explicit (AGENTS.md §5): `SELECT *` would start returning
 * `search_doc` the day someone adds a column.
 */
export interface OrganiseTrackRow {
  id: string;
  file_path: string;
  title: string;
  track_no: number;
  disc_no: number;
  container: string;
  album_title: string;
  album_artist_name: string;
}

export async function listOrganiseTrackRows(sql: Sql): Promise<OrganiseTrackRow[]> {
  return sql<OrganiseTrackRow[]>`
    SELECT t.id,
           t.file_path,
           t.title,
           t.track_no,
           t.disc_no,
           t.container,
           al.title AS album_title,
           ar.name AS album_artist_name
    FROM tracks t
    JOIN albums al ON al.id = t.album_id
    JOIN artists ar ON ar.id = al.album_artist_id
    ORDER BY t.id
  `;
}

/**
 * Points the index at the moved file. `file_path` is unique, and the planner
 * already folded all destinations, so a violation here means the planner was
 * bypassed — let it throw and fail the entry instead of hiding it.
 */
export async function setTrackFilePath(
  sql: Sql,
  trackId: string,
  filePath: string,
): Promise<boolean> {
  const rows = await sql<{ id: string }[]>`
    UPDATE tracks
    SET file_path = ${filePath},
        updated_at = now()
    WHERE id = ${trackId}
    RETURNING id
  `;
  return rows.length > 0;
}

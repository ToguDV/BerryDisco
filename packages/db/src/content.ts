import type { Sql } from './client.js';

/**
 * Resolve a file digest to a track, current bytes first and superseded bytes
 * second (ADR-0015). Tag write-back changes `tracks.sha256`, so a copy of the
 * file taken before an edit must still resolve to the same row instead of
 * creating a duplicate.
 */
export async function findTrackIdByContentHash(
  sql: Sql,
  sha256: string,
): Promise<string | null> {
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM tracks WHERE sha256 = ${sha256}
    UNION ALL
    SELECT track_id AS id FROM track_content_hashes WHERE sha256 = ${sha256}
    LIMIT 1
  `;
  return rows[0]?.id ?? null;
}

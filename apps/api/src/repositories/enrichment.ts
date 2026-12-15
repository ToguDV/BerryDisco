import type {
  AlbumEnrichment,
  ArtistEnrichment,
  MetadataEnrichment,
  TrackEnrichment,
} from '@berrydisco/contracts';
import { jsonValue, type Sql } from '@berrydisco/db';
import { iso } from '../lib/time.js';

export type EnrichmentEntityType = 'artist' | 'album' | 'track';

interface StoredEnrichmentRow {
  payload: unknown;
  fetched_at: Date | string;
}

/**
 * Decodes one stored `metadata_enrichments` row into the contract shape. The `fetched_at`
 * column is authoritative; a payload written by this module also carries the matching ISO
 * string, so a row always renders the exact openapi fields.
 */
export function decodeStoredEnrichment<T extends MetadataEnrichment>(
  payload: unknown,
  fetchedAt: Date | string | null | undefined,
): T | null {
  if (payload === null || payload === undefined) return null;
  let parsed: unknown = payload;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return null;
    }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const payloadTimestamp =
    typeof record.fetchedAt === 'string' && !Number.isNaN(Date.parse(record.fetchedAt))
      ? record.fetchedAt
      : null;
  const timestamp = payloadTimestamp ?? iso(fetchedAt) ?? null;
  if (!timestamp) return null;
  return { ...record, fetchedAt: timestamp } as T;
}

export function getEnrichment(
  sql: Sql,
  entityType: 'artist',
  entityId: string,
): Promise<ArtistEnrichment | null>;
export function getEnrichment(
  sql: Sql,
  entityType: 'album',
  entityId: string,
): Promise<AlbumEnrichment | null>;
export function getEnrichment(
  sql: Sql,
  entityType: 'track',
  entityId: string,
): Promise<TrackEnrichment | null>;
export async function getEnrichment(
  sql: Sql,
  entityType: EnrichmentEntityType,
  entityId: string,
): Promise<MetadataEnrichment | null> {
  const rows = await sql<StoredEnrichmentRow[]>`
    SELECT payload, fetched_at
    FROM metadata_enrichments
    WHERE entity_type = ${entityType} AND entity_id = ${entityId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  return decodeStoredEnrichment<MetadataEnrichment>(row.payload, row.fetched_at);
}

export async function upsertEnrichment(
  sql: Sql,
  entityType: EnrichmentEntityType,
  entityId: string,
  enrichment: MetadataEnrichment,
): Promise<void> {
  const fetchedAt = new Date(enrichment.fetchedAt);
  if (Number.isNaN(fetchedAt.getTime())) {
    throw new Error('enrichment fetchedAt is not a valid timestamp');
  }
  await sql`
    INSERT INTO metadata_enrichments
      (entity_type, entity_id, source, musicbrainz_id, payload, fetched_at)
    VALUES (
      ${entityType}, ${entityId}, ${enrichment.source}, ${enrichment.musicbrainzId},
      ${sql.json(jsonValue(enrichment))}, ${fetchedAt}
    )
    ON CONFLICT (entity_type, entity_id) DO UPDATE SET
      source = EXCLUDED.source,
      musicbrainz_id = EXCLUDED.musicbrainz_id,
      payload = EXCLUDED.payload,
      fetched_at = EXCLUDED.fetched_at
  `;
}

export interface ArtistEnrichmentSource {
  name: string;
}

export async function getArtistEnrichmentSource(
  sql: Sql,
  id: string,
): Promise<ArtistEnrichmentSource | null> {
  const rows = await sql<ArtistEnrichmentSource[]>`
    SELECT name FROM artists WHERE id = ${id} LIMIT 1
  `;
  return rows[0] ?? null;
}

export interface AlbumEnrichmentSource {
  title: string;
  artist: string;
}

export async function getAlbumEnrichmentSource(
  sql: Sql,
  id: string,
): Promise<AlbumEnrichmentSource | null> {
  const rows = await sql<AlbumEnrichmentSource[]>`
    SELECT al.title, aa.name AS artist
    FROM albums al
    JOIN artists aa ON aa.id = al.album_artist_id
    WHERE al.id = ${id}
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export interface TrackEnrichmentSource {
  title: string;
  artist: string;
}

export async function getTrackEnrichmentSource(
  sql: Sql,
  id: string,
): Promise<TrackEnrichmentSource | null> {
  const rows = await sql<TrackEnrichmentSource[]>`
    SELECT t.title,
           COALESCE((
             SELECT a.name
             FROM track_artists ta
             JOIN artists a ON a.id = ta.artist_id
             WHERE ta.track_id = t.id
             ORDER BY ta.position, a.name
             LIMIT 1
           ), aa.name) AS artist
    FROM tracks t
    JOIN albums al ON al.id = t.album_id
    JOIN artists aa ON aa.id = al.album_artist_id
    WHERE t.id = ${id}
    LIMIT 1
  `;
  return rows[0] ?? null;
}

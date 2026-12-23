import type {
  AlbumEnrichment,
  ArtistEnrichment,
  MetadataEnrichment,
  TrackEnrichment,
} from '@berrydisco/contracts';
import { isUuid, jsonValue, type Sql, type Tx } from '@berrydisco/db';
import { isArtistImageContentType } from './image.js';

function iso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export type EnrichmentEntityType = 'artist' | 'album' | 'track';

export type EnrichmentAttemptOutcome = 'not_found' | 'unavailable';

/** A `not_found` attempt suppresses the sweep for 30 days; an `unavailable` attempt for 15 minutes. */
export const ENRICHMENT_NOT_FOUND_RETRY_MS = 30 * 24 * 60 * 60 * 1000;
export const ENRICHMENT_UNAVAILABLE_RETRY_MS = 15 * 60 * 1000;

export function enrichmentAttemptRetryMs(outcome: EnrichmentAttemptOutcome): number {
  return outcome === 'not_found'
    ? ENRICHMENT_NOT_FOUND_RETRY_MS
    : ENRICHMENT_UNAVAILABLE_RETRY_MS;
}

export function isEnrichmentAttemptFresh(
  outcome: EnrichmentAttemptOutcome,
  attemptedAt: Date | string,
  now: Date = new Date(),
): boolean {
  const attempted = attemptedAt instanceof Date ? attemptedAt : new Date(attemptedAt);
  if (Number.isNaN(attempted.getTime())) return false;
  return now.getTime() - attempted.getTime() < enrichmentAttemptRetryMs(outcome);
}


interface StoredEnrichmentRow {
  payload: unknown;
  fetched_at: Date | string;
}

const STORED_STRING_FIELDS = new Set(['name', 'title']);
const STORED_NULLABLE_STRING_FIELDS = new Set([
  'sortName',
  'type',
  'area',
  'beginDate',
  'endDate',
  'disambiguation',
  'artistCredit',
  'firstReleaseDate',
  'primaryType',
  'description',
  'wikipediaUrl',
]);
const STORED_STRING_ARRAY_LIMITS: Record<string, number> = {
  tags: 20,
  aliases: 20,
  genres: 20,
  members: 20,
  secondaryTypes: 20,
  isrcs: 50,
};
const STORED_MAX_TEXT_LENGTH = 2048;
const STORED_MAX_LINK_LENGTH = 2048;
const STORED_MAX_LINKS = 10;
const STORED_DESCRIPTION_LIMIT = 1200;

function storedText(value: unknown, maxLength = STORED_MAX_TEXT_LENGTH): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) return null;
  return value;
}

function storedLinkUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > STORED_MAX_LINK_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === '') return null;
  return url.toString();
}

function sanitizeStoredLinks(value: unknown): Array<{ type: string; url: string }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const links: Array<{ type: string; url: string }> = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const type = typeof record.type === 'string' ? record.type.trim() : '';
    const url = storedLinkUrl(record.url);
    if (!type || type.length > 64 || !url) continue;
    links.push({ type, url });
    if (links.length >= STORED_MAX_LINKS) break;
  }
  return links;
}

function sanitizeStoredImage(
  value: unknown,
  requireSource = false,
): { contentType: string; sha256: string; source?: 'wikimedia' | 'deezer' } | undefined {
  if (value === null) return undefined;
  if (value === undefined || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.contentType !== 'string' || !isArtistImageContentType(record.contentType)) {
    return undefined;
  }
  if (typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(record.sha256)) {
    return undefined;
  }
  const source = record.source === 'wikimedia' || record.source === 'deezer' ? record.source : undefined;
  if (requireSource && source === undefined) return undefined;
  return {
    contentType: record.contentType,
    sha256: record.sha256,
    ...(source === undefined ? {} : { source }),
  };
}

function storedCount(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  return undefined;
}

function sanitizeStoredPopularity(
  value: unknown,
): { fans: number | null; albums: number | null; source: 'deezer' } | undefined {
  if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (record.source !== 'deezer') return undefined;
  const fans = storedCount(record.fans);
  const albums = storedCount(record.albums);
  if (fans === undefined || albums === undefined) return undefined;
  return { fans, albums, source: 'deezer' };
}

/**
 * Decodes and sanitises one stored `metadata_enrichments` row into the contract shape. The
 * `fetched_at` column is authoritative; a payload written by this module also carries the
 * matching ISO string, so a row always renders the exact openapi fields. Unknown keys and
 * fields with the wrong type are dropped, so one corrupt/legacy row cannot crash a detail read
 * or reach the renderer as a non-contract value (`SECURITY.md` §7.6).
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
  const timestamp = iso(fetchedAt) ?? payloadTimestamp ?? null;
  if (!timestamp) return null;

  const decoded: Record<string, unknown> = {};
  if (record.source === 'musicbrainz' || record.source === 'deezer') {
    decoded.source = record.source;
  }
  if (Object.hasOwn(record, 'musicbrainzId')) {
    const value = record.musicbrainzId;
    if (value === null) decoded.musicbrainzId = null;
    else if (typeof value === 'string' && isUuid(value)) decoded.musicbrainzId = value;
  }
  if (Object.hasOwn(record, 'deezerId')) {
    const value = record.deezerId;
    if (value === null) decoded.deezerId = null;
    else if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1) {
      decoded.deezerId = value;
    }
  }
  if (Object.hasOwn(record, 'descriptionSource')) {
    const value = record.descriptionSource;
    if (value === null) decoded.descriptionSource = null;
    else if (value === 'wikipedia' || value === 'wikidata') decoded.descriptionSource = value;
  }
  for (const field of STORED_STRING_FIELDS) {
    if (!Object.hasOwn(record, field)) continue;
    const value = record[field];
    if (typeof value !== 'string' || value.length === 0 || value.length > STORED_MAX_TEXT_LENGTH) {
      continue;
    }
    decoded[field] = value;
  }
  for (const field of STORED_NULLABLE_STRING_FIELDS) {
    if (!Object.hasOwn(record, field)) continue;
    const value = record[field];
    if (value === null) {
      decoded[field] = null;
      continue;
    }
    const maxLength = field === 'description' ? STORED_DESCRIPTION_LIMIT : STORED_MAX_TEXT_LENGTH;
    const text = storedText(value, maxLength);
    if (text !== null) decoded[field] = text;
  }
  for (const [field, limit] of Object.entries(STORED_STRING_ARRAY_LIMITS)) {
    if (!Object.hasOwn(record, field)) continue;
    const value = record[field];
    if (!Array.isArray(value)) continue;
    const strings = value
      .filter((entry): entry is string => storedText(entry) !== null)
      .slice(0, limit);
    decoded[field] = strings;
  }
  if (Object.hasOwn(record, 'links')) {
    const links = sanitizeStoredLinks(record.links);
    if (links !== undefined) decoded.links = links;
  }
  if (Object.hasOwn(record, 'popularity')) {
    const popularity = sanitizeStoredPopularity(record.popularity);
    if (popularity !== undefined) decoded.popularity = popularity;
    else if (record.popularity === null) decoded.popularity = null;
  }
  if (Object.hasOwn(record, 'image')) {
    const image = sanitizeStoredImage(record.image);
    if (image !== undefined) decoded.image = image;
    else if (record.image === null) decoded.image = null;
  }
  if (Object.hasOwn(record, 'cover')) {
    const cover = sanitizeStoredImage(record.cover, true);
    if (cover !== undefined) decoded.cover = cover;
    else if (record.cover === null) decoded.cover = null;
  }
  if (Object.hasOwn(record, 'lengthMs')) {
    const value = record.lengthMs;
    if (value === null) decoded.lengthMs = null;
    else if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
      decoded.lengthMs = value;
    }
  }
  decoded.fetchedAt = timestamp;
  return Object.keys(decoded).length > 1 ? (decoded as T) : null;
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
  sql: Sql | Tx,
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

/**
 * Locks the referenced entity row for the rest of the transaction. The share lock conflicts
 * with DELETE, so a concurrent entity deletion either commits before this check (and we return
 * false instead of writing an orphan cache row) or waits until the enrichment upsert commits
 * and then removes the row with the entity.
 */
export async function lockEnrichmentEntity(
  tx: Tx,
  entityType: EnrichmentEntityType,
  entityId: string,
): Promise<boolean> {
  switch (entityType) {
    case 'artist': {
      const rows = await tx<{ id: string }[]>`
        SELECT id FROM artists WHERE id = ${entityId} FOR KEY SHARE
      `;
      return rows.length > 0;
    }
    case 'album': {
      const rows = await tx<{ id: string }[]>`
        SELECT id FROM albums WHERE id = ${entityId} FOR KEY SHARE
      `;
      return rows.length > 0;
    }
    case 'track': {
      const rows = await tx<{ id: string }[]>`
        SELECT id FROM tracks WHERE id = ${entityId} FOR KEY SHARE
      `;
      return rows.length > 0;
    }
  }
}

/**
 * Persists one enrichment only while the entity row still exists, in a short transaction that
 * locks the row with `FOR KEY SHARE` before upserting. Returns false when the entity was deleted
 * while the lookup was in flight.
 */
export async function storeEnrichmentIfEntityExists(
  sql: Sql,
  entityType: EnrichmentEntityType,
  entityId: string,
  enrichment: MetadataEnrichment,
): Promise<boolean> {
  return sql.begin(async (tx) => {
    if (!(await lockEnrichmentEntity(tx, entityType, entityId))) return false;
    await upsertEnrichment(tx, entityType, entityId, enrichment);
    return true;
  });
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


/**
 * Records the latest failed lookup outcome for an entity so the background sweep does not
 * hammer MusicBrainz for an entity that has no match (30-day window) or whose lookup was
 * unavailable (15-minute window). One row per entity, replaced on every attempt (ADR-0027).
 * The entity row is locked `FOR KEY SHARE` in the same short transaction, so a concurrent
 * delete either commits first (returns false, no orphan row) or waits and removes the row
 * with the entity.
 */
export async function recordEnrichmentAttempt(
  sql: Sql,
  entityType: EnrichmentEntityType,
  entityId: string,
  outcome: EnrichmentAttemptOutcome,
  attemptedAt: Date = new Date(),
): Promise<boolean> {
  return sql.begin(async (tx) => {
    if (!(await lockEnrichmentEntity(tx, entityType, entityId))) return false;
    await tx`
      INSERT INTO metadata_enrichment_attempts (entity_type, entity_id, outcome, attempted_at)
      VALUES (${entityType}, ${entityId}, ${outcome}, ${attemptedAt})
      ON CONFLICT (entity_type, entity_id) DO UPDATE SET
        outcome = EXCLUDED.outcome,
        attempted_at = EXCLUDED.attempted_at
    `;
    return true;
  });
}

/** Clears a previous failed attempt when a lookup succeeds or the entity is deleted. */
export async function clearEnrichmentAttempt(
  sql: Sql | Tx,
  entityType: EnrichmentEntityType,
  entityId: string,
): Promise<void> {
  await sql`
    DELETE FROM metadata_enrichment_attempts
    WHERE entity_type = ${entityType} AND entity_id = ${entityId}
  `;
}

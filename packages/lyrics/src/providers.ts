/**
 * Public lyrics providers (ADR-0032, `docs/SECURITY.md` §6.6).
 *
 * Chain: LRCLIB primary (`https://lrclib.net`, keyless, synced LRC + plain text, exact
 * `/api/get` lookup with a ±2 s duration tolerance plus a strict-name `/api/search` fallback) and
 * lyrics.ovh (`https://api.lyrics.ovh`, keyless, plain text) when LRCLIB has no match or is
 * unavailable. Every request goes through the shared guarded HTTP client from
 * `@berrydisco/enrichment` with its own process-wide 1 req/s limiter and the
 * `BerryDisco/<version> (<contact>)` User-Agent LRCLIB asks for.
 *
 * Only the track's stored title, credited artist and duration leave the server; no album title,
 * library id, file path, audio or listening history is sent.
 */
import {
  berryDiscoUserAgent,
  createSafeEnrichmentHttpClient,
  EnrichmentUnavailableError,
  matchNames,
  SerializedRateLimiter,
  type EnrichmentDnsLookup,
  type EnrichmentUnavailableReason,
  type OutboundTransport,
  type SafeEnrichmentHttpClient,
} from '@berrydisco/enrichment';
import { LYRICS_MAX_PLAIN_CHARS, LYRICS_MAX_SYNCED_CHARS, sanitizeLyricsText } from './text.js';

export const LRCLIB_BASE_URL = 'https://lrclib.net';
export const LYRICS_OVH_BASE_URL = 'https://api.lyrics.ovh';
/** LRCLIB matches a duration within ±2 s (documented on `/api/get`); the search fallback keeps the same bound. */
export const LYRICS_DURATION_TOLERANCE_MS = 2_000;
export const LYRICS_MIN_REQUEST_INTERVAL_MS = 1_000;

/** Process-wide limiter shared by every real lyrics lookup (LRCLIB + lyrics.ovh, 1 req/s). */
export const globalLyricsRateLimiter = new SerializedRateLimiter(LYRICS_MIN_REQUEST_INTERVAL_MS);

export type LyricsSource = 'lrclib' | 'lyricsovh';

export interface LyricsSourceTrack {
  title: string;
  artist: string;
  /** Track duration in milliseconds; 0 when unknown. */
  durationMs: number;
}

export interface LyricsResult {
  source: LyricsSource;
  providerId: number | null;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
}

export class LyricsNotFoundError extends Error {
  constructor(message = 'No lyrics match was found.') {
    super(message);
    this.name = 'LyricsNotFoundError';
  }
}

export type LyricsUnavailableReason = EnrichmentUnavailableReason;

export class LyricsUnavailableError extends Error {
  readonly reason: LyricsUnavailableReason;

  constructor(reason: LyricsUnavailableReason, message = 'Lyrics provider did not answer.') {
    super(message);
    this.name = 'LyricsUnavailableError';
    this.reason = reason;
  }
}

export interface LyricsWarning {
  stage: LyricsSource;
  reason: string;
}

export interface LyricsFetcherOptions {
  /** Contact embedded in the `BerryDisco/<version> (<contact>)` User-Agent. */
  contact: string;
  /** Test seam: a fully built guarded client (its headers and limiter are then the caller's). */
  client?: SafeEnrichmentHttpClient;
  dnsLookup?: EnrichmentDnsLookup;
  transport?: OutboundTransport;
  rateLimiter?: SerializedRateLimiter;
  timeoutMs?: number;
  maxBytes?: number;
  sleep?: (ms: number) => Promise<void>;
  onWarning?: (warning: LyricsWarning) => void;
}

export interface LyricsFetcher {
  lookup(track: LyricsSourceTrack): Promise<LyricsResult>;
}

// ---------------------------------------------------------------------------
// URL builders
// ---------------------------------------------------------------------------

/** `duration` as whole seconds in LRCLIB's accepted 1–3600 range, or null when unknown/out of range. */
export function lrclibDurationSeconds(durationMs: number): number | null {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  const seconds = Math.round(durationMs / 1000);
  if (seconds < 1 || seconds > 3600) return null;
  return seconds;
}

export function buildLrclibGetUrl(track: LyricsSourceTrack): URL {
  const url = new URL('/api/get', LRCLIB_BASE_URL);
  url.searchParams.set('track_name', track.title);
  url.searchParams.set('artist_name', track.artist);
  const seconds = lrclibDurationSeconds(track.durationMs);
  if (seconds !== null) url.searchParams.set('duration', String(seconds));
  return url;
}

export function buildLrclibSearchUrl(track: LyricsSourceTrack): URL {
  const url = new URL('/api/search', LRCLIB_BASE_URL);
  url.searchParams.set('track_name', track.title);
  url.searchParams.set('artist_name', track.artist);
  return url;
}

export function buildLyricsOvhUrl(track: LyricsSourceTrack): URL {
  const artist = encodeURIComponent(track.artist);
  const title = encodeURIComponent(track.title);
  return new URL(`/v1/${artist}/${title}`, LYRICS_OVH_BASE_URL);
}

// ---------------------------------------------------------------------------
// Response validation and matching
// ---------------------------------------------------------------------------

interface LrclibRecord {
  providerId: number;
  trackName: string;
  artistName: string;
  durationSeconds: number;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
}

function invalidResponse(): LyricsUnavailableError {
  return new LyricsUnavailableError('invalid_response');
}

function parseLrclibRecord(value: unknown): LrclibRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidResponse();
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'number' || !Number.isSafeInteger(record.id) || record.id <= 0) {
    throw invalidResponse();
  }
  if (typeof record.trackName !== 'string' || record.trackName.length === 0) throw invalidResponse();
  if (typeof record.artistName !== 'string' || record.artistName.length === 0) throw invalidResponse();
  if (
    typeof record.duration !== 'number' ||
    !Number.isFinite(record.duration) ||
    record.duration < 0
  ) {
    throw invalidResponse();
  }
  if (typeof record.instrumental !== 'boolean') throw invalidResponse();
  if (
    record.plainLyrics !== null &&
    record.plainLyrics !== undefined &&
    typeof record.plainLyrics !== 'string'
  ) {
    throw invalidResponse();
  }
  if (
    record.syncedLyrics !== null &&
    record.syncedLyrics !== undefined &&
    typeof record.syncedLyrics !== 'string'
  ) {
    throw invalidResponse();
  }
  return {
    providerId: record.id,
    trackName: record.trackName,
    artistName: record.artistName,
    durationSeconds: record.duration,
    instrumental: record.instrumental,
    plainLyrics: sanitizeLyricsText(record.plainLyrics, LYRICS_MAX_PLAIN_CHARS),
    syncedLyrics: sanitizeLyricsText(record.syncedLyrics, LYRICS_MAX_SYNCED_CHARS),
  };
}

function recordMatchesTrack(record: LrclibRecord, track: LyricsSourceTrack): boolean {
  return matchNames(record.trackName, track.title) && matchNames(record.artistName, track.artist);
}

function durationDistanceMs(record: LrclibRecord, track: LyricsSourceTrack): number {
  if (!(track.durationMs > 0)) return 0;
  return Math.abs(record.durationSeconds * 1000 - track.durationMs);
}

function recordIsUsable(record: LrclibRecord): boolean {
  return record.instrumental || record.plainLyrics !== null || record.syncedLyrics !== null;
}

function toLrclibResult(record: LrclibRecord): LyricsResult | null {
  if (!recordIsUsable(record)) return null;
  return {
    source: 'lrclib',
    providerId: record.providerId,
    instrumental: record.instrumental,
    plainLyrics: record.plainLyrics,
    syncedLyrics: record.syncedLyrics,
  };
}

function asLyricsUnavailable(error: unknown): LyricsUnavailableError {
  if (error instanceof LyricsUnavailableError) return error;
  if (error instanceof EnrichmentUnavailableError) return new LyricsUnavailableError(error.reason);
  throw error;
}

// ---------------------------------------------------------------------------
// Provider lookups
// ---------------------------------------------------------------------------

/**
 * LRCLIB: exact `/api/get` first (a 404 is a normal miss), then `/api/search` when the exact
 * endpoint misses, answers a different recording or fails the strict name check. Candidates are
 * accepted only on exact normalised title + artist and within ±2 s of the stored duration;
 * synced results win over plain ones, then the closest duration, then the lowest LRCLIB id.
 */
export async function lookupLrclib(
  client: SafeEnrichmentHttpClient,
  track: LyricsSourceTrack,
): Promise<LyricsResult | null> {
  let exact: LrclibRecord | null = null;
  try {
    exact = parseLrclibRecord(await client.fetchJson(buildLrclibGetUrl(track)));
  } catch (error) {
    if (error instanceof EnrichmentUnavailableError && error.statusCode === 404) {
      exact = null;
    } else {
      throw asLyricsUnavailable(error);
    }
  }
  if (
    exact &&
    recordMatchesTrack(exact, track) &&
    durationDistanceMs(exact, track) <= LYRICS_DURATION_TOLERANCE_MS
  ) {
    const result = toLrclibResult(exact);
    if (result) return result;
  }

  let payload: unknown;
  try {
    payload = await client.fetchJson(buildLrclibSearchUrl(track));
  } catch (error) {
    throw asLyricsUnavailable(error);
  }
  if (!Array.isArray(payload)) throw invalidResponse();
  const candidates: { record: LrclibRecord; result: LyricsResult }[] = [];
  for (const entry of payload) {
    const record = parseLrclibRecord(entry);
    if (!recordMatchesTrack(record, track)) continue;
    if (durationDistanceMs(record, track) > LYRICS_DURATION_TOLERANCE_MS) continue;
    const result = toLrclibResult(record);
    if (result) candidates.push({ record, result });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const synced =
      Number(b.result.syncedLyrics !== null) - Number(a.result.syncedLyrics !== null);
    if (synced !== 0) return synced;
    const distance =
      durationDistanceMs(a.record, track) - durationDistanceMs(b.record, track);
    if (distance !== 0) return distance;
    return a.record.providerId - b.record.providerId;
  });
  return candidates[0]!.result;
}

/** lyrics.ovh: `GET /v1/{artist}/{title}` → `{lyrics}` (plain text); 404 is a normal miss. */
export async function lookupLyricsOvh(
  client: SafeEnrichmentHttpClient,
  track: LyricsSourceTrack,
): Promise<LyricsResult | null> {
  let payload: unknown;
  try {
    payload = await client.fetchJson(buildLyricsOvhUrl(track));
  } catch (error) {
    if (error instanceof EnrichmentUnavailableError && error.statusCode === 404) return null;
    throw asLyricsUnavailable(error);
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalidResponse();
  }
  const lyrics = sanitizeLyricsText(
    (payload as Record<string, unknown>).lyrics,
    LYRICS_MAX_PLAIN_CHARS,
  );
  if (lyrics === null) return null;
  return {
    source: 'lyricsovh',
    providerId: null,
    instrumental: false,
    plainLyrics: lyrics,
    syncedLyrics: null,
  };
}

/**
 * Builds the LRCLIB → lyrics.ovh fallback chain. A provider failure is reported to the caller only
 * when no provider produced lyrics: `LyricsNotFoundError` when every provider answered "no match",
 * `LyricsUnavailableError` when at least one failed and none succeeded. A warning per failed
 * provider carries stable identifiers only (stage and reason), never the URL or upstream body.
 */
export function createLyricsFetcher(options: LyricsFetcherOptions): LyricsFetcher {
  const client =
    options.client ??
    createSafeEnrichmentHttpClient({
      headers: { 'User-Agent': berryDiscoUserAgent(options.contact) },
      rateLimiter: options.rateLimiter ?? globalLyricsRateLimiter,
      ...(options.dnsLookup ? { dnsLookup: options.dnsLookup } : {}),
      ...(options.transport ? { transport: options.transport } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
      ...(options.sleep ? { sleep: options.sleep } : {}),
    });
  const onWarning = options.onWarning;

  return {
    async lookup(track: LyricsSourceTrack): Promise<LyricsResult> {
      let unavailable: LyricsUnavailableError | null = null;
      try {
        const result = await lookupLrclib(client, track);
        if (result) return result;
      } catch (error) {
        unavailable = asLyricsUnavailable(error);
        onWarning?.({ stage: 'lrclib', reason: unavailable.reason });
      }
      try {
        const result = await lookupLyricsOvh(client, track);
        if (result) return result;
      } catch (error) {
        unavailable = asLyricsUnavailable(error);
        onWarning?.({ stage: 'lyricsovh', reason: unavailable.reason });
      }
      if (unavailable) throw unavailable;
      throw new LyricsNotFoundError();
    },
  };
}

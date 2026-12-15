import { lookup as dnsLookupPromise } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import {
  SERVER_VERSION,
  type AlbumEnrichment,
  type ArtistEnrichment,
  type TrackEnrichment,
} from '@berrydisco/contracts';

/**
 * Opt-in outbound metadata enrichment (ADR-0024, docs/SECURITY.md §6.6).
 *
 * Everything that leaves the process goes through `createSafeEnrichmentHttpClient`: HTTPS only,
 * exact host allow-list, every resolved address public (checked per redirect hop), at most two
 * redirects, 5 s timeout, 10 MiB response cap, one serialized request per second and a
 * `BerryDisco/<version> (<contact>)` User-Agent. Lookups send only the stored entity names.
 */

export const ENRICHMENT_ALLOWED_HOSTS = ['musicbrainz.org', 'coverartarchive.org'] as const;
export const ENRICHMENT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
export const ENRICHMENT_MAX_REDIRECTS = 2;
export const ENRICHMENT_TIMEOUT_MS = 5_000;
export const ENRICHMENT_MIN_REQUEST_INTERVAL_MS = 1_000;
export const ENRICHMENT_MAX_TAGS = 20;

export type EnrichmentUnavailableReason =
  | 'invalid_url'
  | 'blocked_scheme'
  | 'credentials_not_allowed'
  | 'blocked_host'
  | 'blocked_port'
  | 'blocked_address'
  | 'dns_error'
  | 'timeout'
  | 'response_too_large'
  | 'too_many_redirects'
  | 'invalid_redirect'
  | 'http_error'
  | 'invalid_json'
  | 'invalid_response'
  | 'transport_error';

export class EnrichmentNotFoundError extends Error {
  constructor(message = 'No MusicBrainz match was found.') {
    super(message);
    this.name = 'EnrichmentNotFoundError';
  }
}

export class EnrichmentUnavailableError extends Error {
  readonly reason: EnrichmentUnavailableReason;

  constructor(
    reason: EnrichmentUnavailableReason,
    message = 'MusicBrainz did not answer.',
  ) {
    super(message);
    this.name = 'EnrichmentUnavailableError';
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------
// Pure policy helpers
// ---------------------------------------------------------------------------

export function isAllowedEnrichmentHost(host: string): boolean {
  return (ENRICHMENT_ALLOWED_HOSTS as readonly string[]).includes(host.toLowerCase());
}

/**
 * Validates the scheme, credentials, host and port of one outbound URL. DNS and IP addressing
 * are validated separately for every hop by `resolvePublicAddress()`.
 */
export function validateEnrichmentUrl(input: string | URL): URL {
  let url: URL;
  try {
    url = input instanceof URL ? new URL(input.toString()) : new URL(input);
  } catch {
    throw new EnrichmentUnavailableError('invalid_url');
  }
  if (url.protocol !== 'https:') throw new EnrichmentUnavailableError('blocked_scheme');
  if (url.username !== '' || url.password !== '') {
    throw new EnrichmentUnavailableError('credentials_not_allowed');
  }
  if (!isAllowedEnrichmentHost(url.hostname)) {
    throw new EnrichmentUnavailableError('blocked_host');
  }
  if (url.port !== '' && url.port !== '443') {
    throw new EnrichmentUnavailableError('blocked_port');
  }
  return url;
}

function parseIpv4(value: string): [number, number, number, number] | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    octets.push(octet);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function isPublicIpv4(octets: [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  // 0.0.0.0/8 unspecified / "this network".
  if (a === 0) return false;
  // 10.0.0.0/8 private.
  if (a === 10) return false;
  // 100.64.0.0/10 CGNAT shared address space.
  if (a === 100 && b >= 64 && b <= 127) return false;
  // 127.0.0.0/8 loopback.
  if (a === 127) return false;
  // 169.254.0.0/16 link-local.
  if (a === 169 && b === 254) return false;
  // 172.16.0.0/12 private.
  if (a === 172 && b >= 16 && b <= 31) return false;
  // 192.0.0.0/24 IETF protocol assignments, 192.0.2.0/24 documentation.
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  // 192.88.99.0/24 deprecated 6to4 relay anycast.
  if (a === 192 && b === 88 && c === 99) return false;
  // 192.168.0.0/16 private.
  if (a === 192 && b === 168) return false;
  // 198.18.0.0/15 benchmarking.
  if (a === 198 && (b === 18 || b === 19)) return false;
  // 198.51.100.0/24 and 203.0.113.0/24 documentation.
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  // 224.0.0.0/4 multicast and 240.0.0.0/4 reserved (including 255.255.255.255).
  if (a >= 224) return false;
  return true;
}

function parseIpv6(input: string): number[] | null {
  let value = input.toLowerCase();
  if (value === '' || value.includes('%')) return null;

  // Fold an embedded dotted IPv4 tail into two hextets so the rest of the parser is uniform.
  const v4Match = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value);
  if (v4Match) {
    const v4 = parseIpv4(v4Match[1]!);
    if (!v4) return null;
    const prefix = value.slice(0, value.length - v4Match[1]!.length);
    if (!prefix.endsWith(':')) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    value = `${prefix}${hi}:${lo}`;
  }

  const doubleColon = value.indexOf('::');
  if (doubleColon !== value.lastIndexOf('::')) return null;

  let head: string[];
  let tail: string[];
  if (doubleColon >= 0) {
    const left = value.slice(0, doubleColon);
    const right = value.slice(doubleColon + 2);
    head = left === '' ? [] : left.split(':');
    tail = right === '' ? [] : right.split(':');
    if (head.length + tail.length > 7) return null;
  } else {
    const parts = value.split(':');
    if (parts.length !== 8) return null;
    head = parts;
    tail = [];
  }

  const groups: number[] = [];
  for (const group of [...head, ...tail]) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    groups.push(parseInt(group, 16));
  }
  if (doubleColon >= 0) {
    const missing = 8 - groups.length;
    groups.splice(head.length, 0, ...Array.from({ length: missing }, () => 0));
  }
  return groups.length === 8 ? groups : null;
}

function isPublicIpv6(groups: number[]): boolean {
  const g = groups as [number, number, number, number, number, number, number, number];
  // :: unspecified and ::1 loopback.
  if (g.every((part) => part === 0)) return false;
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 1) {
    return false;
  }
  // fc00::/7 unique local addresses.
  if ((g[0] & 0xfe00) === 0xfc00) return false;
  // fe80::/10 link-local.
  if ((g[0] & 0xffc0) === 0xfe80) return false;
  // fec0::/10 deprecated site-local.
  if ((g[0] & 0xffc0) === 0xfec0) return false;
  // ff00::/8 multicast.
  if ((g[0] & 0xff00) === 0xff00) return false;
  // ::ffff:0:0/96 IPv4-mapped and ::/96 IPv4-compatible: rejected outright so the
  // guard cannot be bypassed by a mapped loopback/private form.
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0) {
    if (g[4] === 0xffff || (g[4] === 0 && (g[5] === 0xffff || g[5] === 0))) return false;
  }
  // 2001:db8::/32 documentation.
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false;
  // 100::/64 discard-only.
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return false;
  return true;
}

/**
 * True only for globally routable unicast addresses. IPv4 private/loopback/link-local/CGNAT/
 * unspecified/multicast/reserved and IPv6 loopback/ULA/link-local/multicast/IPv4-mapped forms
 * all return false, as do malformed inputs.
 */
export function isPublicIpAddress(value: string): boolean {
  if (value.includes(':')) {
    const groups = parseIpv6(value);
    return groups !== null && isPublicIpv6(groups);
  }
  const octets = parseIpv4(value);
  return octets !== null && isPublicIpv4(octets);
}

// ---------------------------------------------------------------------------
// DNS, transport and HTTP guard
// ---------------------------------------------------------------------------

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type EnrichmentDnsLookup = (hostname: string) => Promise<ResolvedAddress[]>;

const defaultDnsLookup: EnrichmentDnsLookup = async (hostname) => {
  const results = await dnsLookupPromise(hostname, { all: true });
  return results.map((entry) => ({ address: entry.address, family: entry.family }));
};

export async function resolvePublicAddress(
  hostname: string,
  dnsLookup: EnrichmentDnsLookup = defaultDnsLookup,
): Promise<ResolvedAddress> {
  let resolved: ResolvedAddress[];
  try {
    resolved = await dnsLookup(hostname);
  } catch {
    throw new EnrichmentUnavailableError('dns_error');
  }
  if (!Array.isArray(resolved) || resolved.length === 0) {
    throw new EnrichmentUnavailableError('dns_error');
  }
  for (const entry of resolved) {
    if (typeof entry?.address !== 'string' || !isPublicIpAddress(entry.address)) {
      throw new EnrichmentUnavailableError('blocked_address');
    }
  }
  const first = resolved[0]!;
  return { address: first.address, family: first.address.includes(':') ? 6 : 4 };
}

export interface OutboundHttpRequest {
  url: URL;
  address: string;
  family: number;
  headers: Record<string, string>;
  timeoutMs: number;
  signal: AbortSignal;
}

export interface OutboundHttpResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: AsyncIterable<Uint8Array>;
  destroy: () => void;
}

export type OutboundTransport = (request: OutboundHttpRequest) => Promise<OutboundHttpResponse>;

const defaultTransport: OutboundTransport = ({
  url,
  address,
  headers,
  signal,
}) =>
  new Promise<OutboundHttpResponse>((resolve, reject) => {
    let settled = false;
    const request = httpsRequest(
      {
        protocol: 'https:',
        hostname: address,
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { ...headers, Host: url.host },
        // SNI and certificate identity use the allow-listed hostname while the socket connects
        // to the address validated above: no second DNS resolution, no rebinding window.
        // The deadline is enforced by the caller's abort signal + timer (a socket timeout here
        // would race the 5 s timeout error classification).
        servername: url.hostname,
        signal,
      },
      (response) => {
        if (settled) {
          response.destroy();
          return;
        }
        settled = true;
        const body = (async function* () {
          let completed = false;
          try {
            for await (const chunk of response) {
              yield chunk as Uint8Array;
            }
            completed = true;
          } finally {
            if (!completed) response.destroy();
          }
        })();
        resolve({
          statusCode: response.statusCode ?? 0,
          headers: response.headers as Record<string, string | string[] | undefined>,
          body,
          destroy: () => {
            response.destroy();
            request.destroy();
          },
        });
      },
    );
    request.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    request.end();
  });

// ---------------------------------------------------------------------------
// Serialized 1 request/second limiter
// ---------------------------------------------------------------------------

export interface RateLimiterClock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

const defaultRateLimiterClock: RateLimiterClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Serializes outbound requests and spaces request starts by at least `minIntervalMs`
 * (ADR-0024 / SECURITY §6.6: one request per second, globally).
 */
export class SerializedRateLimiter {
  private tail: Promise<void> = Promise.resolve();
  private lastStartedAt: number | null = null;

  constructor(
    private readonly minIntervalMs = ENRICHMENT_MIN_REQUEST_INTERVAL_MS,
    private readonly clock: RateLimiterClock = defaultRateLimiterClock,
  ) {}

  schedule<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      if (this.lastStartedAt !== null) {
        const waitMs = this.lastStartedAt + this.minIntervalMs - this.clock.now();
        if (waitMs > 0) await this.clock.sleep(waitMs);
      }
      this.lastStartedAt = this.clock.now();
      return task();
    });
    // Keep the chain alive even when a task rejects; callers receive their own rejection.
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export function createSerializedRateLimiter(
  minIntervalMs = ENRICHMENT_MIN_REQUEST_INTERVAL_MS,
  clock: RateLimiterClock = defaultRateLimiterClock,
): SerializedRateLimiter {
  return new SerializedRateLimiter(minIntervalMs, clock);
}

/** Process-wide limiter shared by every real MusicBrainz lookup. */
export const globalEnrichmentRateLimiter = new SerializedRateLimiter();

function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    if (Array.isArray(value)) return value[0];
    return value;
  }
  return undefined;
}

async function readBodyCapped(
  response: OutboundHttpResponse,
  maxBytes: number,
): Promise<Buffer> {
  const declared = headerValue(response.headers, 'content-length');
  if (declared !== undefined) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > maxBytes) {
      response.destroy();
      throw new EnrichmentUnavailableError('response_too_large');
    }
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of response.body) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += bytes.length;
      if (total > maxBytes) {
        response.destroy();
        throw new EnrichmentUnavailableError('response_too_large');
      }
      chunks.push(bytes);
    }
  } catch (error) {
    response.destroy();
    if (error instanceof EnrichmentUnavailableError) throw error;
    throw new EnrichmentUnavailableError('transport_error');
  }
  return Buffer.concat(chunks);
}

export interface SafeEnrichmentHttpClientOptions {
  dnsLookup?: EnrichmentDnsLookup;
  transport?: OutboundTransport;
  rateLimiter?: SerializedRateLimiter;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
}

export interface SafeEnrichmentHttpClient {
  fetchText(url: string | URL): Promise<string>;
  fetchJson(url: string | URL): Promise<unknown>;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function createSafeEnrichmentHttpClient(
  options: SafeEnrichmentHttpClientOptions = {},
): SafeEnrichmentHttpClient {
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  const transport = options.transport ?? defaultTransport;
  const rateLimiter = options.rateLimiter ?? globalEnrichmentRateLimiter;
  const timeoutMs = options.timeoutMs ?? ENRICHMENT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? ENRICHMENT_MAX_RESPONSE_BYTES;
  const maxRedirects = options.maxRedirects ?? ENRICHMENT_MAX_REDIRECTS;
  const baseHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers ?? {}),
  };

  async function fetchHop(url: URL): Promise<{ statusCode: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
    return rateLimiter.schedule(async () => {
      const controller = new AbortController();
      let response: OutboundHttpResponse | undefined;
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          response?.destroy();
          reject(new EnrichmentUnavailableError('timeout'));
        }, timeoutMs);
      });

      const work = (async () => {
        const resolved = await resolvePublicAddress(url.hostname, dnsLookup);
        const hopResponse = await transport({
          url,
          address: resolved.address,
          family: resolved.family,
          headers: baseHeaders,
          timeoutMs,
          signal: controller.signal,
        });
        response = hopResponse;
        const body = await readBodyCapped(hopResponse, maxBytes);
        return {
          statusCode: hopResponse.statusCode,
          headers: hopResponse.headers,
          body,
        };
      })();

      try {
        return await Promise.race([work, timeoutPromise]);
      } catch (error) {
        response?.destroy();
        if (error instanceof EnrichmentUnavailableError) throw error;
        throw new EnrichmentUnavailableError(timedOut ? 'timeout' : 'transport_error');
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    });
  }

  async function fetchText(input: string | URL): Promise<string> {
    let current = validateEnrichmentUrl(input);
    let redirects = 0;
    for (;;) {
      const response = await fetchHop(current);
      if (REDIRECT_STATUSES.has(response.statusCode)) {
        const location = headerValue(response.headers, 'location');
        if (!location) throw new EnrichmentUnavailableError('invalid_redirect');
        if (redirects >= maxRedirects) {
          throw new EnrichmentUnavailableError('too_many_redirects');
        }
        redirects += 1;
        let target: URL;
        try {
          target = new URL(location, current);
        } catch {
          throw new EnrichmentUnavailableError('invalid_redirect');
        }
        // Re-validate scheme, credentials and allow-list on every hop; the next `fetchHop`
        // resolves and validates the target's addresses again.
        current = validateEnrichmentUrl(target);
        continue;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new EnrichmentUnavailableError('http_error');
      }
      return response.body.toString('utf8');
    }
  }

  async function fetchJson(input: string | URL): Promise<unknown> {
    const text = await fetchText(input);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new EnrichmentUnavailableError('invalid_json');
    }
  }

  return { fetchText, fetchJson };
}

// ---------------------------------------------------------------------------
// MusicBrainz lookups and mapping
// ---------------------------------------------------------------------------

export function escapeLuceneValue(value: string): string {
  // Escape every Lucene reserved character (including & and |) so a value can never close the
  // surrounding quoted phrase or introduce a query operator.
  return value.replace(/([+\-!&|(){}[\]^"~*?:\\/])/g, '\\$1');
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  throw new EnrichmentUnavailableError('invalid_response');
}

function asOptionalRecord(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function requireString(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new EnrichmentUnavailableError('invalid_response');
  }
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function mapTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names = new Set<string>();
  for (const entry of value) {
    const record = asOptionalRecord(entry);
    const name = record?.name;
    if (typeof name === 'string' && name.length > 0) names.add(name);
  }
  return [...names].sort().slice(0, ENRICHMENT_MAX_TAGS);
}

function mapStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function mapArtistCredit(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const names: string[] = [];
  for (const entry of value) {
    const record = asOptionalRecord(entry);
    if (!record) continue;
    const artist = asOptionalRecord(record.artist);
    const creditName =
      typeof record.name === 'string' && record.name.length > 0 ? record.name : null;
    const artistName =
      typeof artist?.name === 'string' && artist.name.length > 0 ? artist.name : null;
    const name = creditName ?? artistName;
    if (name) names.push(name);
  }
  return names.length > 0 ? names.join(', ') : null;
}

function earliestReleaseDate(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  let earliest: string | null = null;
  for (const entry of value) {
    const record = asOptionalRecord(entry);
    const date = record?.date;
    if (typeof date !== 'string') continue;
    const trimmed = date.trim();
    if (!trimmed) continue;
    if (earliest === null || trimmed < earliest) earliest = trimmed;
  }
  return earliest;
}

export function mapArtistEnrichment(lookup: unknown, fetchedAt: string): ArtistEnrichment {
  const record = asRecord(lookup);
  const area = asOptionalRecord(record.area);
  const lifeSpan = asOptionalRecord(record['life-span']);
  return {
    source: 'musicbrainz',
    musicbrainzId: requireString(record.id),
    name: requireString(record.name),
    sortName: nullableString(record['sort-name']),
    type: nullableString(record.type),
    area: nullableString(area?.name),
    beginDate: nullableString(lifeSpan?.begin),
    endDate: nullableString(lifeSpan?.end),
    disambiguation: nullableString(record.disambiguation),
    tags: mapTags(record.tags),
    fetchedAt,
  };
}

export function mapAlbumEnrichment(lookup: unknown, fetchedAt: string): AlbumEnrichment {
  const record = asRecord(lookup);
  return {
    source: 'musicbrainz',
    musicbrainzId: requireString(record.id),
    title: requireString(record.title),
    artistCredit: mapArtistCredit(record['artist-credit']),
    firstReleaseDate: nullableString(record['first-release-date']),
    primaryType: nullableString(record['primary-type']),
    secondaryTypes: mapStringArray(record['secondary-types']),
    tags: mapTags(record.tags),
    fetchedAt,
  };
}

export function mapTrackEnrichment(lookup: unknown, fetchedAt: string): TrackEnrichment {
  const record = asRecord(lookup);
  const length = record.length;
  return {
    source: 'musicbrainz',
    musicbrainzId: requireString(record.id),
    title: requireString(record.title),
    artistCredit: mapArtistCredit(record['artist-credit']),
    lengthMs: typeof length === 'number' && Number.isFinite(length) ? length : null,
    firstReleaseDate: earliestReleaseDate(record.releases),
    isrcs: mapStringArray(record.isrcs),
    tags: mapTags(record.tags),
    fetchedAt,
  };
}

export function musicBrainzUserAgent(contact: string): string {
  return `BerryDisco/${SERVER_VERSION} (${contact.trim()})`;
}

export function buildMusicBrainzSearchUrl(entityPath: string, query: string): URL {
  const url = new URL(`https://musicbrainz.org/ws/2/${entityPath}`);
  url.searchParams.set('query', query);
  url.searchParams.set('fmt', 'json');
  url.searchParams.set('limit', '1');
  return url;
}

export function buildMusicBrainzLookupUrl(
  entityPath: string,
  mbid: string,
  include: string,
): URL {
  const url = new URL(
    `https://musicbrainz.org/ws/2/${entityPath}/${encodeURIComponent(mbid)}`,
  );
  url.searchParams.set('inc', include);
  url.searchParams.set('fmt', 'json');
  return url;
}

function firstSearchResultId(
  response: unknown,
  collectionKey: 'artists' | 'release-groups' | 'recordings',
): string {
  const record = asRecord(response);
  const collection = record[collectionKey];
  if (!Array.isArray(collection)) throw new EnrichmentUnavailableError('invalid_response');
  if (collection.length === 0) throw new EnrichmentNotFoundError();
  const first = asOptionalRecord(collection[0]);
  const id = first?.id;
  if (typeof id !== 'string' || id.length === 0) {
    throw new EnrichmentUnavailableError('invalid_response');
  }
  return id;
}

export interface Enricher {
  lookupArtist(input: { name: string }): Promise<ArtistEnrichment>;
  lookupAlbum(input: { title: string; artist: string }): Promise<AlbumEnrichment>;
  lookupTrack(input: { title: string; artist: string }): Promise<TrackEnrichment>;
}

export interface MusicBrainzEnricherOptions {
  contact: string;
  client?: SafeEnrichmentHttpClient;
  dnsLookup?: EnrichmentDnsLookup;
  transport?: OutboundTransport;
  rateLimiter?: SerializedRateLimiter;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  now?: () => Date;
}

export function createMusicBrainzEnricher(options: MusicBrainzEnricherOptions): Enricher {
  const client =
    options.client ??
    createSafeEnrichmentHttpClient({
      dnsLookup: options.dnsLookup,
      transport: options.transport,
      rateLimiter: options.rateLimiter,
      timeoutMs: options.timeoutMs,
      maxBytes: options.maxBytes,
      maxRedirects: options.maxRedirects,
      headers: { 'User-Agent': musicBrainzUserAgent(options.contact) },
    });
  const now = options.now ?? (() => new Date());

  return {
    async lookupArtist({ name }) {
      const search = await client.fetchJson(
        buildMusicBrainzSearchUrl('artist', `artist:"${escapeLuceneValue(name)}"`),
      );
      const mbid = firstSearchResultId(search, 'artists');
      const lookup = await client.fetchJson(
        buildMusicBrainzLookupUrl('artist', mbid, 'tags url-rels'),
      );
      return mapArtistEnrichment(lookup, now().toISOString());
    },

    async lookupAlbum({ title, artist }) {
      const query = `releasegroup:"${escapeLuceneValue(title)}" AND artist:"${escapeLuceneValue(artist)}"`;
      const search = await client.fetchJson(buildMusicBrainzSearchUrl('release-group', query));
      const mbid = firstSearchResultId(search, 'release-groups');
      const lookup = await client.fetchJson(
        buildMusicBrainzLookupUrl('release-group', mbid, 'artist-credits tags'),
      );
      return mapAlbumEnrichment(lookup, now().toISOString());
    },

    async lookupTrack({ title, artist }) {
      const query = `recording:"${escapeLuceneValue(title)}" AND artist:"${escapeLuceneValue(artist)}"`;
      const search = await client.fetchJson(buildMusicBrainzSearchUrl('recording', query));
      const mbid = firstSearchResultId(search, 'recordings');
      const lookup = await client.fetchJson(
        buildMusicBrainzLookupUrl('recording', mbid, 'artist-credits isrcs tags releases'),
      );
      return mapTrackEnrichment(lookup, now().toISOString());
    },
  };
}

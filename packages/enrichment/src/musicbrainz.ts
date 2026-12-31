import { lookup as dnsLookupPromise } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import {
  SERVER_VERSION,
  type AlbumEnrichment,
  type ArtistEnrichment,
  type TrackEnrichment,
} from '@berrydisco/contracts';
import { isUuid } from '@berrydisco/db';
import {
  ARTIST_IMAGE_CONTENT_TYPES,
  ENRICHMENT_MAX_ARTIST_IMAGE_BYTES,
  isArtistImageContentType,
  sha256Hex,
  sniffImageContentType,
  type ArtistImageDownload,
} from './image.js';
import { matchNames } from './normalize.js';

/**
 * Outbound metadata enrichment (ADR-0024, ADR-0026, ADR-0027) and song lyrics (ADR-0032,
 * docs/SECURITY.md §6.6).
 *
 * Everything that leaves the process goes through `createSafeEnrichmentHttpClient`: HTTPS only,
 * exact host allow-list, every resolved address public (checked per redirect hop), at most two
 * redirects, 5 s timeout, 10 MiB response cap, one serialized request per second and a
 * `BerryDisco/<version> (<contact>)` User-Agent. Lookups send only the stored entity names.
 */

export const ENRICHMENT_ALLOWED_HOSTS = [
  'musicbrainz.org',
  'coverartarchive.org',
  'en.wikipedia.org',
  'es.wikipedia.org',
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
  'www.wikidata.org',
  'api.deezer.com',
  'cdn-images.dzcdn.net',
  // Song lyrics providers (ADR-0032): LRCLIB primary, lyrics.ovh fallback.
  'lrclib.net',
  'api.lyrics.ovh',
] as const;
export const WIKIMEDIA_IMAGE_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org'] as const;
export const DEEZER_IMAGE_HOSTS = ['cdn-images.dzcdn.net'] as const;
export const SUPPORTED_WIKIPEDIA_LANGUAGES = ['en', 'es'] as const;
export type WikipediaLanguage = (typeof SUPPORTED_WIKIPEDIA_LANGUAGES)[number];
export const ENRICHMENT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
export const ENRICHMENT_MAX_IMAGE_BYTES = ENRICHMENT_MAX_ARTIST_IMAGE_BYTES;
/**
 * MusicBrainz intermittently answers 503 from public load balancers; retry transient
 * statuses a bounded number of times (each retry still goes through the 1 req/s limiter).
 */
export const ENRICHMENT_TRANSIENT_ATTEMPTS = 4;
const TRANSIENT_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);
export const ENRICHMENT_MAX_ARTIST_DESCRIPTION_CHARS = 1200;
export const ENRICHMENT_MAX_ALIASES = 20;
export const ENRICHMENT_MAX_GENRES = 20;
export const ENRICHMENT_MAX_MEMBERS = 20;
export const ENRICHMENT_MAX_LINKS = 10;
export const ENRICHMENT_MAX_REDIRECTS = 2;
export const ENRICHMENT_TIMEOUT_MS = 5_000;
export const ENRICHMENT_MIN_REQUEST_INTERVAL_MS = 1_000;
export const ENRICHMENT_MAX_TAGS = 20;

export type EnrichmentUnavailableReason =
  | 'invalid_url'
  | 'invalid_image'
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
  constructor(message = 'No metadata match was found.') {
    super(message);
    this.name = 'EnrichmentNotFoundError';
  }
}

export class EnrichmentUnavailableError extends Error {
  readonly reason: EnrichmentUnavailableReason;
  /**
   * Final HTTP status when the request reached the upstream and answered non-2xx, so callers can
   * distinguish a `404` no-match from a provider failure without parsing the message.
   */
  readonly statusCode?: number;

  constructor(
    reason: EnrichmentUnavailableReason,
    message = 'Metadata provider did not answer.',
    statusCode?: number,
  ) {
    super(message);
    this.name = 'EnrichmentUnavailableError';
    this.reason = reason;
    if (statusCode !== undefined) this.statusCode = statusCode;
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
  // Global unicast is 2000::/3 (RFC 4291). Everything else is special-purpose or unallocated
  // for public lookups: unspecified/loopback, IPv4-mapped/compatible, NAT64 (64:ff9b::/96 and
  // 64:ff9b:1::/48), discard-only 100::/64, SRv6 5f00::/16, ULA, link-local, deprecated
  // site-local and multicast.
  if ((g[0] & 0xe000) !== 0x2000) return false;
  // 2001::/23 IETF protocol assignments: Teredo (2001::/32), benchmarking (2001:2::/48),
  // ORCHID (2001:10::/28), ORCHIDv2 (2001:20::/28) and the other assigned sub-ranges.
  if (g[0] === 0x2001 && (g[1] & 0xfe00) === 0) return false;
  // 2001:db8::/32 documentation.
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false;
  // 2002::/16 6to4: rejected outright, including embedded public IPv4 forms.
  if (g[0] === 0x2002) return false;
  // 3fff::/20 documentation.
  if (g[0] === 0x3fff && (g[1] & 0xf000) === 0) return false;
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
        // Never reuse a pooled keep-alive connection: MusicBrainz's load balancer can pin one
        // TCP connection to a backend that answers 503, which would make every retry fail on
        // the same socket. One connection per outbound request (at most 1 req/s anyway).
        servername: url.hostname,
        agent: false,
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
  /** Retry backoff sleeper; tests pass a no-op to keep retry cases instant. */
  sleep?: (ms: number) => Promise<void>;
}

export interface FetchBytesOptions {
  maxBytes?: number;
  accept?: string;
  headers?: Record<string, string>;
}

export interface FetchedBytes {
  bytes: Buffer;
  contentType: string | null;
  url: URL;
}

export interface SafeEnrichmentHttpClient {
  fetchText(url: string | URL): Promise<string>;
  fetchJson(url: string | URL): Promise<unknown>;
  fetchBytes(url: string | URL, options?: FetchBytesOptions): Promise<FetchedBytes>;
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
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const baseHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers ?? {}),
  };

  async function fetchHop(
    url: URL,
    maxResponseBytes: number,
    requestHeaders: Record<string, string>,
  ): Promise<{ statusCode: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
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
          headers: requestHeaders,
          timeoutMs,
          signal: controller.signal,
        });
        response = hopResponse;
        const body = await readBodyCapped(hopResponse, maxResponseBytes);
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

  async function fetchBytes(
    input: string | URL,
    options: FetchBytesOptions = {},
  ): Promise<FetchedBytes> {
    const requestMaxBytes = options.maxBytes ?? maxBytes;
    const requestHeaders: Record<string, string> = {
      ...baseHeaders,
      ...(options.accept ? { Accept: options.accept } : {}),
      ...(options.headers ?? {}),
    };
    let current = validateEnrichmentUrl(input);
    let redirects = 0;
    let attempt = 1;
    for (;;) {
      const response = await fetchHop(current, requestMaxBytes, requestHeaders);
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
        if (
          TRANSIENT_HTTP_STATUSES.has(response.statusCode) &&
          attempt < ENRICHMENT_TRANSIENT_ATTEMPTS
        ) {
          const retryAfterHeader = headerValue(response.headers, 'retry-after');
          const retryAfterSeconds =
            retryAfterHeader !== undefined && /^\d{1,2}$/.test(retryAfterHeader.trim())
              ? Number(retryAfterHeader.trim())
              : null;
          const backoffMs = Math.min(8000, 1000 * 2 ** (attempt - 1));
          const retryAfterMs =
            retryAfterSeconds !== null ? Math.min(10_000, retryAfterSeconds * 1000) : 0;
          await sleep(Math.max(backoffMs, retryAfterMs));
          attempt += 1;
          continue;
        }
        throw new EnrichmentUnavailableError('http_error', undefined, response.statusCode);
      }
      return {
        bytes: response.body,
        contentType: headerValue(response.headers, 'content-type') ?? null,
        url: current,
      };
    }
  }

  async function fetchText(input: string | URL): Promise<string> {
    const response = await fetchBytes(input);
    return response.bytes.toString('utf8');
  }

  async function fetchJson(input: string | URL): Promise<unknown> {
    const text = await fetchText(input);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new EnrichmentUnavailableError('invalid_json');
    }
  }

  return { fetchText, fetchJson, fetchBytes };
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

function requireUuid(value: unknown): string {
  if (!isUuid(value)) throw new EnrichmentUnavailableError('invalid_response');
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

function mapNamedList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  const names = new Set<string>();
  for (const entry of value) {
    if (typeof entry === 'string' && entry.length > 0) {
      names.add(entry);
      continue;
    }
    const record = asOptionalRecord(entry);
    const name = record?.name;
    if (typeof name === 'string' && name.length > 0) names.add(name);
  }
  return [...names].sort().slice(0, max);
}

const ENRICHMENT_LINK_TYPE_MAP: Record<string, string> = {
  'official homepage': 'homepage',
  wikipedia: 'wikipedia',
  wikidata: 'wikidata',
  discogs: 'discogs',
  spotify: 'spotify',
  youtube: 'youtube',
  instagram: 'instagram',
  bandcamp: 'bandcamp',
};

/**
 * MusicBrainz files most streaming/social URLs under generic relation types (`free streaming`,
 * `streaming`, `social network`). Normalise them by host so the client shows a known service
 * label and only curated, openable hosts are kept.
 */
const LINK_HOST_TYPES: ReadonlyArray<[string, string]> = [
  ['open.spotify.com', 'spotify'],
  ['spotify.com', 'spotify'],
  ['music.apple.com', 'apple-music'],
  ['itunes.apple.com', 'apple-music'],
  ['deezer.com', 'deezer'],
  ['tidal.com', 'tidal'],
  ['soundcloud.com', 'soundcloud'],
  ['youtube.com', 'youtube'],
  ['youtu.be', 'youtube'],
  ['instagram.com', 'instagram'],
  ['facebook.com', 'facebook'],
  ['twitter.com', 'x'],
  ['x.com', 'x'],
  ['tiktok.com', 'tiktok'],
  ['bandcamp.com', 'bandcamp'],
];

const HOST_MAPPED_RELATION_TYPES = new Set(['free streaming', 'streaming', 'social network']);

function linkTypeFor(url: string, relationType: string | null): string | null {
  if (relationType && ENRICHMENT_LINK_TYPE_MAP[relationType]) {
    return ENRICHMENT_LINK_TYPE_MAP[relationType]!;
  }
  if (!relationType || !HOST_MAPPED_RELATION_TYPES.has(relationType)) return null;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const [domain, type] of LINK_HOST_TYPES) {
    if (host === domain || host.endsWith(`.${domain}`)) return type;
  }
  return null;
}

const LINK_TYPE_PRIORITY: Record<string, number> = {
  wikipedia: 0,
  wikidata: 0,
  homepage: 0,
  discogs: 1,
  spotify: 2,
};

/** Absolute `http:`/`https:` URL with no credentials, or null. Never fetched by the server. */
function safeExternalLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return null;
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

function mapLinks(relations: unknown): Array<{ type: string; url: string }> {
  if (!Array.isArray(relations)) return [];
  const links: Array<{ type: string; url: string; priority: number }> = [];
  const seen = new Set<string>();
  for (const entry of relations) {
    const record = asOptionalRecord(entry);
    if (!record) continue;
    const relationType =
      typeof record.type === 'string' ? record.type.trim().toLowerCase() : null;
    const urlRecord = asOptionalRecord(record.url);
    const url = safeExternalLink(urlRecord?.resource);
    if (!url) continue;
    const normalizedType = linkTypeFor(url, relationType);
    if (!normalizedType) continue;
    const key = `${normalizedType}\u0000${url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      type: normalizedType,
      url,
      priority: LINK_TYPE_PRIORITY[normalizedType] ?? 3,
    });
  }
  links.sort((a, b) => a.priority - b.priority);
  return links.slice(0, ENRICHMENT_MAX_LINKS).map(({ type, url }) => ({ type, url }));
}

function mapMembers(relations: unknown): string[] {
  if (!Array.isArray(relations)) return [];
  const names = new Set<string>();
  for (const entry of relations) {
    const record = asOptionalRecord(entry);
    if (!record) continue;
    const relationType =
      typeof record.type === 'string' ? record.type.trim().toLowerCase() : '';
    if (relationType !== 'member of band') continue;
    const target = asOptionalRecord(record.artist) ?? asOptionalRecord(record.target);
    const name = target?.name;
    if (typeof name === 'string' && name.length > 0) names.add(name);
  }
  return [...names].sort().slice(0, ENRICHMENT_MAX_MEMBERS);
}

const WIKIPEDIA_HOSTS: Record<string, WikipediaLanguage> = {
  'en.wikipedia.org': 'en',
  'es.wikipedia.org': 'es',
};

export function wikipediaLanguageOfHost(host: string): WikipediaLanguage | null {
  return WIKIPEDIA_HOSTS[host.toLowerCase()] ?? null;
}

function canonicalWikipediaUrl(
  value: unknown,
  expectedLanguage?: WikipediaLanguage,
): string | null {
  if (typeof value !== 'string') return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  const language = WIKIPEDIA_HOSTS[url.hostname.toLowerCase()];
  if (!language) return null;
  if (expectedLanguage !== undefined && language !== expectedLanguage) return null;
  if (!url.pathname.startsWith('/wiki/') || url.pathname.length <= '/wiki/'.length) return null;
  return url.toString();
}

export interface WikipediaArticleReference {
  language: WikipediaLanguage;
  title: string;
  url: string;
}

/** Raw article reference from a canonical Wikipedia URL (`en` or `es`). */
export function wikipediaArticleReference(
  value: string | null | undefined,
): WikipediaArticleReference | null {
  const canonical = canonicalWikipediaUrl(value);
  if (!canonical) return null;
  let parsed: URL;
  try {
    parsed = new URL(canonical);
  } catch {
    return null;
  }
  const language = WIKIPEDIA_HOSTS[parsed.hostname.toLowerCase()];
  if (!language) return null;
  const encoded = parsed.pathname.slice('/wiki/'.length);
  if (encoded.length === 0) return null;
  try {
    const title = decodeURIComponent(encoded).replace(/_/g, ' ');
    if (title.length === 0 || title.length > 300) return null;
    return { language, title, url: canonical };
  } catch {
    return null;
  }
}

function wikipediaUrlFromLinks(
  links: Array<{ type: string; url: string }>,
): string | null {
  const byLanguage = new Map<WikipediaLanguage, string>();
  for (const link of links) {
    if (link.type !== 'wikipedia') continue;
    const reference = wikipediaArticleReference(link.url);
    if (!reference) continue;
    if (!byLanguage.has(reference.language)) byLanguage.set(reference.language, reference.url);
  }
  for (const language of SUPPORTED_WIKIPEDIA_LANGUAGES) {
    const url = byLanguage.get(language);
    if (url) return url;
  }
  return null;
}

/** Raw article title from a canonical Wikipedia URL (`en` or `es`). */
export function wikipediaArticleTitle(url: string | null | undefined): string | null {
  return wikipediaArticleReference(url)?.title ?? null;
}

export function buildWikipediaSummaryUrl(language: WikipediaLanguage, title: string): URL {
  return new URL(
    `https://${language}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`,
  );
}

export function buildWikipediaSearchUrl(language: WikipediaLanguage, query: string): URL {
  const url = new URL(`https://${language}.wikipedia.org/w/api.php`);
  url.searchParams.set('action', 'query');
  url.searchParams.set('format', 'json');
  url.searchParams.set('list', 'search');
  url.searchParams.set('srsearch', query);
  url.searchParams.set('srlimit', '5');
  url.searchParams.set('srnamespace', '0');
  return url;
}

/** Raw extract bytes inspected before sanitising; output is capped at 1200 chars regardless. */
const MAX_WIKIPEDIA_EXTRACT_INPUT_CHARS = 64 * 1024;

/**
 * Strips all Unicode control, format (including bidi overrides/zero-width) and surrogate
 * characters; the bio is plain text and must not carry invisible direction controls.
 */
function stripControlCharacters(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, ' ');
}

export function sanitizeWikipediaExtract(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const bounded = value.slice(0, MAX_WIKIPEDIA_EXTRACT_INPUT_CHARS);
  const cleaned = stripControlCharacters(bounded.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length === 0) return null;
  const chars = Array.from(cleaned);
  if (chars.length <= ENRICHMENT_MAX_ARTIST_DESCRIPTION_CHARS) return chars.join('');
  return chars.slice(0, ENRICHMENT_MAX_ARTIST_DESCRIPTION_CHARS).join('');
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
  const links = mapLinks(record.relations);
  return {
    source: 'musicbrainz',
    musicbrainzId: requireUuid(record.id),
    deezerId: null,
    name: requireString(record.name),
    sortName: nullableString(record['sort-name']),
    type: nullableString(record.type),
    area: nullableString(area?.name),
    beginDate: nullableString(lifeSpan?.begin),
    endDate: nullableString(lifeSpan?.end),
    disambiguation: nullableString(record.disambiguation),
    tags: mapTags(record.tags),
    description: null,
    descriptionSource: null,
    wikipediaUrl: wikipediaUrlFromLinks(links),
    aliases: mapNamedList(record.aliases, ENRICHMENT_MAX_ALIASES),
    genres: mapNamedList(record.genres, ENRICHMENT_MAX_GENRES),
    members: mapMembers(record.relations),
    links,
    popularity: null,
    image: null,
    fetchedAt,
  };
}

export function mapAlbumEnrichment(lookup: unknown, fetchedAt: string): AlbumEnrichment {
  const record = asRecord(lookup);
  return {
    source: 'musicbrainz',
    musicbrainzId: requireUuid(record.id),
    deezerId: null,
    title: requireString(record.title),
    artistCredit: mapArtistCredit(record['artist-credit']),
    firstReleaseDate: nullableString(record['first-release-date']),
    primaryType: nullableString(record['primary-type']),
    secondaryTypes: mapStringArray(record['secondary-types']),
    tags: mapTags(record.tags),
    genres: mapNamedList(record.genres, ENRICHMENT_MAX_GENRES),
    links: mapLinks(record.relations),
    cover: null,
    fetchedAt,
  };
}

export function mapTrackEnrichment(lookup: unknown, fetchedAt: string): TrackEnrichment {
  const record = asRecord(lookup);
  const length = record.length;
  const lengthMs =
    typeof length === 'number' && Number.isSafeInteger(length) && length >= 0 ? length : null;
  return {
    source: 'musicbrainz',
    musicbrainzId: requireUuid(record.id),
    deezerId: null,
    title: requireString(record.title),
    artistCredit: mapArtistCredit(record['artist-credit']),
    lengthMs,
    firstReleaseDate: earliestReleaseDate(record.releases),
    isrcs: mapStringArray(record.isrcs),
    tags: mapTags(record.tags),
    genres: mapNamedList(record.genres, ENRICHMENT_MAX_GENRES),
    fetchedAt,
  };
}

export function berryDiscoUserAgent(contact: string): string {
  return `BerryDisco/${SERVER_VERSION} (${contact.trim()})`;
}

export function musicBrainzUserAgent(contact: string): string {
  return berryDiscoUserAgent(contact);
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
  return requireUuid(first?.id);
}

export interface ArtistLookupResult {
  enrichment: ArtistEnrichment;
  image: ArtistImageDownload | null;
  /** Wikimedia thumbnail URL observed but not downloaded when `deferArtistImage` is set. */
  pendingImageUrl?: string | null;
}

export interface AlbumLookupResult {
  enrichment: AlbumEnrichment;
  cover?: ArtistImageDownload | null;
}

export interface Enricher {
  lookupArtist(input: { name: string }): Promise<ArtistEnrichment>;
  /** Production enrichers also return the image bytes so the caller can store them. */
  lookupArtistDetailed?(input: { name: string }): Promise<ArtistLookupResult>;
  lookupAlbum(input: { title: string; artist: string }): Promise<AlbumEnrichment>;
  /** Production enrichers also return the external cover bytes so the caller can store them. */
  lookupAlbumDetailed?(input: { title: string; artist: string }): Promise<AlbumLookupResult>;
  lookupTrack(input: { title: string; artist: string }): Promise<TrackEnrichment>;
}

export type EnrichmentWarningStage =
  | 'wikipedia_summary'
  | 'wikipedia_image'
  | 'deezer_artist'
  | 'deezer_artist_image'
  | 'deezer_album'
  | 'deezer_album_cover'
  | 'deezer_track';

export interface EnrichmentWarning {
  entityType: 'artist' | 'album' | 'track';
  stage: EnrichmentWarningStage;
  reason: string;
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
  /** Retry backoff sleeper; tests pass a no-op to keep retry cases instant. */
  sleep?: (ms: number) => Promise<void>;
  /** Skip downloading the Wikimedia thumbnail and return its URL as `pendingImageUrl`. */
  deferArtistImage?: boolean;
  /** Stable identifiers only: never the URL, article title, query or upstream body. */
  onWarning?: (warning: EnrichmentWarning) => void;
}

function reasonOf(error: unknown): string {
  return error instanceof EnrichmentUnavailableError ? error.reason : 'unexpected_error';
}

function resolveUploadWikimediaUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(value.trim(), 'https://en.wikipedia.org');
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.port !== '') return null;
  if (!(WIKIMEDIA_IMAGE_HOSTS as readonly string[]).includes(url.hostname.toLowerCase())) {
    return null;
  }
  if (!url.pathname.startsWith('/') || url.pathname === '/') return null;
  return url;
}

const WIKIDATA_QID = /^Q[1-9][0-9]{0,19}$/;

function wikidataEntityIdFromLinks(
  links: ReadonlyArray<{ type: string; url: string }> | null | undefined,
): string | null {
  if (!links) return null;
  for (const link of links) {
    if (link.type !== 'wikidata') continue;
    let url: URL;
    try {
      url = new URL(link.url);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || url.hostname !== 'www.wikidata.org') continue;
    const prefix = '/wiki/';
    if (!url.pathname.startsWith(prefix)) continue;
    const id = url.pathname.slice(prefix.length);
    if (WIKIDATA_QID.test(id)) return id;
  }
  return null;
}

export function buildWikidataEntityUrl(id: string): URL {
  const url = new URL('https://www.wikidata.org/w/api.php');
  url.searchParams.set('action', 'wbgetentities');
  url.searchParams.set('format', 'json');
  url.searchParams.set('ids', id);
  url.searchParams.set('props', 'sitelinks|descriptions');
  url.searchParams.set('languages', 'en|es');
  url.searchParams.set('sitefilter', 'enwiki|eswiki');
  return url;
}

function buildWikipediaArticleUrl(language: WikipediaLanguage, title: string): string {
  return `https://${language}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
}

interface WikidataResolution {
  article: WikipediaArticleReference | null;
  description: string | null;
}

function parseWikidataEntity(payload: unknown, expectedId: string): WikidataResolution {
  const record = asRecord(payload);
  const entities = asOptionalRecord(record.entities);
  const entity = asOptionalRecord(entities?.[expectedId]);
  if (!entity) return { article: null, description: null };
  const descriptions = asOptionalRecord(entity.descriptions);
  let description: string | null = null;
  for (const language of SUPPORTED_WIKIPEDIA_LANGUAGES) {
    const entry = asOptionalRecord(descriptions?.[language]);
    description = sanitizeWikipediaExtract(entry?.value);
    if (description) break;
  }
  const sitelinks = asOptionalRecord(entity.sitelinks);
  let article: WikipediaArticleReference | null = null;
  for (const language of SUPPORTED_WIKIPEDIA_LANGUAGES) {
    const sitelink = asOptionalRecord(sitelinks?.[`${language}wiki`]);
    const rawTitle = typeof sitelink?.title === 'string' ? sitelink.title.trim() : '';
    if (
      rawTitle.length > 0 &&
      rawTitle.length <= 300 &&
      !/[\p{Cc}\p{Cf}]/u.test(rawTitle)
    ) {
      article = {
        language,
        title: rawTitle,
        url: buildWikipediaArticleUrl(language, rawTitle),
      };
      break;
    }
  }
  return { article, description };
}

export interface WikipediaSummary {
  description: string | null;
  wikipediaUrl: string;
  imageUrl: string | null;
}

export async function fetchWikipediaSummary(
  client: SafeEnrichmentHttpClient,
  language: WikipediaLanguage,
  title: string,
): Promise<WikipediaSummary> {
  const payload = await client.fetchJson(buildWikipediaSummaryUrl(language, title));
  const record = asRecord(payload);
  const description = sanitizeWikipediaExtract(record.extract);
  const contentUrls = asOptionalRecord(record.content_urls);
  const desktop = asOptionalRecord(contentUrls?.desktop);
  const wikipediaUrl =
    canonicalWikipediaUrl(desktop?.page, language) ??
    buildWikipediaArticleUrl(language, title);
  const thumbnail = asOptionalRecord(record.thumbnail);
  const original = asOptionalRecord(record.originalimage);
  const preferred =
    typeof thumbnail?.source === 'string' && thumbnail.source.trim() !== ''
      ? thumbnail.source
      : original?.source;
  const imageUrl = resolveUploadWikimediaUrl(preferred)?.toString() ?? null;
  return { description, wikipediaUrl, imageUrl };
}

/**
 * Finds the Wikipedia article whose title equals the stored artist name after normalisation.
 * Searches English first, then Spanish; no fuzzy or partial title is accepted (ADR-0029).
 */
export async function resolveWikipediaArticleByName(
  client: SafeEnrichmentHttpClient,
  name: string,
): Promise<WikipediaArticleReference | null> {
  for (const language of SUPPORTED_WIKIPEDIA_LANGUAGES) {
    const payload = await client.fetchJson(buildWikipediaSearchUrl(language, name));
    const record = asRecord(payload);
    const query = asOptionalRecord(record.query);
    const search = query?.search;
    if (!Array.isArray(search)) throw new EnrichmentUnavailableError('invalid_response');
    for (const entry of search) {
      const result = asOptionalRecord(entry);
      if (!result) continue;
      if (typeof result.ns === 'number' && result.ns !== 0) continue;
      if (typeof result.title !== 'string') continue;
      const title = result.title.trim();
      if (
        title.length === 0 ||
        title.length > 300 ||
        /[\p{Cc}\p{Cf}]/u.test(title) ||
        !matchNames(title, name)
      ) {
        continue;
      }
      return { language, title, url: buildWikipediaArticleUrl(language, title) };
    }
  }
  return null;
}

export async function downloadEnrichmentImage(
  client: SafeEnrichmentHttpClient,
  input: string | URL,
  allowedHosts: readonly string[],
): Promise<ArtistImageDownload> {
  const url = validateEnrichmentUrl(input);
  if (!allowedHosts.some((host) => host.toLowerCase() === url.hostname.toLowerCase())) {
    throw new EnrichmentUnavailableError('blocked_host');
  }
  const response = await client.fetchBytes(url, {
    maxBytes: ENRICHMENT_MAX_IMAGE_BYTES,
    accept: ARTIST_IMAGE_CONTENT_TYPES.join(', '),
  });
  if (response.bytes.length > ENRICHMENT_MAX_IMAGE_BYTES) {
    throw new EnrichmentUnavailableError('response_too_large');
  }
  const declared = (response.contentType ?? '').trim().toLowerCase();
  if (!isArtistImageContentType(declared)) {
    throw new EnrichmentUnavailableError('invalid_image');
  }
  const sniffed = sniffImageContentType(response.bytes);
  if (sniffed !== declared) {
    throw new EnrichmentUnavailableError('invalid_image');
  }
  return { bytes: response.bytes, contentType: declared, sha256: sha256Hex(response.bytes) };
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
      sleep: options.sleep,
      headers: { 'User-Agent': musicBrainzUserAgent(options.contact) },
    });
  const now = options.now ?? (() => new Date());

  async function lookupArtistDetailed({ name }: { name: string }): Promise<ArtistLookupResult> {
    const search = await client.fetchJson(
      buildMusicBrainzSearchUrl('artist', `artist:"${escapeLuceneValue(name)}"`),
    );
    const mbid = firstSearchResultId(search, 'artists');
    const lookup = await client.fetchJson(
      buildMusicBrainzLookupUrl('artist', mbid, 'tags genres aliases url-rels artist-rels'),
    );
    let enrichment = mapArtistEnrichment(lookup, now().toISOString());
    let image: ArtistImageDownload | null = null;
    let pendingImageUrl: string | null = null;
    let article = wikipediaArticleReference(enrichment.wikipediaUrl);
    let fallbackWikipediaUrl = article?.url ?? enrichment.wikipediaUrl;
    let fallbackDescription: string | null = null;
    if (!article) {
      const qid = wikidataEntityIdFromLinks(enrichment.links);
      if (qid) {
        try {
          const wikidata = await client.fetchJson(buildWikidataEntityUrl(qid));
          const resolved = parseWikidataEntity(wikidata, qid);
          fallbackDescription = resolved.description;
          if (resolved.article) {
            article = resolved.article;
            fallbackWikipediaUrl = resolved.article.url;
          }
        } catch (error) {
          options.onWarning?.({
            entityType: 'artist',
            stage: 'wikipedia_summary',
            reason: reasonOf(error),
          });
        }
      }
    }
    if (article) {
      try {
        const summary = await fetchWikipediaSummary(client, article.language, article.title);
        const descriptionSource = summary.description
          ? 'wikipedia'
          : fallbackDescription
            ? 'wikidata'
            : null;
        enrichment = {
          ...enrichment,
          description: summary.description ?? fallbackDescription,
          descriptionSource,
          wikipediaUrl: summary.wikipediaUrl,
        };
        if (summary.imageUrl) {
          if (options.deferArtistImage) {
            pendingImageUrl = summary.imageUrl;
          } else {
            try {
              const downloaded = await downloadEnrichmentImage(
                client,
                summary.imageUrl,
                WIKIMEDIA_IMAGE_HOSTS,
              );
              enrichment = {
                ...enrichment,
                image: {
                  contentType: downloaded.contentType,
                  sha256: downloaded.sha256,
                  source: 'wikimedia',
                },
              };
              image = downloaded;
            } catch (error) {
              options.onWarning?.({
                entityType: 'artist',
                stage: 'wikipedia_image',
                reason: reasonOf(error),
              });
            }
          }
        }
      } catch (error) {
        enrichment = {
          ...enrichment,
          description: enrichment.description ?? fallbackDescription,
          descriptionSource: fallbackDescription ? 'wikidata' : null,
          wikipediaUrl: fallbackWikipediaUrl,
        };
        options.onWarning?.({
          entityType: 'artist',
          stage: 'wikipedia_summary',
          reason: reasonOf(error),
        });
      }
    } else if (fallbackDescription) {
      enrichment = {
        ...enrichment,
        description: fallbackDescription,
        descriptionSource: 'wikidata',
      };
    }
    return { enrichment, image, pendingImageUrl };
  }

  async function lookupAlbumDetailed({
    title,
    artist,
  }: {
    title: string;
    artist: string;
  }): Promise<AlbumLookupResult> {
    const query = `releasegroup:"${escapeLuceneValue(title)}" AND artist:"${escapeLuceneValue(artist)}"`;
    const search = await client.fetchJson(buildMusicBrainzSearchUrl('release-group', query));
    const mbid = firstSearchResultId(search, 'release-groups');
    const lookup = await client.fetchJson(
      buildMusicBrainzLookupUrl('release-group', mbid, 'artist-credits tags genres url-rels'),
    );
    return { enrichment: mapAlbumEnrichment(lookup, now().toISOString()), cover: null };
  }

  return {
    async lookupArtist(input) {
      return (await lookupArtistDetailed(input)).enrichment;
    },
    lookupArtistDetailed,

    async lookupAlbum(input) {
      return (await lookupAlbumDetailed(input)).enrichment;
    },
    lookupAlbumDetailed,

    async lookupTrack({ title, artist }) {
      const query = `recording:"${escapeLuceneValue(title)}" AND artist:"${escapeLuceneValue(artist)}"`;
      const search = await client.fetchJson(buildMusicBrainzSearchUrl('recording', query));
      const mbid = firstSearchResultId(search, 'recordings');
      const lookup = await client.fetchJson(
        buildMusicBrainzLookupUrl('recording', mbid, 'artist-credits isrcs tags genres releases'),
      );
      return mapTrackEnrichment(lookup, now().toISOString());
    },
  };
}

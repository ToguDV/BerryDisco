/**
 * Non-visual client configuration. Everything here is a number the screens and services share;
 * visual values live in `design/tokens.json` and never here.
 */
export const apiConfig = {
  /** Prefix of every route in `docs/api/openapi.yaml` (`servers: /api/v1`). */
  apiPath: '/api/v1',
  tracksPageSize: 50,
  browsePageSize: 50,
  /** `/health` is answered by the API process alone; 5 s is the connect budget. */
  connectTimeoutMs: 5_000,
  receiveTimeoutMs: 30_000,
  sendTimeoutMs: 30_000,
  platform: 'android',
  deviceName: 'Android',
  /** Fetched once per list when the scroll is this close to the end. */
  paginationPrefetchPx: 600,
  telemetry: {
    batchSize: 10,
    flushIntervalMs: 30_000,
    /** The buffer is polled every 5 s; the flush rule is the 10/30 s one above. */
    tickMs: 5_000,
    maxEvents: 200,
    maxAgeMs: 7 * 24 * 60 * 60 * 1000,
    retryBackoffMs: 5_000,
    maxRetryBackoffMs: 5 * 60 * 1000,
    /** A 401 body is only inspected up to this many characters for `token_expired`. */
    maxErrorBodyChars: 4_096,
  },
  upload: {
    maxConcurrent: 2,
    attempts: 3,
    retryDelayMs: 500,
    pollDelaysMs: [1_000, 5_000] as const,
    maxPolls: 120,
    /**
     * The budget of one chunk `PUT`. A chunk is 8 MiB of raw bytes sent by a raw `fetch`, so it
     * does not get `receiveTimeoutMs`; 60 s is one chunk on a slow phone uplink, and a socket
     * that stops answering inside that budget is a network failure, not a hang (`client.ts`).
     */
    chunkTimeoutMs: 60_000,
  },
  coverCacheMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
  /**
   * `GET /server/playback` rows asked for when the player looks up another device's position. The
   * server keeps one row per `(deviceId, trackId)`; ten devices on one track is a bound, not a
   * page, so the player never paginates this read.
   */
  resumePageSize: 10,
  /** Recommendations asked for per surface; the contract caps `limit` at 50. */
  recommendationsPageSize: 20,
  downloads: {
    /**
     * What explicit downloads may occupy before the least recently used one is evicted
     * (`ADR-0007`: eviction is part of M3, not a later optimisation). 2 GiB is roughly 60 FLAC
     * albums or 400 MP3 ones, and small enough that a phone with a full disk still works.
     */
    budgetBytes: 2 * 1024 * 1024 * 1024,
  },
} as const;

export function isHttps(origin: string): boolean {
  return origin.startsWith('https://');
}

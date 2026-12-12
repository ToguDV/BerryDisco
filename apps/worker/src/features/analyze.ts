/**
 * The `features.analyze` job (M4, ADR-0012): one track in, one terminal `track_features` row
 * out. Resumability is the contract — the row is written only when an attempt terminates, so
 * a worker restart mid-backfill loses at most the in-flight job, and the sweep
 * (`enqueueMissingFeatures`) re-sends exactly the tracks with no `done` row and attempts left,
 * plus `done` rows summarised under a different window (see below). A finished row is
 * recomputed only when its `analyzer_version` window suffix does not match the currently
 * configured window; a matching `done` row is never recomputed.
 *
 * Analysis prefers essentia.js over the windowed signal (see `selectAnalysisWindow`: the
 * loudest `ANALYSIS_WINDOW_SECONDS`, default 20 s, of the decoded signal — ADR-0012
 * amendment, 2026-12-10); any essentia failure falls back to the deterministic signal
 * estimators over the same window and the row records `source = 'signal-fallback'`. Only
 * decode/empty-signal failures count against the track's attempts. The stored
 * `analyzer_version` carries a `+window<N>s` suffix, so a row states which window it
 * summarises. A `done` row is skipped only when that suffix matches the *currently configured*
 * window: rows written before the window existed, or under a different
 * `ANALYSIS_WINDOW_SECONDS`, are re-analysed by the sweep (and by any delivered job), because
 * rows from different windows are not comparable (ADR-0012 amendment). Changing the setting
 * therefore re-analyses the library on the next sweep.
 */
import { QUEUES, type Sql } from '@berrydisco/db';
import { resolveLibraryPath } from '@berrydisco/fs';
import type { WorkerContext } from '../import.js';
import { decodeToPcm } from './decode.js';
import { essentiaFeatures } from './essentia.js';
import {
  ANALYSIS_SAMPLE_RATE,
  buildEmbedding,
  fallbackFeatures,
  selectAnalysisWindow,
  type SignalFeatures,
} from './signal.js';

/** Failed rows at this many attempts are terminal; the stats counters call them `failed`. */
export const FEATURES_MAX_ATTEMPTS = 3;
/** Sweep page size (rows per query). The sweep pages until exhausted or the per-run cap below. */
export const FEATURES_SWEEP_LIMIT = 500;
/**
 * Upper bound on jobs one sweep enqueues, so a huge backlog cannot make a single `library.gc`
 * run enqueue unboundedly; the next sweep (at most 6 h later, or the next boot) resumes from
 * the rows the workers have since written. 10k tracks therefore drain in one sweep, not five days.
 */
export const FEATURES_SWEEP_MAX_ENQUEUED = 10_000;

export type Analyzer = (samples: Float32Array) => Promise<SignalFeatures>;

export interface AnalyzeDeps {
  /** Defaults to essentia with signal-fallback compensation inside `analyzeSamples`. */
  analyze?: Analyzer;
  /** Defaults to `decodeToPcm`; the container and codec are the track's own detection. */
  decode?: (filePath: string, container: string, codec: string) => Promise<Float32Array>;
  /** Test seam; production uses `ctx.config.analysisWindowSeconds` (`ANALYSIS_WINDOW_SECONDS`). */
  windowSeconds?: number;
}

export type AnalyzeOutcome =
  | { outcome: 'done'; source: SignalFeatures['source'] }
  | { outcome: 'failed'; attempts: number }
  | { outcome: 'skipped-done' }
  | { outcome: 'skipped-failed' }
  | { outcome: 'missing-track' };

interface ExistingRow {
  status: string;
  attempts: number;
  analyzer_version: string | null;
}

/** The `analyzer_version` suffix recording the configured window, e.g. `+window20s`. */
function windowSuffix(windowSeconds: number): string {
  return `+window${windowSeconds}s`;
}

async function existingRow(sql: Sql, trackId: string): Promise<ExistingRow | null> {
  const rows = await sql<ExistingRow[]>`
    SELECT status, attempts, analyzer_version FROM track_features WHERE track_id = ${trackId} LIMIT 1
  `;
  return rows[0] ?? null;
}

/**
 * Essentia first, signal fallback second. Exported for tests that bypass decode and the DB.
 * `onFallback` receives the error essentia threw: a silent catch would turn a systemic WASM
 * failure into a whole library quietly labelled `signal-fallback` with no log line.
 */
export async function analyzeSamples(
  samples: Float32Array,
  deps: AnalyzeDeps = {},
  onFallback?: (error: unknown) => void,
): Promise<SignalFeatures> {
  if (deps.analyze) return deps.analyze(samples);
  try {
    return await essentiaFeatures(samples);
  } catch (error) {
    onFallback?.(error);
    return fallbackFeatures(samples, ANALYSIS_SAMPLE_RATE);
  }
}

export async function analyzeTrack(
  ctx: WorkerContext,
  trackId: string,
  retryCount: number,
  retryLimit: number,
  deps: AnalyzeDeps = {},
): Promise<AnalyzeOutcome> {
  const decode =
    deps.decode ??
    ((filePath: string, container: string, codec: string) =>
      decodeToPcm(filePath, {
        binary: ctx.config.ffmpegPath || 'ffmpeg',
        container,
        codec,
      }));
  const windowSeconds = deps.windowSeconds ?? ctx.config.analysisWindowSeconds;
  const prior = await existingRow(ctx.sql, trackId);
  if (
    prior?.status === 'done' &&
    prior.analyzer_version?.endsWith(windowSuffix(windowSeconds))
  ) {
    return { outcome: 'skipped-done' };
  }
  if (prior?.status === 'failed' && prior.attempts >= FEATURES_MAX_ATTEMPTS) {
    return { outcome: 'skipped-failed' };
  }
  const attempts = (prior && prior.status === 'failed' ? prior.attempts : 0) + 1;

  const trackRows = await ctx.sql<{ file_path: string; container: string; codec: string }[]>`
    SELECT file_path, container, codec FROM tracks WHERE id = ${trackId} LIMIT 1
  `;
  const track = trackRows[0];
  if (!track) return { outcome: 'missing-track' };

  try {
    const absolutePath = await resolveLibraryPath(ctx.libraryRoot, track.file_path);
    const samples = await decode(absolutePath, track.container, track.codec);
    if (samples.length === 0) throw new Error('decoded signal is empty');
    const window = selectAnalysisWindow(samples, ANALYSIS_SAMPLE_RATE, windowSeconds);
    const features = await analyzeSamples(window, deps, (error) => {
      ctx.logger.warn({ trackId, err: error }, 'essentia failed; using the signal fallback');
    });
    const embedding = buildEmbedding(window, ANALYSIS_SAMPLE_RATE);
    const analyzerVersion = `${features.analyzerVersion}${windowSuffix(windowSeconds)}`;
    await ctx.sql`
      INSERT INTO track_features (
        track_id, status, bpm, key, scale, energy, valence, loudness, danceability,
        embedding, source, analyzer_version, error, attempts, analyzed_at, updated_at
      ) VALUES (
        ${trackId}, 'done', ${features.bpm}, ${features.key}, ${features.scale},
        ${features.energy}, ${features.valence}, ${features.loudness}, ${features.danceability},
        ${embedding}, ${features.source}, ${analyzerVersion}, NULL, ${attempts},
        now(), now()
      )
      ON CONFLICT (track_id) DO UPDATE SET
        status = 'done', bpm = EXCLUDED.bpm, key = EXCLUDED.key, scale = EXCLUDED.scale,
        energy = EXCLUDED.energy, valence = EXCLUDED.valence, loudness = EXCLUDED.loudness,
        danceability = EXCLUDED.danceability, embedding = EXCLUDED.embedding,
        source = EXCLUDED.source, analyzer_version = EXCLUDED.analyzer_version,
        error = NULL, attempts = EXCLUDED.attempts, analyzed_at = now(), updated_at = now()
    `;
    ctx.logger.info(
      { trackId, source: features.source, bpm: features.bpm, attempts, windowSeconds },
      'features.analyze done',
    );
    return { outcome: 'done', source: features.source };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const exhausted = retryCount >= retryLimit || attempts >= FEATURES_MAX_ATTEMPTS;
    if (exhausted) {
      await ctx.sql`
        INSERT INTO track_features (
          track_id, status, source, analyzer_version, error, attempts, analyzed_at, updated_at
        ) VALUES (
          ${trackId}, 'failed', 'none', 'none',
          ${message.slice(0, 2_000)}, ${attempts}, now(), now()
        )
        ON CONFLICT (track_id) DO UPDATE SET
          status = 'failed', bpm = NULL, key = NULL, scale = NULL, energy = NULL,
          valence = NULL, loudness = NULL, danceability = NULL, embedding = NULL,
          source = EXCLUDED.source, analyzer_version = EXCLUDED.analyzer_version,
          error = EXCLUDED.error, attempts = EXCLUDED.attempts,
          analyzed_at = now(), updated_at = now()
        WHERE track_features.status <> 'done'
           OR NOT (COALESCE(track_features.analyzer_version, '') LIKE ${'%' + windowSuffix(windowSeconds)})
      `;
    }
    ctx.logger.warn({ trackId, err: error, attempts, exhausted }, 'features.analyze failed');
    if (!exhausted) throw error;
    return { outcome: 'failed', attempts };
  }
}

export interface FeatureJobSender {
  send(
    name: typeof QUEUES.featuresAnalyze,
    data: { trackId: string },
    options?: { priority?: number },
  ): Promise<unknown>;
}

/**
 * The backfill sweep: enqueue (at pg-boss priority -1, below every other queue) each track
 * that has no `done` row, is not terminally failed, or whose `done` row was summarised under
 * a different `ANALYSIS_WINDOW_SECONDS` (its `analyzer_version` does not end in the current
 * `+window<N>s` suffix), oldest first (by track
 * id — ids are UUIDv7, generated at insert, so id order is insertion order). It pages in
 * `limit`-sized keyset pages until a page comes back short or `maxEnqueued` is reached, so
 * the whole backlog is enqueued in one run (bounded by `maxEnqueued`) rather than 500 tracks
 * per 6-hourly GC. Idempotent — running it twice enqueues duplicates whose consumers no-op on
 * a finished row with the current window suffix (and recompute a mismatched one), and running
 * it after a restart is exactly how an interrupted backfill resumes. Changing
 * `ANALYSIS_WINDOW_SECONDS` therefore re-analyses the library on the next sweep.
 */
export async function enqueueMissingFeatures(
  sender: FeatureJobSender,
  ctx: WorkerContext,
  limit: number = FEATURES_SWEEP_LIMIT,
  maxEnqueued: number = FEATURES_SWEEP_MAX_ENQUEUED,
): Promise<{ enqueued: number }> {
  const currentWindowPattern = `%${windowSuffix(ctx.config.analysisWindowSeconds)}`;
  let enqueued = 0;
  // Keyset cursor on the UUIDv7 id alone, never on `added_at`: `now()` carries microseconds
  // that a JS Date (and a timestamptz parameter through the driver) truncates to
  // milliseconds, which would make the cursor row itself compare as "> cursor" on every
  // page and loop forever on the first pending track. Ids are exact as text.
  let cursorId: string | null = null;
  while (enqueued < maxEnqueued) {
    const pageLimit = Math.min(limit, maxEnqueued - enqueued);
    if (pageLimit <= 0) break;
    const rows: { id: string }[] = await ctx.sql<{ id: string }[]>`
    SELECT t.id
    FROM tracks t
    LEFT JOIN track_features f ON f.track_id = t.id
    WHERE (f.track_id IS NULL
       OR (f.status = 'failed' AND f.attempts < ${FEATURES_MAX_ATTEMPTS})
       OR (f.status = 'done' AND NOT (COALESCE(f.analyzer_version, '') LIKE ${currentWindowPattern})))
      AND (${cursorId}::uuid IS NULL OR t.id > ${cursorId}::uuid)
    ORDER BY t.id
    LIMIT ${pageLimit}
  `;
    if (rows.length === 0) break;
    for (const row of rows) {
      await sender.send(QUEUES.featuresAnalyze, { trackId: row.id }, { priority: -1 });
      enqueued += 1;
    }
    const last: { id: string } = rows[rows.length - 1]!;
    cursorId = last.id;
    if (rows.length < pageLimit) break;
  }
  if (enqueued > 0) ctx.logger.info({ enqueued }, 'features backfill sweep');
  return { enqueued };
}

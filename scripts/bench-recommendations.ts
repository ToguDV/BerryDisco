/**
 * Offline held-out evaluation of the shipped recency-weighted ranking
 * (ROADMAP M4 exit criterion 4: at least 30% of the top 20 for a given week were
 * actually played in the following week).
 *
 * Method: build a seeded synthetic catalogue and one deterministic 63-day play
 * history, insert it into a disposable database, then read `play_events` back
 * through the shipped `mostPlayedTrackIds` in
 * `apps/api/src/repositories/recommendations.ts` itself (called, not copied:
 * `score = sum(exp(-(as_of - started_at) / 30 days))`, ordered by score DESC,
 * then latest play DESC, then track id ASC, with PLAY_DECAY_SECONDS imported
 * from the same module). The score is evaluated as of the end of week N
 * (default week 8, day 56; `--week=<1..8>` chooses N) over plays strictly
 * before that boundary, so the following week's plays cannot influence the
 * top 20. A leakage guard throws if a play at/after the boundary is present
 * before scoring. The primary share printed is completed-only hits/20
 * (ADR-0012: a skip, ms_played/duration < 0.25, is a negative signal, not a
 * play); the any-play share is reported alongside.
 *
 * The history is synthetic: this host has no real `play_events` history to
 * split. The number therefore describes the shipped ranking on generated
 * listening, not on the owner's listening. Generator parameters (catalogue
 * shape, heavy-tailed track appeal, per-artist affinity, three rotating focus
 * artists per week at 3x weight, 8-16 plays/day, 85% completed) were fixed
 * before the first measurement and are not tuned to reach the 30% target.
 *
 * Determinism: one mulberry32 stream seeded by `--seed` (default below) drives
 * the catalogue and the timeline; timestamps are day-anchored offsets read from
 * the database, so two runs on the same day produce identical results.
 *
 * Requires a disposable database (the script truncates it):
 *
 *   TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_lane_gates \
 *     pnpm bench:recommendations [--json] [--seed=123] [--week=8]
 *
 * Exits 0 unless BENCH_FAIL_ON_MISS=1 is set and the completed-only share
 * misses the target. The integration suite
 * (`apps/api/test/integration/recommendation-bench.test.ts`) asserts the
 * threshold on the default-seed fixture, so `pnpm verify` goes red if the
 * shipped ranking regresses below it.
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSql, migrate, type Sql } from '@berrydisco/db';
import { resetDatabase } from '@berrydisco/test-utils';
import {
  mostPlayedTrackIds,
  PLAY_DECAY_SECONDS,
} from '../apps/api/src/repositories/recommendations.js';

export { PLAY_DECAY_SECONDS };

export const BENCH_SEED_DEFAULT = 20261210;
export const TARGET_SHARE = 0.3;
export const TOP_K = 20;

/** 56 training days (8 weeks) followed by 7 held-out days, by default. */
export const TRAINING_DAYS = 56;
export const HELDOUT_DAYS = 7;
/** Default split: top 20 as of the end of week 8, held out over week 9. */
export const DEFAULT_WEEK = TRAINING_DAYS / 7;
/** Latest choosable week: week 8 is the last whose following week fits the 63-day history. */
export const MAX_WEEK = (TRAINING_DAYS + HELDOUT_DAYS) / 7 - 1;
const DAY_SECONDS = 86_400;

/** Catalogue shape, fixed before the first run: 20 artists, 40 albums, 240 tracks. */
const ARTISTS = 20;
const ALBUMS_PER_ARTIST = 2;
const TRACKS_PER_ALBUM = 6;

function benchId(segment: string, n: number): string {
  return `0194d3f2-${segment}-7000-8000-${String(n).padStart(12, '0')}`;
}
const ARTIST_ID = (n: number): string => benchId('a301', n);
const ALBUM_ID = (n: number): string => benchId('a302', n);
const TRACK_ID = (n: number): string => benchId('a303', n);
const EVENT_ID = (n: number): string => benchId('a304', n);
const EVENT_KEY_ID = (n: number): string => benchId('a305', n);
const DEVICE_ID = benchId('a306', 1);

/** Deterministic PRNG (same construction as scripts/load-test.ts). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface BenchTrack {
  id: string;
  albumId: string;
  albumArtistId: string;
  title: string;
  trackNo: number;
  durationMs: number;
  year: number;
  filePath: string;
  sha256: string;
  addedDaysAgo: number;
}

export interface BenchCatalogue {
  artists: { id: string; name: string }[];
  albums: { id: string; albumArtistId: string; title: string; year: number }[];
  tracks: BenchTrack[];
}

export interface BenchPlay {
  trackId: string;
  /** Seconds after the start of the training window. */
  offsetSeconds: number;
  msPlayed: number;
  completed: boolean;
}

export function buildCatalogue(random: () => number): BenchCatalogue {
  const artists: BenchCatalogue['artists'] = [];
  const albums: BenchCatalogue['albums'] = [];
  const tracks: BenchTrack[] = [];
  for (let a = 1; a <= ARTISTS; a += 1) {
    const artistId = ARTIST_ID(a);
    const name = `Bench Artist ${a}`;
    artists.push({ id: artistId, name });
    const baseYear = 1975 + Math.floor(random() * 35);
    for (let al = 0; al < ALBUMS_PER_ARTIST; al += 1) {
      const albumNumber = albums.length + 1;
      const albumId = ALBUM_ID(albumNumber);
      albums.push({
        id: albumId,
        albumArtistId: artistId,
        title: `Bench Album ${albumNumber}`,
        year: baseYear + al * 3,
      });
      for (let t = 1; t <= TRACKS_PER_ALBUM; t += 1) {
        const trackNumber = tracks.length + 1;
        const durationMs = 120_000 + Math.floor(random() * 240) * 1_000;
        tracks.push({
          id: TRACK_ID(trackNumber),
          albumId,
          albumArtistId: artistId,
          title: `Bench Track ${trackNumber}`,
          trackNo: t,
          durationMs,
          year: baseYear + al * 3,
          filePath: `Bench/${name}/Album ${albumNumber}/${String(t).padStart(2, '0')} Track ${trackNumber}.flac`,
          sha256: createHash('sha256').update(`bench-track-${trackNumber}`).digest('hex'),
          addedDaysAgo: 170 - Math.floor(trackNumber / 10),
        });
      }
    }
  }
  return { artists, albums, tracks };
}

function shuffled<T>(random: () => number, values: readonly T[]): T[] {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

/**
 * One continuous 63-day timeline. Per-track weight is heavy-tailed appeal times
 * a Zipf-ranked artist affinity; three focus artists per week carry 3x weight
 * (a listening phase). 8-16 plays/day at seeded times. Parameters fixed before
 * the first measurement; see the header.
 */
export function generateHistory(random: () => number, catalogue: BenchCatalogue): BenchPlay[] {
  const artistAffinity = new Map<string, number>();
  shuffled(random, catalogue.artists.map((artist) => artist.id)).forEach((artistId, rank) => {
    artistAffinity.set(artistId, 1 / (1 + rank) ** 0.7);
  });
  const baseWeight = new Map<string, number>();
  for (const track of catalogue.tracks) {
    const appeal = 0.05 + -Math.log(1 - random() * 0.999);
    baseWeight.set(track.id, appeal * (artistAffinity.get(track.albumArtistId) ?? 1));
  }
  const weeks = (TRAINING_DAYS + HELDOUT_DAYS) / 7;
  const focusByWeek: string[][] = [];
  for (let week = 0; week < weeks; week += 1) {
    focusByWeek.push(shuffled(random, catalogue.artists.map((artist) => artist.id)).slice(0, 3));
  }
  const weightFor = (track: BenchTrack, week: number): number => {
    let weight = baseWeight.get(track.id) ?? 0;
    if ((focusByWeek[week] ?? []).includes(track.albumArtistId)) weight *= 3;
    return weight;
  };
  const pickWeighted = (week: number): BenchTrack => {
    let total = 0;
    for (const track of catalogue.tracks) total += weightFor(track, week);
    let draw = random() * total;
    for (const track of catalogue.tracks) {
      draw -= weightFor(track, week);
      if (draw <= 0) return track;
    }
    return catalogue.tracks[catalogue.tracks.length - 1]!;
  };

  const totalSeconds = (TRAINING_DAYS + HELDOUT_DAYS) * DAY_SECONDS;
  const plays: BenchPlay[] = [];
  const record = (track: BenchTrack, offsetSeconds: number): void => {
    if (offsetSeconds >= totalSeconds) return;
    const completed = random() < 0.85;
    plays.push({
      trackId: track.id,
      offsetSeconds,
      msPlayed: completed
        ? track.durationMs
        : Math.floor(track.durationMs * (0.05 + random() * 0.2)),
      completed,
    });
  };
  for (let day = 0; day < TRAINING_DAYS + HELDOUT_DAYS; day += 1) {
    let cursor = day * DAY_SECONDS + (6 * 60 + Math.floor(random() * 840)) * 60;
    const playsToday = 8 + Math.floor(random() * 9);
    for (let i = 0; i < playsToday; i += 1) {
      const week = Math.min(weeks - 1, Math.floor(cursor / (7 * DAY_SECONDS)));
      const track = pickWeighted(week);
      record(track, cursor);
      cursor += Math.floor(track.durationMs / 1_000) + 10 + Math.floor(random() * 30);
    }
  }
  return plays.sort((a, b) => a.offsetSeconds - b.offsetSeconds);
}

export function splitHistory(
  plays: readonly BenchPlay[],
  trainingDays: number = TRAINING_DAYS,
): {
  training: BenchPlay[];
  heldout: BenchPlay[];
} {
  const boundary = trainingDays * DAY_SECONDS;
  const heldoutEnd = boundary + HELDOUT_DAYS * DAY_SECONDS;
  return {
    training: plays.filter((play) => play.offsetSeconds < boundary),
    heldout: plays.filter(
      (play) => play.offsetSeconds >= boundary && play.offsetSeconds < heldoutEnd,
    ),
  };
}

export interface HeldOutScore {
  recommended: string[];
  returned: number;
  hits: number;
  /** hits / TOP_K (20), even on a short list: a precision@20, per the criterion. */
  shareOfTop20: number;
  completedHits: number;
  completedShareOfTop20: number;
}

/** Share of the top 20 actually played in the held-out week (completed primary; any-play alongside). */
export function shareOfTop20(
  recommended: readonly string[],
  heldoutIds: ReadonlySet<string>,
  completedHeldoutIds: ReadonlySet<string>,
  k: number = TOP_K,
): HeldOutScore {
  const top = recommended.slice(0, k);
  const hits = top.filter((id) => heldoutIds.has(id)).length;
  const completedHits = top.filter((id) => completedHeldoutIds.has(id)).length;
  return {
    recommended: [...recommended],
    returned: recommended.length,
    hits,
    shareOfTop20: hits / k,
    completedHits,
    completedShareOfTop20: completedHits / k,
  };
}

/**
 * The shipped `because_you_play` ranking itself, evaluated as of `asOf`:
 * delegates to `mostPlayedTrackIds` so the bench number cannot drift from the
 * shipped score, decay constant or tie-break. Plays at/after `as_of` are
 * excluded by time, which is what hides the held-out week from the ranking.
 */
export async function top20ByRecencyScore(
  sql: Sql,
  asOf: Date,
  limit: number = TOP_K,
): Promise<string[]> {
  return mostPlayedTrackIds(sql, limit, asOf);
}

export interface BenchResult {
  seed: number;
  /** Week N whose end is the scoring boundary; week N+1 is held out. Default 8. */
  week: number;
  anchorDay: string;
  scoring: string;
  catalogue: { artists: number; albums: number; tracks: number };
  training: { days: number; plays: number; distinctTracks: number };
  heldout: {
    days: number;
    plays: number;
    distinctTracks: number;
    completedPlays: number;
    completedDistinctTracks: number;
  };
  top20: string[];
  hits: number;
  shareOfTop20: number;
  completedHits: number;
  completedShareOfTop20: number;
  randomBaselineShare: number;
  target: number;
  meetsTarget: boolean;
}

async function insertCatalogue(sql: Sql, catalogue: BenchCatalogue): Promise<void> {
  for (const artist of catalogue.artists) {
    await sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${artist.id}, ${artist.name}, ${artist.name.toLowerCase()}, ${artist.name})
    `;
  }
  for (const album of catalogue.albums) {
    await sql`
      INSERT INTO albums (id, album_artist_id, title, title_key, year)
      VALUES (${album.id}, ${album.albumArtistId}, ${album.title}, ${album.title.toLowerCase()}, ${album.year})
    `;
  }
  for (const track of catalogue.tracks) {
    await sql`
      INSERT INTO tracks (
        id, album_id, genre_id, title, title_key, track_no, disc_no, duration_ms, year,
        codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
        metadata_confidence, file_path, sha256, file_size, added_at, search_doc
      ) VALUES (
        ${track.id}, ${track.albumId}, NULL, ${track.title}, ${track.title.toLowerCase()},
        ${track.trackNo}, 1, ${track.durationMs}, ${track.year},
        'flac', 'flac', 900, 'lossless', 44100, 2, 'high', ${track.filePath}, ${track.sha256},
        ${track.durationMs}, now() - (${track.addedDaysAgo} * interval '1 day'),
        to_tsvector('simple', ${track.title})
      )
    `;
  }
  for (const album of catalogue.albums) {
    await sql`
      INSERT INTO track_artists (track_id, artist_id, position)
      SELECT id, ${album.albumArtistId}, 0 FROM tracks WHERE album_id = ${album.id}
      ON CONFLICT DO NOTHING
    `;
  }
}

async function insertPlays(
  sql: Sql,
  plays: readonly BenchPlay[],
  trainingStartMs: number,
  firstSequence: number,
): Promise<number> {
  let sequence = firstSequence;
  for (const play of plays) {
    const startedAt = new Date(trainingStartMs + play.offsetSeconds * 1_000);
    await sql`
      INSERT INTO play_events (id, event_id, device_id, track_id, started_at, ms_played, completed, source)
      VALUES (
        ${EVENT_ID(sequence)}, ${EVENT_KEY_ID(sequence)}, ${DEVICE_ID}, ${play.trackId},
        ${startedAt}, ${play.msPlayed}, ${play.completed}, 'cli'
      )
    `;
    sequence += 1;
  }
  return sequence;
}

/**
 * Seed the catalogue and training plays, score the top 20 as of the boundary,
 * then insert the held-out week and measure the hits. `week` (1..8, default 8)
 * picks the boundary: end of that week, following week held out. `anchorDayMs`
 * is the UTC midnight the held-out week ends on; when omitted it is read from
 * the database.
 */
export async function runBench(
  sql: Sql,
  options: { seed?: number; anchorDayMs?: number; week?: number } = {},
): Promise<BenchResult> {
  const seed = options.seed ?? BENCH_SEED_DEFAULT;
  const week = options.week ?? DEFAULT_WEEK;
  if (!Number.isInteger(week) || week < 1 || week > MAX_WEEK) {
    throw new Error(`--week must be an integer in 1..${MAX_WEEK}, got ${week}`);
  }
  const trainingDays = week * 7;
  const random = mulberry32(seed);
  const catalogue = buildCatalogue(random);
  const plays = generateHistory(random, catalogue);
  const { training, heldout } = splitHistory(plays, trainingDays);

  let anchorDayMs = options.anchorDayMs;
  if (anchorDayMs === undefined) {
    const rows = await sql<{ anchor_day: string }[]>`
      SELECT date_trunc('day', now())::date::text AS anchor_day
    `;
    anchorDayMs = Date.parse(`${rows[0]!.anchor_day}T00:00:00Z`);
  }
  const trainingStartMs = anchorDayMs - (trainingDays + HELDOUT_DAYS) * DAY_SECONDS * 1_000;
  const boundary = new Date(trainingStartMs + trainingDays * DAY_SECONDS * 1_000);

  await resetDatabase(sql);
  await insertCatalogue(sql, catalogue);
  let nextSequence = await insertPlays(sql, training, trainingStartMs, 1);

  // Leakage guard: no play at/after the boundary may exist when scoring.
  const leaked = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM play_events WHERE started_at >= ${boundary}
  `;
  if ((leaked[0]?.n ?? 0) !== 0) {
    throw new Error(`held-out plays present before scoring (${leaked[0]!.n} rows >= boundary)`);
  }

  const top20 = await top20ByRecencyScore(sql, boundary);
  nextSequence = await insertPlays(sql, heldout, trainingStartMs, nextSequence);
  void nextSequence;

  const heldoutIds = new Set(heldout.map((play) => play.trackId));
  const completedHeldoutIds = new Set(
    heldout.filter((play) => play.completed).map((play) => play.trackId),
  );
  const score = shareOfTop20(top20, heldoutIds, completedHeldoutIds);
  return {
    seed,
    week,
    anchorDay: new Date(anchorDayMs).toISOString().slice(0, 10),
    scoring:
      `sum(exp(-(boundary - started_at)/${PLAY_DECAY_SECONDS / DAY_SECONDS}d)) over plays before day ${trainingDays}, ` +
      'ORDER BY score DESC, max(started_at) DESC, track_id ASC (mostPlayedTrackIds, called directly)',
    catalogue: {
      artists: catalogue.artists.length,
      albums: catalogue.albums.length,
      tracks: catalogue.tracks.length,
    },
    training: {
      days: trainingDays,
      plays: training.length,
      distinctTracks: new Set(training.map((play) => play.trackId)).size,
    },
    heldout: {
      days: HELDOUT_DAYS,
      plays: heldout.length,
      distinctTracks: heldoutIds.size,
      completedPlays: heldout.filter((play) => play.completed).length,
      completedDistinctTracks: completedHeldoutIds.size,
    },
    top20: score.recommended,
    hits: score.hits,
    shareOfTop20: score.shareOfTop20,
    completedHits: score.completedHits,
    completedShareOfTop20: score.completedShareOfTop20,
    randomBaselineShare: completedHeldoutIds.size / catalogue.tracks.length,
    target: TARGET_SHARE,
    // Met on the completed-only share: a skip (ADR-0012) is not a play.
    meetsTarget: score.completedShareOfTop20 >= TARGET_SHARE,
  };
}

export interface BenchArgs {
  seed: number;
  json: boolean;
  /** Week N whose end is the scoring boundary (1..8, default 8). */
  week: number;
}

/** Strict parsing: `--seed=7` / `--seed 7` / `--week=4` / `--week 4` / `--json`; anything else throws. */
export function parseBenchArgs(argv: readonly string[]): BenchArgs {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv];
  let seed = BENCH_SEED_DEFAULT;
  let json = false;
  let week = DEFAULT_WEEK;
  let seedSeen = false;
  let weekSeen = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === '--json') {
      if (json) throw new Error('--json given twice');
      json = true;
    } else if (arg === '--seed' || arg.startsWith('--seed=')) {
      if (seedSeen) throw new Error('--seed given twice');
      seedSeen = true;
      const inline = arg === '--seed' ? undefined : arg.slice('--seed='.length);
      let value: string;
      if (inline !== undefined) {
        if (inline === '') throw new Error('--seed requires a non-empty value');
        value = inline;
      } else {
        const next = args[i + 1];
        if (next === undefined || next.startsWith('--')) {
          throw new Error('--seed requires a value (use --seed=<int> or --seed <int>)');
        }
        value = next;
        i += 1;
      }
      seed = Number(value);
      if (!Number.isInteger(seed)) throw new Error(`--seed must be an integer, got ${value}`);
    } else if (arg === '--week' || arg.startsWith('--week=')) {
      if (weekSeen) throw new Error('--week given twice');
      weekSeen = true;
      const inline = arg === '--week' ? undefined : arg.slice('--week='.length);
      let value: string;
      if (inline !== undefined) {
        if (inline === '') throw new Error('--week requires a non-empty value');
        value = inline;
      } else {
        const next = args[i + 1];
        if (next === undefined || next.startsWith('--')) {
          throw new Error('--week requires a value (use --week=<int> or --week <int>)');
        }
        value = next;
        i += 1;
      }
      week = Number(value);
      if (!Number.isInteger(week) || week < 1 || week > MAX_WEEK) {
        throw new Error(`--week must be an integer in 1..${MAX_WEEK}, got ${value}`);
      }
    } else {
      throw new Error(
        `unrecognised argument: ${arg} (expected --json, --seed[=]<int> or --week[=]<int>)`,
      );
    }
  }
  return { seed, json, week };
}

function formatResult(result: BenchResult): string {
  const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;
  return [
    `Recommendation bench (seed ${result.seed}, week ${result.week}, anchor day ${result.anchorDay})`,
    `Scoring: ${result.scoring}`,
    `Catalogue: ${result.catalogue.tracks} tracks, ${result.catalogue.albums} albums, ${result.catalogue.artists} artists`,
    `Training (week N = week ${result.week}): ${result.training.plays} plays over ${result.training.days} days (${result.training.distinctTracks} distinct tracks)`,
    `Held out (week ${result.week + 1}): ${result.heldout.plays} plays over ${result.heldout.days} days (${result.heldout.distinctTracks} distinct tracks; ${result.heldout.completedDistinctTracks} completed-only)`,
    `Top 20: ${result.top20.join(', ')}`,
    `Hits in held-out week (completed-only, primary): ${result.completedHits}/20 = ${pct(result.completedShareOfTop20)} (any-play incl. skips: ${result.hits}/20 = ${pct(result.shareOfTop20)})`,
    `Random baseline (completed-only distinct / catalogue): ${pct(result.randomBaselineShare)}`,
    `Target ${pct(result.target)}: ${result.meetsTarget ? 'met' : 'missed'} on synthetic history (see TESTING.md section 6.2).`,
  ].join('\n');
}

async function main(): Promise<void> {
  const databaseUrl = process.env.BENCH_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'BENCH_DATABASE_URL or TEST_DATABASE_URL is required (a disposable database; the script ' +
        'truncates it), e.g. TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_lane_gates pnpm bench:recommendations',
    );
  }
  const dbName = new URL(databaseUrl).pathname.replace(/^\//, '');
  if (dbName === 'berrydisco_test' || dbName === 'berrydisco') {
    throw new Error(`refusing to truncate database "${dbName}"; use a disposable bench database`);
  }
  const { seed, json, week } = parseBenchArgs(process.argv.slice(2));
  const sql = createSql(databaseUrl, { max: 4, applicationName: 'berrydisco-bench-recommendations' });
  try {
    await migrate(sql);
    const result = await runBench(sql, { seed, week });
    console.log(json ? JSON.stringify(result, null, 2) : formatResult(result));
    if (process.env.BENCH_FAIL_ON_MISS === '1' && !result.meetsTarget) {
      process.exitCode = 1;
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const isMain =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

/**
 * Builds a *real-file* library for the two measurements the SQL-inflated catalogue cannot answer:
 * ROADMAP M3 exit criterion 5 (`organise library` on the 2k fixture) and M4 exit criterion 1
 * (audio features on ≥ 95 % of a 2k library within 24 h). Both criteria are stated at the
 * 2 000-track reference library of PRODUCT_SPEC §10.1, which is the default `SEED_COUNT`; the
 * 20 000-file runs recorded in TESTING §6.1 were stress runs and need `SEED_COUNT=20000`.
 * `scripts/load-test.ts --seed` fills the index with rows whose `file_path` does not exist,
 * which is right for browse and streaming numbers and useless
 * here: the organiser renames files and the analyser decodes them.
 *
 * One source MP3 is generated with the runtime image's ffmpeg and hard-linked `--count` times, so
 * 2 000 real paths cost one file's bytes and every decode is real work. The rows are inserted
 * directly (this is a fixture, not an import test): distinct `sha256`, real `file_path`, the same
 * metadata shape the load seed uses, and a flat layout the organiser has something to do with.
 *
 *   SEED_DATABASE_URL=postgres://… SEED_DOCKER_VOLUME=berrydisco-load_loaddata \
 *     pnpm exec tsx scripts/seed-real-library.ts
 *
 * Env: `SEED_COUNT` (default 2000), `SEED_DURATION_SECONDS` (default 180), `SEED_IMAGE`
 * (default `berrydisco:0.1.0`), `SEED_LAYOUT` (`flat` default, or `canonical` to pre-organise).
 */
import { execFileSync } from 'node:child_process';
import { createSql } from '@berrydisco/db';

const DATABASE_URL = process.env.SEED_DATABASE_URL ?? process.env.LOADTEST_DATABASE_URL ?? '';
const VOLUME = process.env.SEED_DOCKER_VOLUME ?? 'berrydisco-load_loaddata';
const IMAGE = process.env.SEED_IMAGE ?? 'berrydisco:0.1.0';
const COUNT = Number(process.env.SEED_COUNT ?? 2_000);
const DURATION_SECONDS = Number(process.env.SEED_DURATION_SECONDS ?? 180);
const LAYOUT = process.env.SEED_LAYOUT === 'canonical' ? 'canonical' : 'flat';

const ARTIST_ID = '0194d3f3-2000-7000-8000-000000000001';
const albumId = (index: number): string => `0194d3f3-3000-7000-8000-${String(index).padStart(12, '0')}`;
const trackId = (index: number): string => `0194d3f3-4000-7000-8000-${String(index).padStart(12, '0')}`;
const ALBUM_COUNT = 400;

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

function run(command: string, args: string[], timeout = 3_600_000): string {
  return execFileSync(command, args, { encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 });
}

/** Hard-links the source MP3 into the stack's `/data` volume; no host path is assumed. */
function createFiles(): void {
  const canonical = LAYOUT === 'canonical';
  const script = [
    'set -e',
    'mkdir -p /data/library/seed/flat',
    'if [ ! -f /data/library/seed/source.mp3 ]; then',
    `  ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=220:duration=${DURATION_SECONDS}" -c:a libmp3lame -b:a 128k /data/library/seed/source.mp3`,
    'fi',
    canonical
      ? // The organiser's own tree, so the run starts with nothing to move.
        `for i in $(seq 1 ${COUNT}); do` +
        ' a=$((i % ' +
        ALBUM_COUNT +
        ' + 1));' +
        ' d="/data/library/seed/Real Bench Artist/Real Bench Album $a";' +
        ' mkdir -p "$d";' +
        ' ln -f /data/library/seed/source.mp3 "$d/$(printf %02d $((i % 20 + 1))) Real Bench Track $i.mp3";' +
        ' done'
      : `seq 1 ${COUNT} | xargs -P 8 -I{} ln -f /data/library/seed/source.mp3 /data/library/seed/flat/track-{}.mp3`,
    'find /data/library/seed -type f | wc -l',
  ].join('\n');
  log(`files: ${
    canonical ? `${COUNT} canonical-tree files` : `${COUNT} flat files`
  } in volume ${VOLUME} (hard links, one inode)`);
  const started = Date.now();
  const output = run('docker', [
    'run',
    '--rm',
    '-v',
    `${VOLUME}:/data`,
    '--entrypoint',
    'sh',
    IMAGE,
    '-c',
    script,
  ]);
  log(`files: ${output.trim().split('\n').at(-1)} paths after ${Date.now() - started} ms`);
}

async function insertRows(): Promise<void> {
  const sql = createSql(DATABASE_URL, { max: 4, applicationName: 'berrydisco-seed-real' });
  try {
    const before = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    const existing = Number(before[0]?.count ?? 0);
    if (existing > 0) {
      throw new Error(
        `the database already holds ${existing} tracks; this fixture wants an empty catalogue ` +
          '(docker compose down -v, then up -d, then run it)',
      );
    }

    await sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${ARTIST_ID}, 'Real Bench Artist', 'real bench artist', 'Real Bench Artist')
      ON CONFLICT DO NOTHING
    `;
    log(`rows: artist ${ARTIST_ID}`);
    await sql`
      INSERT INTO albums (id, album_artist_id, title, title_key, year)
      SELECT
        ('0194d3f3-3000-7000-8000-' || lpad(i::text, 12, '0'))::uuid,
        ${ARTIST_ID}::uuid,
        'Real Bench Album ' || i,
        'real bench album ' || i,
        1990 + (i % 30)
      FROM generate_series(1, ${ALBUM_COUNT}) AS i
      ON CONFLICT DO NOTHING
    `;
    log(`rows: ${ALBUM_COUNT} albums`);

    const started = Date.now();
    // One row per file, inserted in 2 000-row chunks so the statement does not hold a
    // 20 000-element parameter list.
    const chunk = 2_000;
    for (let from = 1; from <= COUNT; from += chunk) {
      const to = Math.min(COUNT, from + chunk - 1);
      await sql`
        INSERT INTO tracks (
          id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
          codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
          metadata_confidence, file_path, sha256, file_size, added_at, search_doc
        )
        SELECT
          ('0194d3f3-4000-7000-8000-' || lpad(i::text, 12, '0'))::uuid,
          ('0194d3f3-3000-7000-8000-' || lpad((i % ${ALBUM_COUNT} + 1)::text, 12, '0'))::uuid,
          'Real Bench Track ' || i,
          'real bench track ' || i,
          (i % 20) + 1,
          1,
          ${DURATION_SECONDS * 1000},
          1990 + (i % 30),
          'mp3',
          'mp3',
          128,
          'lossy',
          44100,
          2,
          'high',
          CASE WHEN ${LAYOUT} = 'canonical' THEN
            'seed/Real Bench Artist/Real Bench Album ' || ((i % ${ALBUM_COUNT}) + 1) ||
              '/' || lpad((i % 20 + 1)::text, 2, '0') || ' Real Bench Track ' || i || '.mp3'
          ELSE
            'seed/flat/track-' || i || '.mp3'
          END,
          md5('real-' || i) || md5('real-salt-' || i),
          2881036,
          now() - (i || ' minutes')::interval,
          to_tsvector('simple',
            'Real Bench Track ' || i || ' Real Bench Artist Real Bench Album ' ||
              ((i % ${ALBUM_COUNT}) + 1))
        FROM generate_series(${from}::int, ${to}::int) AS i
      `;
    }
    log(`rows: ${COUNT} tracks in ${Date.now() - started} ms`);

    await sql`
      INSERT INTO track_artists (track_id, artist_id, position)
      SELECT id, ${ARTIST_ID}::uuid, 0 FROM tracks
    `;
    await sql`ANALYZE tracks, albums, artists, track_artists`;
    const total = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    log(`rows: ${total[0]?.count} tracks, ANALYZE done, layout=${LAYOUT}`);
  } finally {
    await sql.end({ timeout: 5 }).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  if (!DATABASE_URL) throw new Error('SEED_DATABASE_URL (or LOADTEST_DATABASE_URL) is required');
  if (!Number.isInteger(COUNT) || COUNT < 1) throw new Error(`SEED_COUNT must be a positive integer`);
  log(
    `fixture: ${COUNT} tracks, ${DURATION_SECONDS} s each, layout=${LAYOUT}, image=${IMAGE}, ` +
      `volume=${VOLUME}`,
  );
  createFiles();
  await insertRows();
  // The ids are printed so a caller can enqueue one analysis or one organise plan without a query.
  log(`ids: first track ${trackId(1)}, first album ${albumId(1)}`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});

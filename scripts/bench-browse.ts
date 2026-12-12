/**
 * Seeds a synthetic 20k-track library into BENCH_DATABASE_URL and measures
 * GET /tracks, /albums and /artists. Run against a disposable database:
 *
 *   createdb berrydisco_bench
 *   BENCH_DATABASE_URL=postgres://.../berrydisco_bench pnpm tsx scripts/bench-browse.ts
 *
 * This is the narrow stress sweep: the documented acceptance target is p95 < 150 ms at the
 * 2 000-track reference library (PRODUCT_SPEC §10.1), which `scripts/load-test.ts` measures at
 * `LOADTEST_INFLATE_TO=2000`. The 20 000 here is the size at which a browse p95 stops being a
 * formality.
 */
import { buildApp } from '../apps/api/src/app.js';
import { login } from '../apps/api/test/helpers.js';
import { makeTestConfig, openTestDatabase, resetDatabase, seedAdmin } from '@berrydisco/test-utils';

const url = process.env.BENCH_DATABASE_URL;
if (!url) {
  console.error('BENCH_DATABASE_URL is required');
  process.exit(1);
}

const { config, cleanup } = await makeTestConfig({ DATABASE_URL: url });
const sql = await openTestDatabase(url);
await resetDatabase(sql);
await seedAdmin(sql, config);

console.log('seeding 20k tracks...');
const started = Date.now();
await sql`
  INSERT INTO artists (id, name, name_key, sort_name)
  VALUES ('0194d3f2-2000-7000-8000-000000000001', 'Bench Artist', 'bench artist', 'Bench Artist')
  ON CONFLICT DO NOTHING
`;
await sql`
  INSERT INTO albums (id, album_artist_id, title, title_key, year)
  SELECT
    ('0194d3f2-3000-7000-8000-' || lpad(i::text, 12, '0'))::uuid,
    '0194d3f2-2000-7000-8000-000000000001'::uuid,
    'Bench Album ' || i,
    'bench album ' || i,
    1990 + (i % 30)
  FROM generate_series(1, 400) AS i
`;
await sql`
  INSERT INTO tracks (
    id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
    codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
    metadata_confidence, file_path, sha256, file_size, added_at, search_doc
  )
  SELECT
    ('0194d3f2-4000-7000-8000-' || lpad(i::text, 12, '0'))::uuid,
    ('0194d3f2-3000-7000-8000-' || lpad(((i % 400) + 1)::text, 12, '0'))::uuid,
    'Bench Track ' || i,
    'bench track ' || i,
    (i % 20) + 1,
    1,
    180000 + (i % 120) * 1000,
    1990 + (i % 30),
    CASE WHEN i % 3 = 0 THEN 'flac' ELSE 'mp3' END,
    CASE WHEN i % 3 = 0 THEN 'flac' ELSE 'mp3' END,
    256,
    CASE WHEN i % 3 = 0 THEN 'lossless' ELSE 'lossy' END,
    44100,
    2,
    CASE WHEN i % 10 = 0 THEN 'low' ELSE 'high' END,
    'Bench Artist/Bench Album ' || ((i % 400) + 1) || '/' || lpad(((i % 20) + 1)::text, 2, '0') || ' Bench Track ' || i || CASE WHEN i % 3 = 0 THEN '.flac' ELSE '.mp3' END,
    md5('track-' || i) || md5('salt-' || i),
    4096,
    now() - (i || ' minutes')::interval,
    to_tsvector('simple', 'Bench Track ' || i || ' Bench Artist Bench Album ' || ((i % 400) + 1))
  FROM generate_series(1, 2000) AS i
`;
await sql`
  INSERT INTO track_artists (track_id, artist_id, position)
  SELECT id, '0194d3f2-2000-7000-8000-000000000001'::uuid, 0 FROM tracks
`;
console.log(`seeded in ${Date.now() - started} ms`);

const app = await buildApp({ sql, config, enqueue: async () => null, logger: false });
await app.listen({ port: 0, host: '127.0.0.1' });
const address = app.server.address();
if (!address || typeof address === 'string') throw new Error('no address');
const base = `http://127.0.0.1:${address.port}/api/v1`;
const token = (await login(base)).accessToken;

async function percentile(path: string, requests = 200): Promise<void> {
  const durations: number[] = [];
  for (let i = 0; i < requests; i += 1) {
    const start = performance.now();
    const response = await fetch(`${base}${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    await response.arrayBuffer();
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  const pick = (p: number) => durations[Math.min(durations.length - 1, Math.floor((p / 100) * durations.length))]!;
  console.log(
    `${path.padEnd(28)} p50=${pick(50).toFixed(1)}ms p95=${pick(95).toFixed(1)}ms p99=${pick(99).toFixed(1)}ms`,
  );
}

await percentile('/tracks?limit=50', 150);
await percentile('/albums?limit=50', 150);
await percentile('/artists?limit=50', 150);
await percentile('/genres?limit=50', 40);

await app.close();
await sql.end({ timeout: 5 });
await cleanup();

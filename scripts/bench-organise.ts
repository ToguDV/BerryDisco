/**
 * Measures ROADMAP M3 exit criterion 5 against a real-file library: the dry-run plan on the
 * whole catalogue, then the apply, while a browse loop runs to answer the second half of the criterion
 * ("browsing and playing stay responsive — no head-of-line blocking between worker and API").
 * The criterion is stated at the 2 000-track reference library of PRODUCT_SPEC §10.1, which is
 * `SEED_COUNT`'s default; the 20 000-track numbers in TESTING §6.1 were a stress run.
 *
 *   ORGANISE_EMAIL=… ORGANISE_PASSWORD=… pnpm exec tsx scripts/bench-organise.ts
 *
 * It needs a catalogue the organiser has something to do with: `scripts/seed-real-library.ts`
 * with the default `flat` layout. Against a canonical tree the plan's `moves` is 0 and the
 * numbers mean nothing, which the report says instead of printing a fast zero.
 *
 * Env: `ORGANISE_BASE_URL` (default `http://127.0.0.1:18181/api/v1`), `ORGANISE_BROWSE_MS`
 * (default 200), `ORGANISE_TIMEOUT_MS` (default 900000). No dependency beyond `fetch`.
 */
interface Session {
  accessToken: string;
}

interface Plan {
  generatedAt: string;
  summary: { tracks: number; moves: number; unchanged: number; collisions: number; blocked: number };
  truncated: boolean;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

const BASE = (process.env.ORGANISE_BASE_URL ?? 'http://127.0.0.1:18181/api/v1').replace(/\/$/, '');
const EMAIL = process.env.ORGANISE_EMAIL ?? process.env.LOADTEST_EMAIL ?? '';
const PASSWORD = process.env.ORGANISE_PASSWORD ?? process.env.LOADTEST_PASSWORD ?? '';
const BROWSE_MS = Number(process.env.ORGANISE_BROWSE_MS ?? 200);
const TIMEOUT_MS = Number(process.env.ORGANISE_TIMEOUT_MS ?? 900_000);

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, Math.max(0, ms)));
}

async function login(): Promise<Session> {
  const response = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: EMAIL,
      password: PASSWORD,
      deviceId: '0194d3f3-9000-7000-8000-00000000beef',
      deviceName: 'organise-bench',
      platform: 'cli',
    }),
  });
  if (response.status !== 200) throw new Error(`login failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as Session;
}

async function call<T>(session: Session, path: string, init: RequestInit = {}): Promise<{ body: T; ms: number }> {
  const started = performance.now();
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${session.accessToken}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  const text = await response.text();
  const ms = performance.now() - started;
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${response.status}: ${text.slice(0, 300)}`);
  return { body: JSON.parse(text) as T, ms };
}

async function plan(session: Session, limit: number): Promise<{ body: Plan; ms: number }> {
  return call<Plan>(session, `/library/organise/plan?limit=${limit}`);
}

async function main(): Promise<void> {
  if (!EMAIL || !PASSWORD) throw new Error('ORGANISE_EMAIL and ORGANISE_PASSWORD are required');
  const session = await login();
  log(`logged in against ${BASE}`);

  const before = await plan(session, 1);
  log(
    `plan: ${before.body.summary.tracks} tracks, ${before.body.summary.moves} moves, ` +
      `${before.body.summary.unchanged} unchanged, ${before.body.summary.collisions} collisions, ` +
      `${before.body.summary.blocked} blocked, truncated=${before.body.truncated} — ${round1(before.ms)} ms`,
  );
  if (before.body.summary.moves === 0) {
    log('nothing to organise: the catalogue is already canonical, so the rest would measure zero work');
    return;
  }

  // Browse loop: one page every BROWSE_MS while the apply runs, recorded per request.
  const browse: number[] = [];
  let browsing = true;
  const browseErrors: string[] = [];
  const browseLoop = (async () => {
    while (browsing) {
      try {
        const { ms } = await call<unknown>(session, '/tracks?limit=50&sort=-addedAt', { method: 'GET' });
        browse.push(ms);
      } catch (error) {
        browseErrors.push(error instanceof Error ? error.message : String(error));
      }
      await sleep(BROWSE_MS);
    }
  })();

  // One track to stream during the apply: `playing stays responsive` is half the criterion.
  const firstPage = await call<{ items: { id: string }[] }>(session, '/tracks?limit=1');
  const streamTrackId = firstPage.body.items[0]?.id;

  const stream: { totalMs: number[]; errors: number; bytes: number } = { totalMs: [], errors: 0, bytes: 0 };
  const streamLoop = (async () => {
    while (browsing) {
      if (streamTrackId) {
        const started = performance.now();
        try {
          const response = await fetch(`${BASE}/tracks/${streamTrackId}/stream`, {
            headers: { authorization: `Bearer ${session.accessToken}`, range: 'bytes=0-65535' },
          });
          const body = await response.arrayBuffer();
          stream.totalMs.push(performance.now() - started);
          stream.bytes += body.byteLength;
          if (response.status !== 206) stream.errors += 1;
        } catch {
          stream.errors += 1;
        }
      }
      await sleep(2_000);
    }
  })();

  const applyStarted = Date.now();
  const accepted = await call<{ status: string; jobId: string }>(session, '/library/organise/apply', {
    method: 'POST',
    body: JSON.stringify({ confirm: true }),
  });
  log(`apply: ${accepted.body.status}, job ${accepted.body.jobId}, accepted in ${round1(accepted.ms)} ms`);

  let current = before.body;
  let settled = 0;
  while (Date.now() - applyStarted < TIMEOUT_MS) {
    await sleep(2_000);
    current = (await plan(session, 1)).body;
    if (current.summary.moves === 0) {
      settled += 1;
      if (settled >= 2) break;
    } else {
      settled = 0;
    }
  }
  const applyMs = Date.now() - applyStarted;
  browsing = false;
  await Promise.all([browseLoop, streamLoop]);

  if (current.summary.moves !== 0) {
    log(`apply: did not settle within ${TIMEOUT_MS} ms — ${current.summary.moves} moves left`);
  }
  const after = await plan(session, 1);
  const report = {
    baseUrl: BASE,
    planMs: round1(before.ms),
    plan: before.body.summary,
    acceptedMs: round1(accepted.ms),
    applyMs,
    applyPerTrackMs: round1(applyMs / Math.max(1, before.body.summary.moves)),
    after: after.body.summary,
    afterPlanMs: round1(after.ms),
    browse: {
      requests: browse.length,
      errors: browseErrors.length,
      p50Ms: round1(percentile(browse, 50)),
      p95Ms: round1(percentile(browse, 95)),
      maxMs: round1(percentile(browse, 100)),
    },
    stream: {
      requests: stream.totalMs.length,
      errors: stream.errors,
      bytes: stream.bytes,
      p50Ms: round1(percentile(stream.totalMs, 50)),
      p95Ms: round1(percentile(stream.totalMs, 95)),
      maxMs: round1(percentile(stream.totalMs, 100)),
    },
  };
  log(JSON.stringify(report, null, 2));
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});

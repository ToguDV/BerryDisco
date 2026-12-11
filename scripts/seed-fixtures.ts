/**
 * Deterministic fixture seeding for contract property testing (A23): logs in to a running
 * stack and uploads the committed fixtures through the real upload pipeline
 * (`POST /uploads` → chunk `PUT` → `complete` → `import.upload`), so a Schemathesis run
 * against `docs/api/openapi.yaml` exercises populated read endpoints instead of only the
 * login and empty-library paths. This is the local counterpart of the seeded admin the
 * nightly workflow in `.github/workflows/schemathesis.yml` boots.
 *
 *   SEED_BASE_URL=http://127.0.0.1:8080/api/v1 SEED_EMAIL=… SEED_PASSWORD=… \
 *     pnpm exec tsx scripts/seed-fixtures.ts
 *
 * Env: `SEED_BASE_URL` (default `http://127.0.0.1:8080/api/v1`), `SEED_EMAIL` and
 * `SEED_PASSWORD` (required; the stack's seeded admin), `SEED_FIXTURE_DIR` (default
 * `test/fixtures`). Prints one JSON line per imported fixture with its track id; a fixture
 * that fails to import exits non-zero rather than seeding a partial library silently.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const BASE_URL = (process.env.SEED_BASE_URL ?? 'http://127.0.0.1:8080/api/v1').replace(/\/$/, '');
const EMAIL = process.env.SEED_EMAIL ?? '';
const PASSWORD = process.env.SEED_PASSWORD ?? '';
const FIXTURE_DIR = process.env.SEED_FIXTURE_DIR ?? 'test/fixtures';
/** Committed audio fixtures the import pipeline accepts (the e2e set in TESTING §7.3). */
const FIXTURES = ['01-test-track.flac', '02-mp3-track.mp3', '05-second-track.flac'] as const;
const CHUNK_SIZE_BYTES = 8 * 1024 * 1024;
const CONTENT_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
};

if (!EMAIL || !PASSWORD) {
  process.stderr.write('SEED_EMAIL and SEED_PASSWORD are required (the stack seeded admin).\n');
  process.exit(2);
}

async function call(
  path: string,
  init: RequestInit & { token?: string },
): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  const headers = new Headers(init.headers);
  headers.set('idempotency-key', randomUUID());
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  const response = await fetch(`${BASE_URL}${path}`, { ...init, headers });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // Non-JSON error bodies stay in `text` for the failure message below.
  }
  return { status: response.status, json, text };
}

async function uploadAndImport(token: string, filename: string, bytes: Buffer): Promise<string> {
  const dot = filename.lastIndexOf('.');
  const contentType = CONTENT_TYPES[filename.slice(dot)] ?? 'application/octet-stream';
  const digest = createHash('sha256').update(bytes).digest('hex');
  const init = await call('/uploads', {
    token,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ filename, sizeBytes: bytes.length, sha256: digest, contentType }),
  });
  if (init.status !== 201) {
    throw new Error(`POST /uploads ${filename} -> ${init.status}: ${init.text.slice(0, 300)}`);
  }
  const uploadId = String(init.json.uploadId);
  for (let index = 0, offset = 0; offset < bytes.length; index += 1, offset += CHUNK_SIZE_BYTES) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_SIZE_BYTES));
    const put = await call(`/uploads/${uploadId}/chunks/${index}`, {
      token,
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        'content-range': `bytes ${offset}-${offset + slice.length - 1}/${bytes.length}`,
      },
      body: new Uint8Array(slice),
    });
    if (put.status !== 204) {
      throw new Error(`PUT chunk ${index} ${filename} -> ${put.status}: ${put.text.slice(0, 300)}`);
    }
  }
  const complete = await call(`/uploads/${uploadId}/complete`, {
    token,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  if (complete.status !== 202) {
    throw new Error(`POST complete ${filename} -> ${complete.status}: ${complete.text.slice(0, 300)}`);
  }
  const importId = String(complete.json.importId);
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const poll = await call(`/imports/${importId}`, { token });
    const status = String(poll.json.status);
    if (status === 'succeeded' || status === 'partial') return String(poll.json.trackId);
    if (status === 'failed') throw new Error(`import failed for ${filename}: ${poll.text.slice(0, 300)}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`import of ${filename} did not reach a terminal state within 180 s`);
}

const login = await call('/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (login.status !== 200 || typeof login.json.accessToken !== 'string') {
  process.stderr.write(`login -> ${login.status}: ${login.text.slice(0, 300)}\n`);
  process.exit(1);
}
const token = login.json.accessToken;

// Fail loudly if a named fixture is missing: a silently shorter seed would make the
// Schemathesis record describe a library that was never seeded.
const available = new Set(await readdir(FIXTURE_DIR));
for (const name of FIXTURES) {
  if (!available.has(name)) {
    process.stderr.write(`fixture missing: ${join(FIXTURE_DIR, name)}\n`);
    process.exit(1);
  }
}

for (const name of FIXTURES) {
  const bytes = await readFile(join(FIXTURE_DIR, name));
  const trackId = await uploadAndImport(token, name, bytes);
  process.stdout.write(`${JSON.stringify({ fixture: name, trackId })}\n`);
}

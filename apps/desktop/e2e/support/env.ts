import { resolve } from 'node:path';
import { packagedBinaryPath } from './packaging.js';

/**
 * Playwright loads these files as CommonJS (apps/desktop/package.json has no "type": "module"),
 * so path maths uses `__dirname` rather than `import.meta`.
 */
/** Repository root: <repo>/apps/desktop/e2e/support -> four levels up. */
export const REPO_ROOT = resolve(__dirname, '../../../..');

/**
 * Everything the suite owns lives under `.e2e/` (gitignored): the stack state file,
 * the API/worker logs, the generated long fixture and the per-test Electron profiles.
 */
export const WORK_DIR = resolve(REPO_ROOT, '.e2e');
export const STACK_FILE = resolve(WORK_DIR, 'stack.json');
export const MEDIA_DIR = resolve(WORK_DIR, 'media');
export const LOG_DIR = resolve(WORK_DIR, 'logs');

/** Dedicated database: never the integration one. See docs/qa/TESTING.md §7.3. */
export const DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  'postgres://berrydisco:test@127.0.0.1:55432/berrydisco_e2e';

export const PORT = Number(process.env.E2E_PORT ?? 18_080);
export const BASE_URL = `http://127.0.0.1:${PORT}`;
export const API_BASE_URL = `${BASE_URL}/api/v1`;

/** 44 bytes, not a placeholder, unique to this suite. */
export const JWT_SECRET =
  process.env.E2E_JWT_SECRET ?? 'berrydisco-e2e-only-jwt-secret-0123456789abcdef';

export const ADMIN_EMAIL = 'owner@example.com';
export const ADMIN_PASSWORD = 'e2e-owner-passphrase-9f2c';

/** `release/<appOutDir>/<binary>` for this platform/arch — defined once in `./packaging.js`. */
export const PACKAGED_BINARY = packagedBinaryPath(REPO_ROOT, process.platform, process.arch);

export const FIXTURES = resolve(REPO_ROOT, 'test/fixtures');

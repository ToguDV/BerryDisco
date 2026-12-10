import { mkdirSync, rmSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DATABASE_URL, WORK_DIR } from './support/env';
import {
  assertPortFree,
  migrateDatabase,
  newStackState,
  readLog,
  resetDatabase,
  seedLibrary,
  stackEnv,
  startApi,
  startWorker,
  stopStack,
  waitForHealth,
  writeStack,
  type StackState,
} from './support/stack';

/**
 * Brings up everything the seven scenarios need, once per run (docs/qa/TESTING.md §7.3):
 *
 *   1. drop + create `berrydisco_e2e` on the running Postgres container
 *   2. apply migrations through `pnpm db:migrate` (packages/db/src/migrate-cli.ts)
 *   3. start the real API, which seeds the admin from ADMIN_EMAIL/ADMIN_PASSWORD at boot
 *   4. start the real worker, so imports are actually processed
 *   5. prove the admin exists by logging in over HTTP and import one 30 s fixture
 *
 * Nothing is stubbed: the suite drives the shipped binaries against these processes.
 */
export default async function globalSetup(): Promise<void> {
  rmSync(WORK_DIR, { recursive: true, force: true });
  mkdirSync(WORK_DIR, { recursive: true });

  const dataDir = await mkdtemp(join(tmpdir(), 'berrydisco-e2e-data-'));
  const env = stackEnv({ dataDir, databaseUrl: DATABASE_URL });
  let state: StackState = newStackState(env, dataDir);

  try {
    await assertPortFree();
    await resetDatabase(DATABASE_URL);
    await migrateDatabase(env);

    state = startApi(state);
    state = startWorker(state);
    writeStack(state);

    await waitForHealth(state);
    // Boot logs the seeded admin; seedLibrary logs in with it over HTTP.
    state = await seedLibrary(state);
    writeStack(state);

    process.stdout.write(
      `[e2e] api ${state.apiBaseUrl} · data ${dataDir} · seeded "${state.seeded?.albumTitle ?? '—'}"\n`,
    );
  } catch (error) {
    await stopStack(state);
    const apiLog = await readLog('api.log');
    throw new Error(
      `E2E stack failed to start: ${error instanceof Error ? error.message : String(error)}\n--- api.log ---\n${apiLog.slice(-4_000)}`,
    );
  }
}

import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { STACK_FILE } from './support/env';
import { readStack, readLog, stopStack } from './support/stack';

/**
 * Stops the API and the worker even when every scenario failed, and removes the temp
 * DATA_DIR. It runs after the last test, on failure too, because Playwright still calls
 * globalTeardown when a test throws; the setup's own catch handles a setup failure.
 */
export default async function globalTeardown(): Promise<void> {
  if (!existsSync(STACK_FILE)) return;
  const state = readStack();

  await stopStack(state);

  if (process.env.E2E_KEEP_DATA === '1') {
    process.stdout.write(`[e2e] kept ${state.dataDir} and ${STACK_FILE}\n`);
    return;
  }

  await rm(state.dataDir, { recursive: true, force: true }).catch(() => undefined);

  const apiLog = await readLog('api.log');
  const serverErrors = apiLog.split('\n').filter((line) => line.includes('"statusCode":5'));
  if (serverErrors.length > 0) {
    process.stdout.write(`[e2e] API answered ${serverErrors.length} 5xx response(s):\n${serverErrors.slice(-5).join('\n')}\n`);
  }
}

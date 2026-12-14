/**
 * DEPLOYMENT §6, §11 and OBSERVABILITY §5 promise a real write-and-unlink probe of `DATA_DIR`
 * (`DATA_DIR/.probe-<pid>`), not just an `access(W_OK)` check: the boot probe exists because
 * every permission failure looks identical from a client, and the readiness check uses the same
 * mechanism so a read-only mount or a wrong `chown` is reported before the first import fails.
 */
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { probeDataDir } from './storage-probe.js';

const created: string[] = [];

async function writableDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'berrydisco-probe-'));
  created.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of created.splice(0)) {
    await chmod(dir, 0o700).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

describe('data directory probe', () => {
  it('writes and removes DATA_DIR/.probe-<pid> without leaving the file behind', async () => {
    const dir = await writableDir();
    await probeDataDir(dir);
    expect(await readdir(dir)).toEqual([]);
  });

  it('names the path, the uid and the expected chown when DATA_DIR is not writable', async () => {
    const dir = await writableDir();
    await chmod(dir, 0o500);

    let message = '';
    try {
      await probeDataDir(dir);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(`${dir}/.probe-${process.pid}`);
    expect(message).toMatch(new RegExp(`uid ${process.getuid?.() ?? '\\d+'}`));
    expect(message).toMatch(/chown -R \d+:\d+/);
  });
});

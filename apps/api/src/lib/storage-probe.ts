import { open, unlink } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * DEPLOYMENT §6/§11 and OBSERVABILITY §5: the startup probe and the readiness storage check
 * prove `DATA_DIR` is writable by writing and removing `DATA_DIR/.probe-<pid>`. An
 * `access(W_OK)` check lies on a read-only mount or under a restrictive ACL, and the failure it
 * misses surfaces later as a failed import with no actionable message. The thrown message names
 * the path, the UID the process runs as and the `chown` that would fix it — exactly what the
 * operator-facing documents promise.
 */
export async function probeDataDir(dataDir: string): Promise<void> {
  const probePath = join(dataDir, `.probe-${process.pid}`);
  try {
    const handle = await open(probePath, 'w');
    await handle.close();
    await unlink(probePath);
  } catch (error) {
    const uid = process.getuid?.() ?? -1;
    const gid = process.getgid?.() ?? -1;
    throw new Error(
      `DATA_DIR is not writable: cannot write ${probePath} as uid ${uid}, gid ${gid}. ` +
        `Fix ownership with: sudo chown -R ${uid}:${gid} ${dataDir}`,
      { cause: error },
    );
  }
}

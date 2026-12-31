import 'dotenv/config';
import { mkdir } from 'node:fs/promises';
import { loadConfig, type AppConfig } from './config.js';
import { createSql, enabledQueues, migrate, startBoss } from '@berrydisco/db';
import { ensureAdminUser } from './lib/auth.js';
import { logConfigInvalid } from './lib/log-event.js';
import { probeDataDir } from './lib/storage-probe.js';
import { buildApp } from './app.js';

function loadConfigOrExit(): AppConfig {
  try {
    return loadConfig();
  } catch (error) {
    logConfigInvalid('berrydisco-api', error);
    process.exit(1);
  }
}

const config = loadConfigOrExit();
const sql = createSql(config.DATABASE_URL, {
  max: config.DATABASE_POOL_MAX,
  applicationName: 'berrydisco-api',
});

const log = {
  info: (obj: object, msg?: string) => console.log(msg ?? '', obj),
  warn: (obj: object, msg?: string) => console.warn(msg ?? '', obj),
  error: (obj: object, msg?: string) => console.error(msg ?? '', obj),
};

try {
  const applied = await migrate(sql);
  if (applied.length) log.info({ applied }, 'migrations applied');
  await ensureAdminUser(sql, config);

  // DEPLOYMENT §6: fail before accepting requests when DATA_DIR cannot be written, naming the
  // path, the UID and the chown that fixes it, instead of failing every import later.
  await mkdir(config.dataDir, { recursive: true });
  await probeDataDir(config.dataDir);

  const boss = await startBoss(config.DATABASE_URL, log, {
    // The API enqueues `media.derivative` on a cache miss; the queue must exist only when the
    // cache is enabled, the same rule the worker uses (ADR-0021).
    queues: enabledQueues(config.TRANSCODE_ENABLED, config.enableEnrichment, config.soulseekEnabled),
  });
  const enqueue = async (
    queue: string,
    data: object,
    options?: { singletonKey?: string },
  ) =>
    boss.send(queue, data, {
      retryLimit: 3,
      retryDelay: 30,
      retryBackoff: true,
      ...(options?.singletonKey ? { singletonKey: options.singletonKey } : {}),
    });

  const app = await buildApp({
    sql,
    config,
    enqueue: enqueue as never,
  });

  await app.listen({ host: config.HOST, port: config.PORT });
  log.info({ host: config.HOST, port: config.PORT }, 'BerryDisco API listening');

  const shutdown = async (signal: string) => {
    log.info({ signal }, 'shutting down');
    await app.close().catch(() => undefined);
    await boss.stop({ graceful: true, timeout: 10_000 }).catch(() => undefined);
    await sql.end({ timeout: 10 }).catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
} catch (error) {
  console.error(`Fatal: ${(error as Error).message}`);
  await sql.end({ timeout: 5 }).catch(() => undefined);
  process.exit(1);
}

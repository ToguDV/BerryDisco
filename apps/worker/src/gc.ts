import { readdir, rm, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { LogEvent } from '@berrydisco/contracts';
import type { WorkerContext } from './import.js';
import { evictTranscodeCache, listDerivatives } from './transcode-cache.js';

export interface GcResult {
  expiredUploads: number;
  staleInboxDirs: number;
  idempotencyKeys: number;
  loginFailures: number;
  refreshTokens: number;
  orphanCovers: number;
  orphanDerivatives: number;
  orphanEnrichments: number;
  orphanEnrichmentAttempts: number;
  orphanEnrichmentImages: number;
  evictedDerivatives: number;
  importJobs: number;
}

const INBOX_TTL_MS = 48 * 60 * 60 * 1000;

/** Bytes a path occupies (recursing into directories), for the GC event's `bytesFreed`. */
async function pathBytes(path: string): Promise<number> {
  const info = await stat(path).catch(() => null);
  if (!info) return 0;
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
    total += await pathBytes(join(path, entry.name));
  }
  return total;
}

export async function runGc(ctx: WorkerContext): Promise<GcResult> {
  const result: GcResult = {
    expiredUploads: 0,
    staleInboxDirs: 0,
    idempotencyKeys: 0,
    loginFailures: 0,
    refreshTokens: 0,
    orphanCovers: 0,
    orphanDerivatives: 0,
    orphanEnrichments: 0,
    orphanEnrichmentAttempts: 0,
    orphanEnrichmentImages: 0,
    evictedDerivatives: 0,
    importJobs: 0,
  };
  let bytesFreed = 0;

  const expired = await ctx.sql<{ id: string }[]>`
    UPDATE uploads SET status = 'expired'
    WHERE status = 'open' AND expires_at < now()
    RETURNING id
  `;
  result.expiredUploads = expired.length;
  for (const row of expired) {
    const path = join(ctx.inboxRoot, row.id);
    bytesFreed += await pathBytes(path);
    await rm(path, { recursive: true, force: true });
  }

  const inboxEntries = await readdir(ctx.inboxRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of inboxEntries) {
    if (!entry.isDirectory()) continue;
    const path = join(ctx.inboxRoot, entry.name);
    const info = await stat(path).catch(() => null);
    if (info && Date.now() - info.mtimeMs > INBOX_TTL_MS) {
      bytesFreed += await pathBytes(path);
      await rm(path, { recursive: true, force: true });
      result.staleInboxDirs += 1;
    }
  }

  const keys = await ctx.sql<{ count: number }[]>`
    WITH deleted AS (DELETE FROM idempotency_keys WHERE expires_at < now() RETURNING 1)
    SELECT count(*)::int AS count FROM deleted
  `;
  result.idempotencyKeys = Number(keys[0]?.count ?? 0);

  const failures = await ctx.sql<{ count: number }[]>`
    WITH deleted AS (
      DELETE FROM login_failures WHERE attempted_at < now() - interval '7 days' RETURNING 1
    )
    SELECT count(*)::int AS count FROM deleted
  `;
  result.loginFailures = Number(failures[0]?.count ?? 0);

  const tokens = await ctx.sql<{ count: number }[]>`
    WITH deleted AS (
      DELETE FROM refresh_tokens
      WHERE expires_at < now() - interval '30 days'
         OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '30 days')
      RETURNING 1
    )
    SELECT count(*)::int AS count FROM deleted
  `;
  result.refreshTokens = Number(tokens[0]?.count ?? 0);

  const jobs = await ctx.sql<{ count: number }[]>`
    WITH deleted AS (
      DELETE FROM import_jobs
      WHERE status IN ('succeeded', 'failed', 'partial')
        AND finished_at < now() - make_interval(hours => ${ctx.config.JOB_RETENTION_HOURS})
      RETURNING 1
    )
    SELECT count(*)::int AS count FROM deleted
  `;
  result.importJobs = Number(jobs[0]?.count ?? 0);

  // External metadata cache (`metadata_enrichments`, ADR-0024) has no FK/cascade: a row whose
  // artist, album or track no longer exists is an orphan. Deletes/imports clear their own rows;
  // this sweep catches races and out-of-band removals so the cache cannot outlive its entity.
  const enrichments = await ctx.sql<{ count: number }[]>`
    WITH deleted AS (
      DELETE FROM metadata_enrichments me
      WHERE (me.entity_type = 'artist'
             AND NOT EXISTS (SELECT 1 FROM artists a WHERE a.id = me.entity_id))
         OR (me.entity_type = 'album'
             AND NOT EXISTS (SELECT 1 FROM albums al WHERE al.id = me.entity_id))
         OR (me.entity_type = 'track'
             AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.id = me.entity_id))
      RETURNING 1
    )
    SELECT count(*)::int AS count FROM deleted
  `;
  result.orphanEnrichments = Number(enrichments[0]?.count ?? 0);

  // Failed-lookup attempts have no FK either; remove rows whose entity is gone (ADR-0027).
  const attempts = await ctx.sql<{ count: number }[]>`
    WITH deleted AS (
      DELETE FROM metadata_enrichment_attempts at
      WHERE (at.entity_type = 'artist'
             AND NOT EXISTS (SELECT 1 FROM artists a WHERE a.id = at.entity_id))
         OR (at.entity_type = 'album'
             AND NOT EXISTS (SELECT 1 FROM albums al WHERE al.id = at.entity_id))
         OR (at.entity_type = 'track'
             AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.id = at.entity_id))
      RETURNING 1
    )
    SELECT count(*)::int AS count FROM deleted
  `;
  result.orphanEnrichmentAttempts = Number(attempts[0]?.count ?? 0);

  // Artist photos and external album covers (ADR-0028, ADR-0029) are content-addressed under
  // `derived/enrichment/<kind>/<sha>.<ext>` and referenced by the enrichment payload. Each kind
  // is checked against its own payload field; the same one-hour grace as covers protects a file
  // an in-flight enrichment job has just written before its row commits; unreferenced files
  // whose cache row was deleted (or whose entity disappeared) are pruned.
  const enrichmentImageReferences: Array<{
    kind: 'artist' | 'album';
    field: 'image' | 'cover';
    entityType: 'artist' | 'album';
  }> = [
    { kind: 'artist', field: 'image', entityType: 'artist' },
    { kind: 'album', field: 'cover', entityType: 'album' },
  ];
  for (const { kind, field, entityType } of enrichmentImageReferences) {
    const referencedImages = new Set(
      (
        await ctx.sql<{ sha: string | null }[]>`
          SELECT payload->${field}->>'sha256' AS sha
          FROM metadata_enrichments
          WHERE entity_type = ${entityType} AND payload->${field} IS NOT NULL
        `
      )
        .map((row) => row.sha)
        .filter((sha): sha is string => typeof sha === 'string' && sha.length > 0),
    );
    const imageRoot = join(ctx.derivedRoot, 'enrichment', kind);
    const imageFiles = await readdir(imageRoot).catch(() => []);
    for (const file of imageFiles) {
      const isPartial = file.includes('.part-');
      const sha = file.split('.')[0] ?? '';
      if (!isPartial && sha.length > 0 && referencedImages.has(sha)) continue;
      const path = join(imageRoot, file);
      const info = await stat(path).catch(() => null);
      if (!info || !info.isFile()) continue;
      if (Date.now() - info.mtimeMs < 60 * 60 * 1000) continue;
      await unlink(path).catch(() => undefined);
      bytesFreed += info.size;
      result.orphanEnrichmentImages += 1;
    }
  }

  const referenced = new Set(
    (
      await ctx.sql<{ cover_sha256: string }[]>`
        SELECT cover_sha256 FROM albums WHERE cover_sha256 IS NOT NULL
      `
    ).map((row) => row.cover_sha256),
  );
  const coverRoot = join(ctx.derivedRoot, 'cover');
  const prefixDirs = await readdir(coverRoot, { withFileTypes: true }).catch(() => []);
  for (const prefix of prefixDirs) {
    if (!prefix.isDirectory()) continue;
    const dir = join(coverRoot, prefix.name);
    const files = await readdir(dir).catch(() => []);
    for (const file of files) {
      const sha = file.endsWith('.jpg') ? file.slice(0, -4) : file;
      if (referenced.has(sha)) continue;
      const info = await stat(join(dir, file)).catch(() => null);
      // A cover written by an in-flight import is not an orphan until the
      // import has had time to commit its album row.
      if (!info || Date.now() - info.mtimeMs < 60 * 60 * 1000) continue;
      await unlink(join(dir, file)).catch(() => undefined);
      bytesFreed += info.size;
      result.orphanCovers += 1;
    }
  }

  // Transcode cache (ADR-0021): a derivative whose digest no track owns any more is an orphan;
  // the same one-hour grace as covers protects a file an in-flight job has just written before
  // its track row/commit is visible here.
  const trackHashes = new Set(
    (await ctx.sql<{ sha256: string }[]>`SELECT sha256 FROM tracks`).map((row) => row.sha256),
  );
  for (const entry of await listDerivatives(ctx.derivedRoot)) {
    if (basename(entry.path).startsWith('.part-')) continue;
    const sha = basename(dirname(entry.path));
    if (trackHashes.has(sha)) continue;
    if (Date.now() - entry.mtimeMs < 60 * 60 * 1000) continue;
    await unlink(entry.path).catch(() => undefined);
    await rm(dirname(entry.path), { recursive: false }).catch(() => undefined);
    bytesFreed += entry.bytes;
    result.orphanDerivatives += 1;
  }
  const sweep = await evictTranscodeCache(ctx.derivedRoot, ctx.config.transcodeCacheMaxBytes);
  result.evictedDerivatives = sweep.evicted;
  bytesFreed += sweep.freedBytes;

  ctx.logger.info(
    {
      event: 'library.gc.done' satisfies LogEvent,
      reapedInboxDirs: result.expiredUploads + result.staleInboxDirs,
      reapedDerivedFiles:
        result.orphanCovers +
        result.orphanDerivatives +
        result.orphanEnrichmentImages +
        result.evictedDerivatives,
      bytesFreed,
      ...result,
    },
    'library.gc finished',
  );
  return result;
}

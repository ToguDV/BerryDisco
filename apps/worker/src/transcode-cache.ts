/**
 * The transcode cache is a directory, not a table (ADR-0005, ADR-0021): correctness never depends
 * on it, so its bookkeeping is "walk `derived/transcode`, drop the oldest files until the cap
 * holds". Two callers share it — the producer after a successful encode, and `library.gc` (which
 * also reaps derivatives whose track is gone) — so the policy lives here once.
 */
import { readdir, stat, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

/** Temporary files an encoder is still writing. Older than this, they are crash leftovers. */
export const DERIVATIVE_TEMP_PREFIX = '.part-';
export const STALE_TEMP_MS = 60 * 60 * 1000;

export interface CacheEntry {
  path: string;
  bytes: number;
  mtimeMs: number;
}

export interface CacheSweep {
  /** Bytes in completed derivatives after eviction. */
  bytes: number;
  evicted: number;
  freedBytes: number;
  /** Crash leftovers removed; not part of `bytes`, never counted as a live derivative. */
  staleTemporary: number;
}

async function listTranscodeFiles(root: string): Promise<CacheEntry[]> {
  const entries: CacheEntry[] = [];
  const shaDirs = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const shaDir of shaDirs) {
    if (!shaDir.isDirectory() || !/^[0-9a-f]{64}$/.test(shaDir.name)) continue;
    const dir = join(root, shaDir.name);
    const files = await readdir(dir).catch(() => []);
    for (const file of files) {
      const path = join(dir, file);
      const info = await stat(path).catch(() => null);
      if (!info?.isFile()) continue;
      entries.push({ path, bytes: info.size, mtimeMs: info.mtimeMs });
    }
  }
  return entries;
}

/** Enforce `maxBytes` by least-recently-used mtime; also clears dead temporary files. */
export async function evictTranscodeCache(
  derivedRoot: string,
  maxBytes: number,
  options: { now?: number } = {},
): Promise<CacheSweep> {
  const now = options.now ?? Date.now();
  const root = join(derivedRoot, 'transcode');
  const entries = await listTranscodeFiles(root);

  let bytes = 0;
  let staleTemporary = 0;
  const live: CacheEntry[] = [];
  for (const entry of entries) {
    if (basename(entry.path).startsWith(DERIVATIVE_TEMP_PREFIX)) {
      if (now - entry.mtimeMs >= STALE_TEMP_MS) {
        await unlink(entry.path).catch(() => undefined);
        staleTemporary += 1;
      }
      continue;
    }
    bytes += entry.bytes;
    live.push(entry);
  }

  let evicted = 0;
  let freedBytes = 0;
  if (bytes > maxBytes) {
    // Path breaks ties so two files written in the same millisecond evict deterministically.
    live.sort((a, b) => a.mtimeMs - b.mtimeMs || a.path.localeCompare(b.path));
    for (const entry of live) {
      if (bytes <= maxBytes) break;
      await unlink(entry.path).catch(() => undefined);
      bytes -= entry.bytes;
      freedBytes += entry.bytes;
      evicted += 1;
    }
  }

  return { bytes, evicted, freedBytes, staleTemporary };
}

/** Every cache-relative file, for `library.gc` orphan detection. */
export async function listDerivatives(derivedRoot: string): Promise<CacheEntry[]> {
  return listTranscodeFiles(join(derivedRoot, 'transcode'));
}

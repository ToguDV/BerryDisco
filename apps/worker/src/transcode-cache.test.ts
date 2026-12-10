/**
 * Cache policy (ADR-0021): the cap is enforced by least-recently-used mtime and a derivative
 * written in the same millisecond still evicts deterministically. No database, no ffmpeg.
 */
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DERIVATIVE_TEMP_PREFIX,
  STALE_TEMP_MS,
  evictTranscodeCache,
  listDerivatives,
} from './transcode-cache.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function root(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'berrydisco-cache-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const SHAS = ['1'.repeat(64), '2'.repeat(64), '3'.repeat(64)];

async function put(
  derivedRoot: string,
  index: number,
  bytes: number,
  ageMs: number,
  name = 'aac-160.m4a',
): Promise<string> {
  const dir = join(derivedRoot, 'transcode', SHAS[index]!);
  await mkdir(dir, { recursive: true });
  const path = join(dir, name);
  await writeFile(path, Buffer.alloc(bytes));
  const at = new Date(Date.now() - ageMs);
  await utimes(path, at, at);
  return path;
}

describe('evictTranscodeCache', () => {
  it('keeps everything when the total is under the cap', async () => {
    const derivedRoot = await root();
    await put(derivedRoot, 0, 1000, 3000);
    await put(derivedRoot, 1, 1000, 2000);
    const sweep = await evictTranscodeCache(derivedRoot, 10_000);
    expect(sweep.evicted).toBe(0);
    expect(sweep.bytes).toBe(2000);
    expect(await listDerivatives(derivedRoot)).toHaveLength(2);
  });

  it('evicts the least recently used derivative until the cap holds', async () => {
    const derivedRoot = await root();
    const oldest = await put(derivedRoot, 0, 1000, 60_000);
    const middle = await put(derivedRoot, 1, 1000, 30_000);
    const newest = await put(derivedRoot, 2, 1000, 1_000);

    const sweep = await evictTranscodeCache(derivedRoot, 1500);
    expect(sweep.evicted).toBe(2);
    expect(sweep.bytes).toBe(1000);
    expect(sweep.freedBytes).toBe(2000);
    await expect(stat(oldest)).rejects.toThrow();
    await expect(stat(middle)).rejects.toThrow();
    expect((await stat(newest)).size).toBe(1000);
  });

  it('a touched (served) derivative survives a sweep that removes older files', async () => {
    const derivedRoot = await root();
    const played = await put(derivedRoot, 0, 1000, 60_000);
    const neverPlayed = await put(derivedRoot, 1, 1000, 30_000);
    const now = new Date();
    await utimes(played, now, now); // what the stream route does on every read

    const sweep = await evictTranscodeCache(derivedRoot, 1000);
    expect(sweep.evicted).toBe(1);
    expect((await stat(played)).size).toBe(1000);
    await expect(stat(neverPlayed)).rejects.toThrow();
  });

  it('removes crash leftovers but spares a file an encoder is still writing', async () => {
    const derivedRoot = await root();
    const live = await put(derivedRoot, 0, 1000, 0);
    const dead = await put(
      derivedRoot,
      1,
      1000,
      STALE_TEMP_MS + 60_000,
      `${DERIVATIVE_TEMP_PREFIX}dead`,
    );
    const inFlight = await put(
      derivedRoot,
      2,
      1000,
      60_000,
      `${DERIVATIVE_TEMP_PREFIX}live`,
    );

    const sweep = await evictTranscodeCache(derivedRoot, 10_000);
    expect(sweep.staleTemporary).toBe(1);
    expect(sweep.bytes).toBe(1000); // only the completed derivative counts
    expect((await stat(live)).size).toBe(1000);
    await expect(stat(dead)).rejects.toThrow();
    expect((await stat(inFlight)).size).toBe(1000);
  });

  it('ignores directories that are not digests, so a stray file cannot be evicted', async () => {
    const derivedRoot = await root();
    await put(derivedRoot, 0, 1000, 60_000);
    const strayDir = join(derivedRoot, 'transcode', 'not-a-digest');
    await mkdir(strayDir, { recursive: true });
    await writeFile(join(strayDir, 'aac-160.m4a'), Buffer.alloc(1000));

    const sweep = await evictTranscodeCache(derivedRoot, 0);
    expect(sweep.evicted).toBe(1);
    expect((await stat(join(strayDir, 'aac-160.m4a'))).size).toBe(1000);
  });
});

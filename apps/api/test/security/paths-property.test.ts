/**
 * SEC-11 — `resolveLibraryPath()` (SECURITY §6.1) is the only way from a stored
 * path to a file, so it gets the property test the document promises: 2000
 * generated cases on top of the explicit hostile list.
 *
 * A `PathRejected` must never echo the input: the message carries the failing
 * step, the caller logs a SHA-256, and the response is a bare `500`.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PathRejected, resolveLibraryPath } from '@berrydisco/fs';

let root: string;
let realRoot: string;

/** mulberry32: a fixed seed, so a failure is reproducible. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Segments that are invalid in *any* position. Absolute paths, drive letters,
 * UNC prefixes and a leading `~` are only invalid as the first character of the
 * whole input, so they are covered by the explicit list instead of the
 * generator.
 */
const HOSTILE_SEGMENTS = [
  '..',
  '.',
  '',
  '\u0000',
  '\u0001',
  '\u0007',
  '\u007f',
  '\u0085',
  '\u009f',
  'CON',
  'con.mp3',
  'NUL.flac',
  'COM1',
  'LPT9.wav',
  '   ',
  '...',
  `${'é'.repeat(241)}`,
  'a\u0000b',
];

const SAFE_NAMES = [
  'track.flac',
  'AC_DC',
  '01 Track.mp3',
  'sigur-rós',
  'Album (2)',
  '_.._.._root',
  'x'.repeat(200),
];

async function expectRejected(input: unknown): Promise<void> {
  let error: unknown;
  try {
    await resolveLibraryPath(root, input as string);
  } catch (caught) {
    error = caught;
  }
  expect(error, `expected ${JSON.stringify(input)} to be rejected`).toBeInstanceOf(PathRejected);
  const rejected = error as PathRejected;
  expect(rejected.step).toBeGreaterThanOrEqual(1);
  if (typeof input === 'string' && input.length > 0) {
    expect(rejected.message).not.toContain(input);
  }
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'berrydisco-sec11-'));
  await mkdir(join(root, 'Artist', 'Album'), { recursive: true });
  // The parent of a stored path must exist (§6.1 step 8), so every safe segment
  // the generator can produce is created either as the root itself or one level
  // below it.
  for (const name of SAFE_NAMES) await mkdir(join(root, name), { recursive: true });
  realRoot = root;
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('SEC-11 resolveLibraryPath', () => {
  it('SEC-11 rejects every explicit hostile input with a typed PathRejected', async () => {
    const explicit: unknown[] = [
      '',
      'track\u0000.flac',
      'track\u0007.flac',
      'track\u0085.flac',
      'track\u009f.flac',
      '/etc/passwd',
      '\\\\server\\share\\x.flac',
      'C:\\windows\\x.flac',
      'c:/windows/x.flac',
      '~/secret.flac',
      '..',
      '../x.flac',
      'Artist/../../x.flac',
      'Artist//x.flac',
      'Artist/./x.flac',
      'CON',
      'Artist/CON.mp3',
      'Artist/con.flac',
      'Artist/COM1',
      'Artist/LPT9.wav',
      '   ',
      '...',
      `${'a'.repeat(241)}.flac`,
      `${'a'.repeat(1025)}`,
      Buffer.from('x.flac') as unknown as string,
    ];
    for (const input of explicit) await expectRejected(input);
  });

  it('SEC-11 step 1 rejects a non-string input with PathRejected rather than a TypeError', async () => {
    // SECURITY §6.1 step 1: "Input is a string ...; reject Buffer, numbers,
    // objects". `resolveLibraryPath` hashes the input before it type-checks it,
    // so `Buffer.from(42)` throws a TypeError that the stream handler turns into
    // a 500 with no `path.rejected` log line (packages/fs/src/paths.ts:23-27).
    for (const input of [42, null, undefined, {}, []]) {
      let error: unknown;
      try {
        await resolveLibraryPath(root, input as unknown as string);
      } catch (caught) {
        error = caught;
      }
      expect(error, `input ${String(input)}`).toBeInstanceOf(PathRejected);
    }
  });

  it('SEC-11 accepts a safe relative path and returns an absolute path inside the root', async () => {
    for (const name of SAFE_NAMES) {
      const resolved = await resolveLibraryPath(root, name);
      expect(resolved.startsWith(realRoot + sep)).toBe(true);
      // `_.._.._root` is a legal single segment: the check is per segment, not a
      // substring search.
      expect(resolved.slice(realRoot.length).split(sep)).not.toContain('..');
    }
    const nested = await resolveLibraryPath(root, 'Artist/Album/track.flac');
    expect(nested.startsWith(realRoot + sep)).toBe(true);
  });

  it('SEC-11 rejects a path whose parent resolves outside the root (symlinked directory)', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'berrydisco-sec11-outside-'));
    try {
      await mkdir(join(root, 'linkdir'), { recursive: true });
      await rm(join(root, 'linkdir'), { recursive: true, force: true });
      const { symlink } = await import('node:fs/promises');
      await symlink(outside, join(root, 'linkdir'), 'dir');
      await expectRejected('linkdir/secret.flac');
    } finally {
      await rm(join(root, 'linkdir'), { force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('SEC-11 holds over 2000 generated cases', async () => {
    const random = prng(0x5ec11);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    let hostileCases = 0;
    let safeCases = 0;

    for (let caseIndex = 0; caseIndex < 2000; caseIndex += 1) {
      if (random() < 0.6) {
        hostileCases += 1;
        const hostile = pick(HOSTILE_SEGMENTS);
        const placement = Math.floor(random() * 3);
        const input =
          placement === 0
            ? hostile
            : placement === 1
              ? `${pick(SAFE_NAMES)}/${hostile}`
              : `${hostile}/${pick(SAFE_NAMES)}`;
        await expectRejected(input);
      } else {
        safeCases += 1;
        const depth = 1 + Math.floor(random() * 2);
        const parts: string[] = [];
        for (let index = 0; index < depth; index += 1) parts.push(pick(SAFE_NAMES));
        const resolved = await resolveLibraryPath(root, parts.join('/'));
        expect(resolved.startsWith(realRoot + sep)).toBe(true);
        expect(resolved.split(sep)).not.toContain('..');
      }
    }
    // A generator that never reaches one of the branches is a broken test.
    expect(hostileCases).toBeGreaterThan(1000);
    expect(safeCases).toBeGreaterThan(500);
  });
});

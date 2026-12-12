/**
 * The analysis decode is the second ffmpeg spawn in the worker and SECURITY §6.5 applies to it
 * "with no exceptions": no shell, minimal env, private cwd, fixed prefix, demuxer from our own
 * detection, a SIGKILL wall clock and a PCM byte ceiling — and a failure names the file's
 * basename, never its absolute path. These tests pin the argv and prove a hung or runaway
 * decoder is killed and the call rejects (so `features.analyze` fails the job instead of
 * blocking the batchSize 1 consumer), using shell stand-ins for the binary so they test our
 * contract, not ffmpeg's build. The real decode of the repository fixture is covered end to end
 * by `apps/worker/test/integration/features.test.ts`.
 */
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analysisInputFormat } from '@berrydisco/fs';
import {
  ANALYSIS_DECODE_TIMEOUT_MS,
  ANALYSIS_MAX_PCM_BYTES,
  ANALYSIS_MAX_SECONDS,
  decodeArgs,
  decodeToPcm,
  DECODE_TIMEOUT_MS,
  maxPcmBytesForRate,
} from './decode.js';

const darwinOrLinux = process.platform !== 'win32';
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'berrydisco-decode-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

interface FakeBinary {
  dir: string;
  binary: string;
  pidFile: string;
}

/** A stand-in `ffmpeg`: a shell script whose pid is readable by the test, then `body`. */
async function fakeBinary(body: string): Promise<FakeBinary> {
  const dir = await tempDir();
  const pidFile = join(dir, 'pid');
  const binary = join(dir, 'fake-ffmpeg');
  await writeFile(binary, `#!/bin/sh\necho $$ > '${pidFile}'\n${body}\n`, 'utf8');
  await chmod(binary, 0o755);
  return { dir, binary, pidFile };
}

async function pidOf(pidFile: string): Promise<number> {
  const pid = Number((await readFile(pidFile, 'utf8')).trim());
  expect(pid).toBeGreaterThan(0);
  return pid;
}

/** `process.kill(pid, 0)` throws ESRCH once the process is gone. */
function isDead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

async function readDump(dir: string, name: string): Promise<string> {
  return readFile(join(dir, name), 'utf8');
}

describe('decodeArgs', () => {
  it('pins the SECURITY §6.5 invocation and the detected demuxer', () => {
    const args = decodeArgs('/library/Artist/Album/track.flac', 'flac', 'flac');

    expect(args).toEqual([
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-protocol_whitelist',
      'file',
      '-f',
      'flac',
      '-i',
      '/library/Artist/Album/track.flac',
      '-ac',
      '1',
      '-ar',
      '44100',
      '-t',
      '300',
      '-threads',
      '1',
      '-f',
      'f32le',
      '-',
    ]);
  });

  it('names the demuxer from detection for every container the importer stores', () => {
    expect(decodeArgs('/x.m4a', 'mp4', 'aac')).toEqual(expect.arrayContaining(['-f', 'mov']));
    expect(decodeArgs('/x.ogg', 'ogg', 'vorbis')).toEqual(expect.arrayContaining(['-f', 'ogg']));
    expect(analysisInputFormat('unknown', 'aac')).toBe('aac');
    expect(analysisInputFormat('dsf', 'dsd')).toBe('dsf');
  });

  it('refuses a container/codec pair detection never writes instead of letting ffmpeg sniff', async () => {
    expect(() => decodeArgs('/x.bin', 'zip', 'zip')).toThrow(/no_analysis_demuxer/);
    await expect(
      decodeToPcm('/x.bin', { binary: '/nonexistent/ffmpeg', container: 'zip', codec: 'zip' }),
    ).rejects.toThrow(/no_analysis_demuxer/);
  });

  it('rejects a sample rate above the analysis rate instead of blaming the file later', async () => {
    expect(() => decodeArgs('/x.flac', 'flac', 'flac', 48_000)).toThrow(/invalid_sample_rate/);
    expect(() => decodeArgs('/x.flac', 'flac', 'flac', 22_050.5)).toThrow(/invalid_sample_rate/);
    await expect(
      decodeToPcm('/x.flac', { container: 'flac', codec: 'flac', sampleRate: 48_000 }),
    ).rejects.toThrow(/invalid_sample_rate/);
  });

  it('scales the PCM ceiling from the effective rate', () => {
    expect(maxPcmBytesForRate(44_100)).toBe(ANALYSIS_MAX_PCM_BYTES);
    expect(maxPcmBytesForRate(22_050)).toBe(ANALYSIS_MAX_SECONDS * 22_050 * 4 + 1_048_576);
    expect(() => maxPcmBytesForRate(96_000)).toThrow(/invalid_sample_rate/);
  });

  it('has a timeout that matches SECURITY §6.5 (120 s)', () => {
    expect(ANALYSIS_DECODE_TIMEOUT_MS).toBe(120_000);
    expect(DECODE_TIMEOUT_MS).toBe(ANALYSIS_DECODE_TIMEOUT_MS);
  });
});

describe.skipIf(!darwinOrLinux)('decodeToPcm', () => {
  it('returns the f32le samples ffmpeg writes', async () => {
    const { binary } = await fakeBinary(
      `exec node -e 'const b=Buffer.alloc(8); b.writeFloatLE(0.5,0); b.writeFloatLE(-0.25,4); process.stdout.write(b)'`,
    );

    const samples = await decodeToPcm('/library/track.flac', {
      binary,
      container: 'flac',
      codec: 'flac',
    });

    expect(Array.from(samples)).toEqual([0.5, -0.25]);
  });

  it('kills a hung decoder on the wall clock and rejects with decode_timeout', async () => {
    const { binary, pidFile } = await fakeBinary('exec sleep 30');
    const startedAt = Date.now();

    await expect(
      decodeToPcm('/library/track.flac', {
        binary,
        container: 'flac',
        codec: 'flac',
        timeoutMs: 300,
      }),
    ).rejects.toThrow(/decode_timeout.*timed out after 300 ms/);

    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(isDead(await pidOf(pidFile))).toBe(true);
  });

  it('kills a decoder that ignores -t and keeps emitting past the PCM ceiling', async () => {
    const { binary, pidFile } = await fakeBinary('head -c 200000 /dev/zero\nexec sleep 30');

    await expect(
      decodeToPcm('/library/track.flac', {
        binary,
        container: 'flac',
        codec: 'flac',
        maxPcmBytes: 1_024,
      }),
    ).rejects.toThrow(/decode_output_limit.*PCM ceiling/);

    expect(isDead(await pidOf(pidFile))).toBe(true);
  });

  it('kills a decoder that exceeds the PCM ceiling even when it respects -t', async () => {
    const { binary } = await fakeBinary('dd if=/dev/zero bs=4096 count=1 2>/dev/null\nexit 0');
    await expect(
      decodeToPcm('/library/loud.flac', { binary, container: 'flac', codec: 'flac', maxPcmBytes: 1_024 }),
    ).rejects.toThrow(/PCM ceiling/);
  });

  it('rejects a corrupt input with ffmpeg stderr instead of hanging', async () => {
    const { binary } = await fakeBinary('echo "Invalid data found when processing input" >&2\nexit 1');

    await expect(
      decodeToPcm('/library/corrupt.flac', { binary, container: 'flac', codec: 'flac' }),
    ).rejects.toThrow(/Invalid data found when processing input/);
  });

  it('reports an unstartable binary by name and errno, without the absolute path', async () => {
    const fixture = await fakeBinary('exit 0');
    const missing = join(fixture.dir, 'no-such-ffmpeg');
    const message = await decodeToPcm('/library/x.flac', missing).catch((error: Error) => error.message);
    expect(message).toContain('ffmpeg could not be started');
    expect(message).toContain('ENOENT');
    expect(message).not.toContain(fixture.dir);
  });

  it('names the file, not its absolute path, in the failure it reports', async () => {
    const { binary } = await fakeBinary(
      [
        'prev=""',
        'for a in "$@"; do',
        '  if [ "$prev" = "-i" ]; then echo "[flac @ 0x1] Error opening input file $a" >&2; fi',
        '  prev="$a"',
        'done',
        'exit 1',
      ].join('\n'),
    );

    const message = await decodeToPcm('/srv/secret-place/library/01 Song.flac', {
      binary,
      container: 'flac',
      codec: 'flac',
    }).catch((error: Error) => error.message);
    expect(message).toContain('01 Song.flac');
    // SECURITY invariant 3: `analyzeTrack` writes this string to `track_features.error`.
    expect(message).not.toContain('/srv/secret-place');
  });
});

describe.skipIf(!darwinOrLinux)('decodeToPcm invocation', () => {
  it('spawns with a minimal environment, a private cwd and the hardened fixed prefix', async () => {
    const fixture = await fakeBinary(
      [
        'printf "%s\\n" "$@" > "$(dirname "$0")/args"',
        'printf "%s\\n" "$PWD" > "$(dirname "$0")/cwd"',
        'env > "$(dirname "$0")/env"',
        'exit 1',
      ].join('\n'),
    );
    const previousSecret = process.env.JWT_SECRET;
    const previousDatabase = process.env.DATABASE_URL;
    process.env.JWT_SECRET = 'worker-secret-must-not-reach-a-child';
    process.env.DATABASE_URL = 'postgres://worker-secret-must-not-reach-a-child';

    try {
      // String-binary form: the demuxer then comes from the validated extension table.
      await expect(
        decodeToPcm('/library/Artist/Album/01 Song.flac', fixture.binary),
      ).rejects.toThrow(/ffmpeg failed to decode/);
    } finally {
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
      if (previousDatabase === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabase;
    }

    const args = (await readDump(fixture.dir, 'args')).split('\n');
    expect(args).toContain('-nostdin');
    expect(args).toContain('-hide_banner');
    expect(args).toContain('-nostats');
    // No http/tcp/concat: a crafted container cannot make ffmpeg open a URL.
    expect(args[args.indexOf('-protocol_whitelist') + 1]).toBe('file');
    // Demuxer from the extension, not from whatever the bytes claim.
    expect(args[args.indexOf('-f') + 1]).toBe('flac');
    expect(args[args.indexOf('-i') + 1]).toBe('/library/Artist/Album/01 Song.flac');
    expect(args[args.indexOf('-t') + 1]).toBe(String(ANALYSIS_MAX_SECONDS));
    expect(args[args.indexOf('-threads') + 1]).toBe('1');

    // The worker's own environment carries JWT_SECRET and DATABASE_URL; the child gets PATH only.
    const childEnv = await readDump(fixture.dir, 'env');
    expect(childEnv).toContain('PATH=');
    expect(childEnv).not.toContain('JWT_SECRET');
    expect(childEnv).not.toContain('worker-secret-must-not-reach-a-child');
    expect(childEnv).not.toContain('DATABASE_URL');

    const cwd = (await readDump(fixture.dir, 'cwd')).trim();
    expect([tmpdir(), realpathSync(tmpdir())]).toContain(cwd);
  });

  it('pins the demuxer from the extension when no detection is supplied, and refuses an unknown one', async () => {
    const fixture = await fakeBinary('printf "%s\\n" "$@" > "$(dirname "$0")/args"\nexit 1');

    await expect(decodeToPcm('/library/x.m4a', fixture.binary)).rejects.toThrow();
    const m4a = (await readDump(fixture.dir, 'args')).split('\n');
    expect(m4a[m4a.indexOf('-f') + 1]).toBe('mov');

    // Stronger than the security audit's fall-back to probing: an extension outside the table
    // is not our detection either, so the decode refuses to spawn (the worker hardening's rule).
    await expect(decodeToPcm('/library/x.bin', fixture.binary)).rejects.toThrow(/no_analysis_demuxer/);
  });

  it('prefers the supplied container/codec detection over the file extension', async () => {
    const fixture = await fakeBinary('printf "%s\\n" "$@" > "$(dirname "$0")/args"\nexit 1');

    await expect(
      decodeToPcm('/library/x.flac', { binary: fixture.binary, container: 'ogg', codec: 'vorbis' }),
    ).rejects.toThrow();
    const args = (await readDump(fixture.dir, 'args')).split('\n');
    expect(args[args.indexOf('-f') + 1]).toBe('ogg');
  });
});

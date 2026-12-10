/**
 * The analysis decode is the second ffmpeg spawn in the worker and SECURITY §6.5 applies to it
 * "with no exceptions": fixed prefix, demuxer from our own detection, a wall clock and a byte
 * ceiling. These tests pin the argv and prove a hung or runaway decoder is killed and the call
 * rejects (so `features.analyze` fails the job instead of blocking the batchSize 1 consumer),
 * using shell stand-ins for the binary so they test our contract, not ffmpeg's build.
 */
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analysisInputFormat } from '@berrydisco/fs';
import { decodeArgs, decodeToPcm, DECODE_TIMEOUT_MS } from './decode.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'berrydisco-decode-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A stand-in `ffmpeg`: a shell script whose pid is readable by the test, then `body`. */
async function fakeBinary(body: string): Promise<{ binary: string; pidFile: string }> {
  const dir = await tempDir();
  const pidFile = join(dir, 'pid');
  const binary = join(dir, 'ffmpeg');
  await writeFile(binary, `#!/bin/sh\necho $$ > '${pidFile}'\n${body}\n`);
  await chmod(binary, 0o755);
  return { binary, pidFile };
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
});

describe('decodeToPcm', () => {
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
    ).rejects.toThrow(/decode_timeout after 300 ms/);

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
        maxBytes: 1_024,
      }),
    ).rejects.toThrow(/decode_output_limit/);

    expect(isDead(await pidOf(pidFile))).toBe(true);
  });

  it('rejects a corrupt input with ffmpeg stderr instead of hanging', async () => {
    const { binary } = await fakeBinary('echo "Invalid data found when processing input" >&2\nexit 1');

    await expect(
      decodeToPcm('/library/corrupt.flac', { binary, container: 'flac', codec: 'flac' }),
    ).rejects.toThrow(/Invalid data found when processing input/);
  });

  it('rejects when the binary cannot be started', async () => {
    await expect(
      decodeToPcm('/library/track.flac', {
        binary: '/nonexistent/berrydisco-ffmpeg',
        container: 'flac',
        codec: 'flac',
      }),
    ).rejects.toThrow(/ffmpeg could not be started/);
  });

  it('has a timeout that matches SECURITY §6.5 (120 s)', () => {
    expect(DECODE_TIMEOUT_MS).toBe(120_000);
  });
});

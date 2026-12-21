/**
 * ADR-0025 upload integrity: the validation/repair argv follows SECURITY §6.5 (no shell, fixed
 * demuxer from our own detection, minimal env, private cwd, SIGKILL timeout, capped stderr), only
 * damaged FLAC is repaired, and a missing ffmpeg is an infrastructure error, never file damage.
 * The real ffmpeg path is exercised against every committed audio fixture; the outcome tests use
 * the injectable runner seam so they cover the decisions without spawning.
 */
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectAudio, UnsupportedCodecError } from '@berrydisco/fs';
import { fixture } from '@berrydisco/test-utils';
import {
  DamagedFileError,
  ensureImportableAudio,
  INTEGRITY_STDERR_CAP,
  INTEGRITY_TIMEOUT_MS,
  IntegrityUnavailableError,
  integrityDemuxer,
  isCleanDecode,
  isCleanRepairEncode,
  repairArgs,
  repairEligible,
  repairTempPath,
  runFfmpegHardened,
  validationArgs,
  type FfmpegRunResult,
  type FfmpegRunner,
} from './audio-integrity.js';

const darwinOrLinux = process.platform !== 'win32';
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'berrydisco-integrity-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const CLEAN: FfmpegRunResult = { code: 0, signal: null, stderr: '', timedOut: false };
const FAILED: FfmpegRunResult = {
  code: 1,
  signal: null,
  stderr: '[flac @ 0x1] Error while decoding stream',
  timedOut: false,
};
const CAPS = { threads: 1, maxDurationSec: 14_400 } as const;

interface CapturedCall {
  binary: string;
  args: readonly string[];
  timeoutMs: number;
}

function fakeFfmpeg(
  respond: (call: CapturedCall, index: number) => FfmpegRunResult | Promise<FfmpegRunResult>,
): { runFfmpeg: FfmpegRunner; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  return {
    calls,
    runFfmpeg: async (binary, args, timeoutMs) => {
      const call: CapturedCall = { binary, args: [...args], timeoutMs };
      calls.push(call);
      return respond(call, calls.length - 1);
    },
  };
}

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

describe('integrity argv (SECURITY §6.5 / ADR-0025)', () => {
  it('pins the validation invocation exactly (threads, -t before -i)', () => {
    expect(validationArgs('/data/inbox/u1/assembled.bin', 'flac', CAPS)).toEqual([
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-xerror',
      '-protocol_whitelist',
      'file',
      '-f',
      'flac',
      '-threads',
      '1',
      '-t',
      '14400',
      '-i',
      '/data/inbox/u1/assembled.bin',
      '-map',
      '0:a:0',
      '-f',
      'null',
      '-',
    ]);
  });

  it('pins the FLAC repair invocation exactly (decoder caps before -i, encoder threads)', () => {
    expect(
      repairArgs('/data/inbox/u1/assembled.bin', '/data/inbox/u1/.repaired-x.flac', CAPS),
    ).toEqual([
      '-y',
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-protocol_whitelist',
      'file',
      '-f',
      'flac',
      '-threads',
      '1',
      '-t',
      '14400',
      '-i',
      '/data/inbox/u1/assembled.bin',
      '-map',
      '0',
      '-map_metadata',
      '0',
      '-c:a',
      'flac',
      '-threads',
      '1',
      '-c:v',
      'copy',
      '-f',
      'flac',
      '/data/inbox/u1/.repaired-x.flac',
    ]);
  });

  it('threads configured MEDIA_THREADS and maxTrackDurationSec into both argv builders', () => {
    const caps = { threads: 4, maxDurationSec: 3600 };
    const validate = validationArgs('/data/library/a.flac', 'flac', caps);
    expect(validate[validate.indexOf('-threads') + 1]).toBe('4');
    expect(validate[validate.indexOf('-t') + 1]).toBe('3600');
    expect(validate.indexOf('-threads')).toBeLessThan(validate.indexOf('-i'));
    expect(validate.indexOf('-t')).toBeLessThan(validate.indexOf('-i'));
    const repair = repairArgs('/data/inbox/a.flac', '/data/inbox/out.flac', caps);
    expect(repair.filter((arg, index) => arg === '-threads' && repair[index + 1] === '4')).toHaveLength(2);
    expect(repair[repair.indexOf('-t') + 1]).toBe('3600');
    expect(repair.indexOf('-threads')).toBeLessThan(repair.indexOf('-i'));
  });

  it('places the repair output beside the source as a fresh .flac path', () => {
    const first = repairTempPath('/data/inbox/u1/assembled.bin');
    const second = repairTempPath('/data/inbox/u1/assembled.bin');
    expect(dirname(first)).toBe('/data/inbox/u1');
    expect(dirname(second)).toBe('/data/inbox/u1');
    expect(first).not.toBe(second);
    expect(first.endsWith('.flac')).toBe(true);
    expect(basename(first).startsWith('.repaired-')).toBe(true);
    expect(repairTempPath('/x/assembled.bin', 'fixed')).toBe('/x/.repaired-fixed.flac');
  });

  it('never interpolates an untrusted path into a shell command', () => {
    const hostile = "/data/inbox/a;$(touch /tmp/pwned) 'quoted' \"double\".bin";
    const validate = validationArgs(hostile, 'flac', CAPS);
    expect(validate[validate.indexOf('-i') + 1]).toBe(hostile);
    expect(validate.filter((arg) => arg === hostile)).toHaveLength(1);
    const repair = repairArgs(hostile, '/data/inbox/.repaired-1.flac', CAPS);
    expect(repair[repair.indexOf('-i') + 1]).toBe(hostile);
    expect(repair.filter((arg) => arg === hostile)).toHaveLength(1);
  });
});

describe('integrityDemuxer', () => {
  it('maps every allowed import container/codec pair to a fixed demuxer', () => {
    expect(integrityDemuxer('flac', 'flac')).toBe('flac');
    expect(integrityDemuxer('mp3', 'mp3')).toBe('mp3');
    expect(integrityDemuxer('mp4', 'aac')).toBe('mov');
    expect(integrityDemuxer('mp4', 'alac')).toBe('mov');
    expect(integrityDemuxer('m4a', 'aac')).toBe('mov');
    expect(integrityDemuxer('m4a', 'alac')).toBe('mov');
    expect(integrityDemuxer('aac', 'aac')).toBe('aac');
    expect(integrityDemuxer('unknown', 'aac')).toBe('aac');
    expect(integrityDemuxer('ogg', 'vorbis')).toBe('ogg');
    expect(integrityDemuxer('ogg', 'opus')).toBe('ogg');
    expect(integrityDemuxer('wav', 'pcm')).toBe('wav');
    expect(integrityDemuxer('aiff', 'aiff')).toBe('aiff');
    expect(integrityDemuxer('aiff', 'pcm')).toBe('aiff');
    expect(integrityDemuxer('wma', 'wma')).toBe('asf');
  });

  it('refuses pairs detection never writes and arbitrary strings', () => {
    expect(integrityDemuxer('zip', 'zip')).toBeNull();
    expect(integrityDemuxer('unknown', 'unknown')).toBeNull();
    expect(integrityDemuxer('unknown', 'mp3')).toBeNull();
    expect(integrityDemuxer('$(id)', '$(id)')).toBeNull();
    expect(integrityDemuxer('flac; id', 'flac')).toBeNull();
  });
});

describe('integrity decisions', () => {
  const result = (overrides: Partial<FfmpegRunResult>): FfmpegRunResult => ({
    ...CLEAN,
    ...overrides,
  });

  it('repairs only a detected FLAC container/codec', () => {
    expect(repairEligible('flac', 'flac')).toBe(true);
    expect(repairEligible('flac', 'alac')).toBe(false);
    expect(repairEligible('mp4', 'alac')).toBe(false);
    expect(repairEligible('mp3', 'mp3')).toBe(false);
    expect(repairEligible('wav', 'pcm')).toBe(false);
  });

  it('treats only exit 0 with empty error stderr as clean validation', () => {
    expect(isCleanDecode(result({}))).toBe(true);
    expect(isCleanDecode(result({ stderr: ' \n\t' }))).toBe(true);
    expect(isCleanDecode(result({ stderr: 'Error while decoding stream' }))).toBe(false);
    expect(isCleanDecode(result({ code: 1 }))).toBe(false);
    expect(isCleanDecode(result({ code: null, signal: 'SIGKILL', timedOut: true }))).toBe(false);
  });

  it('accepts a repair encode that exited 0 even when the corrupt input produced stderr errors', () => {
    expect(isCleanRepairEncode(result({ stderr: 'Error while decoding stream' }))).toBe(true);
    expect(isCleanRepairEncode(result({ code: 1 }))).toBe(false);
    expect(isCleanRepairEncode(result({ code: null, signal: 'SIGKILL', timedOut: true }))).toBe(
      false,
    );
  });
});

describe('ensureImportableAudio', () => {
  it('returns a healthy file unchanged and echoes the assembly digest and size', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    const bytes = Buffer.from('healthy-bytes');
    await writeFile(source, bytes);
    const fake = fakeFfmpeg(() => CLEAN);

    const result = await ensureImportableAudio({
      ...CAPS,
      source,
      container: 'mp4',
      codec: 'aac',
      binary: '/opt/ffmpeg',
      sha256: 'a'.repeat(64),
      size: bytes.length,
      runFfmpeg: fake.runFfmpeg,
    });

    expect(result).toEqual({
      repaired: false,
      path: resolve(source),
      sha256: 'a'.repeat(64),
      size: bytes.length,
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.binary).toBe('/opt/ffmpeg');
    expect(fake.calls[0]!.timeoutMs).toBe(INTEGRITY_TIMEOUT_MS);
    expect(fake.calls[0]!.args).toEqual(validationArgs(resolve(source), 'mov', CAPS));
  });

  it('computes sha256/size for a healthy file when the caller did not supply them', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    const bytes = Buffer.from('another-healthy-byte-stream');
    await writeFile(source, bytes);
    const fake = fakeFfmpeg(() => CLEAN);

    const result = await ensureImportableAudio({
      ...CAPS,
      source,
      container: 'flac',
      codec: 'flac',
      runFfmpeg: fake.runFfmpeg,
    });

    expect(result).toEqual({
      repaired: false,
      path: resolve(source),
      sha256: sha256(bytes),
      size: bytes.length,
    });
  });

  it('passes an absolute source path to ffmpeg even when given a relative one', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    await writeFile(source, Buffer.from('x'));
    const relativeSource = relative(process.cwd(), source);
    const fake = fakeFfmpeg(() => CLEAN);

    const result = await ensureImportableAudio({
      ...CAPS,
      source: relativeSource,
      container: 'flac',
      codec: 'flac',
      runFfmpeg: fake.runFfmpeg,
    });

    expect(result.path).toBe(resolve(source));
    const args = fake.calls[0]!.args;
    expect(args[args.indexOf('-i') + 1]).toBe(resolve(source));
  });

  it('repairs a damaged FLAC, validates the output and returns its new digest and size', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    const original = Buffer.from('corrupt-flac-input');
    await writeFile(source, original);
    const repairedBytes = Buffer.from('repaired-flac-output-bytes');
    let outputPath = '';
    const fake = fakeFfmpeg(async (call, index) => {
      if (index === 0) return FAILED;
      if (index === 1) {
        outputPath = call.args[call.args.length - 1]!;
        await writeFile(outputPath, repairedBytes);
        // The corrupt input still makes ffmpeg report input decode errors while exiting 0.
        return { ...CLEAN, stderr: 'Error while decoding stream' };
      }
      expect(call.args).toEqual(validationArgs(outputPath, 'flac', CAPS));
      return CLEAN;
    });

    const result = await ensureImportableAudio({
      ...CAPS,
      source,
      container: 'flac',
      codec: 'flac',
      binary: 'ffmpeg-test',
      runFfmpeg: fake.runFfmpeg,
    });

    expect(fake.calls).toHaveLength(3);
    expect(fake.calls[1]!.args).toEqual(repairArgs(resolve(source), outputPath, CAPS));
    expect(fake.calls[1]!.binary).toBe('ffmpeg-test');
    expect(dirname(outputPath)).toBe(dirname(resolve(source)));
    expect(basename(outputPath)).not.toBe(basename(source));
    expect(result).toEqual({
      repaired: true,
      path: outputPath,
      sha256: sha256(repairedBytes),
      size: repairedBytes.length,
    });
    // The original staged bytes are left for the caller to remove; the repaired path exists.
    expect(await readFile(source)).toEqual(original);
    expect((await stat(outputPath)).size).toBe(repairedBytes.length);
  });

  it('deletes the repair output and throws DamagedFileError when the FLAC repair encode fails', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    await writeFile(source, Buffer.from('corrupt'));
    let outputPath = '';
    const fake = fakeFfmpeg(async (call, index) => {
      if (index === 0) return FAILED;
      outputPath = call.args[call.args.length - 1]!;
      await writeFile(outputPath, Buffer.from('partial-output'));
      return { ...FAILED, code: 183 };
    });

    await expect(
      ensureImportableAudio({
        ...CAPS,
        source,
        container: 'flac',
        codec: 'flac',
        runFfmpeg: fake.runFfmpeg,
      }),
    ).rejects.toThrow(DamagedFileError);

    expect(fake.calls).toHaveLength(2);
    await expect(stat(outputPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('throws DamagedFileError when the repair exits 0 without a non-empty output', async () => {
    for (const produce of [
      async (_output: string) => undefined,
      async (output: string) => {
        await writeFile(output, Buffer.alloc(0));
      },
    ]) {
      const dir = await tempDir();
      const source = join(dir, 'assembled.bin');
      await writeFile(source, Buffer.from('corrupt'));
      let outputPath = '';
      const fake = fakeFfmpeg(async (call, index) => {
        if (index === 0) return FAILED;
        outputPath = call.args[call.args.length - 1]!;
        await produce(outputPath);
        return CLEAN;
      });

      await expect(
        ensureImportableAudio({
          ...CAPS,
          source,
          container: 'flac',
          codec: 'flac',
          runFfmpeg: fake.runFfmpeg,
        }),
      ).rejects.toThrow(DamagedFileError);

      expect(fake.calls).toHaveLength(2);
      await expect(stat(outputPath)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  });

  it('deletes the repair output and throws DamagedFileError when the repaired file fails validation', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    await writeFile(source, Buffer.from('corrupt'));
    let outputPath = '';
    const fake = fakeFfmpeg(async (call, index) => {
      if (index === 0) return FAILED;
      if (index === 1) {
        outputPath = call.args[call.args.length - 1]!;
        await writeFile(outputPath, Buffer.from('looks-like-flac'));
        return CLEAN;
      }
      return { ...CLEAN, stderr: 'Error while decoding repaired stream' };
    });

    await expect(
      ensureImportableAudio({
        ...CAPS,
        source,
        container: 'flac',
        codec: 'flac',
        runFfmpeg: fake.runFfmpeg,
      }),
    ).rejects.toThrow(DamagedFileError);

    expect(fake.calls).toHaveLength(3);
    await expect(stat(outputPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('never repairs a corrupt non-FLAC file and keeps absolute paths out of the error', async () => {
    const dir = await tempDir();
    const privateDir = join(dir, 'private-library');
    await mkdir(privateDir);
    const source = join(privateDir, 'assembled.bin');
    await writeFile(source, Buffer.from('corrupt-mp3'));
    const fake = fakeFfmpeg(() => ({
      ...FAILED,
      stderr: `Error opening input file ${resolve(source)}`,
    }));

    const caught = await ensureImportableAudio({
      ...CAPS,
      source,
      container: 'mp3',
      codec: 'mp3',
      runFfmpeg: fake.runFfmpeg,
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(DamagedFileError);
    expect(fake.calls).toHaveLength(1);
    const message = (caught as Error).message;
    expect(message).toContain('assembled.bin');
    expect(message).not.toContain(privateDir);
  });

  it('treats decoder stderr on exit 0 as corrupt, not valid', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    await writeFile(source, Buffer.from('corrupt-mp3'));
    const fake = fakeFfmpeg(() => ({
      code: 0,
      signal: null,
      stderr: '[mp3float @ 0x1] Header missing',
      timedOut: false,
    }));

    await expect(
      ensureImportableAudio({
        ...CAPS,
        source,
        container: 'mp3',
        codec: 'mp3',
        runFfmpeg: fake.runFfmpeg,
      }),
    ).rejects.toThrow(DamagedFileError);
    expect(fake.calls).toHaveLength(1);
  });

  it('propagates IntegrityUnavailableError instead of classifying infrastructure failures as damaged', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    await writeFile(source, Buffer.from('bytes'));
    const fake = fakeFfmpeg(() => {
      throw new IntegrityUnavailableError('ENOENT', 'ffmpeg could not be started (ffmpeg): ENOENT');
    });

    const caught = await ensureImportableAudio({
      ...CAPS,
      source,
      container: 'flac',
      codec: 'flac',
      runFfmpeg: fake.runFfmpeg,
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(IntegrityUnavailableError);
    expect(caught).not.toBeInstanceOf(DamagedFileError);
    expect(fake.calls).toHaveLength(1);
  });

  it('propagates IntegrityUnavailableError during repair and cleans any temporary output', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    await writeFile(source, Buffer.from('corrupt'));
    let outputPath = '';
    const fake = fakeFfmpeg(async (call, index) => {
      if (index === 0) return FAILED;
      outputPath = call.args[call.args.length - 1]!;
      await writeFile(outputPath, Buffer.from('partial'));
      throw new IntegrityUnavailableError('EACCES', 'ffmpeg could not be started (ffmpeg): EACCES');
    });

    const caught = await ensureImportableAudio({
      ...CAPS,
      source,
      container: 'flac',
      codec: 'flac',
      runFfmpeg: fake.runFfmpeg,
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(IntegrityUnavailableError);
    expect(caught).not.toBeInstanceOf(DamagedFileError);
    await expect(stat(outputPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('classifies a validation timeout as infrastructure and never attempts FLAC repair', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    await writeFile(source, Buffer.from('corrupt'));
    const fake = fakeFfmpeg(() => ({
      code: null,
      signal: 'SIGKILL',
      stderr: '',
      timedOut: true,
    }));

    const caught = await ensureImportableAudio({
      ...CAPS,
      source,
      container: 'flac',
      codec: 'flac',
      runFfmpeg: fake.runFfmpeg,
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(IntegrityUnavailableError);
    expect(caught).not.toBeInstanceOf(DamagedFileError);
    expect((caught as IntegrityUnavailableError).code).toBe('ETIMEDOUT');
    expect(fake.calls).toHaveLength(1);
  });

  it('classifies an external signal kill during validation as infrastructure, never repair', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    await writeFile(source, Buffer.from('corrupt'));
    const fake = fakeFfmpeg(() => ({
      code: null,
      signal: 'SIGKILL',
      stderr: '',
      timedOut: false,
    }));

    const caught = await ensureImportableAudio({
      ...CAPS,
      source,
      container: 'flac',
      codec: 'flac',
      runFfmpeg: fake.runFfmpeg,
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(IntegrityUnavailableError);
    expect(caught).not.toBeInstanceOf(DamagedFileError);
    expect((caught as IntegrityUnavailableError).code).toBe('SIGKILL');
    expect(fake.calls).toHaveLength(1);
  });

  it('classifies repair timeout, signal kill and ENOSPC as infrastructure and cleans output', async () => {
    const failures: Array<{
      name: string;
      result: FfmpegRunResult;
      code: string;
    }> = [
      {
        name: 'repair timeout',
        result: { code: null, signal: 'SIGKILL', stderr: '', timedOut: true },
        code: 'ETIMEDOUT',
      },
      {
        name: 'repair signal kill',
        result: { code: null, signal: 'SIGKILL', stderr: '', timedOut: false },
        code: 'SIGKILL',
      },
      {
        name: 'repair ENOSPC',
        result: {
          code: 1,
          signal: null,
          stderr: 'Error opening output file x.flac: No space left on device',
          timedOut: false,
        },
        code: 'ENOSPC',
      },
    ];
    for (const failure of failures) {
      const dir = await tempDir();
      const source = join(dir, 'assembled.bin');
      await writeFile(source, Buffer.from('corrupt'));
      let outputPath = '';
      const fake = fakeFfmpeg(async (call, index) => {
        if (index === 0) return FAILED;
        outputPath = call.args[call.args.length - 1]!;
        await writeFile(outputPath, Buffer.from('partial-output'));
        return failure.result;
      });

      const caught = await ensureImportableAudio({
        ...CAPS,
        source,
        container: 'flac',
        codec: 'flac',
        runFfmpeg: fake.runFfmpeg,
      }).catch((error: unknown) => error);

      expect(caught, failure.name).toBeInstanceOf(IntegrityUnavailableError);
      expect(caught, failure.name).not.toBeInstanceOf(DamagedFileError);
      expect((caught as IntegrityUnavailableError).code, failure.name).toBe(failure.code);
      expect(fake.calls, failure.name).toHaveLength(2);
      await expect(stat(outputPath), failure.name).rejects.toMatchObject({ code: 'ENOENT' });
    }
  });

  it('classifies a repaired-FLAC recheck timeout as infrastructure and cleans output', async () => {
    const dir = await tempDir();
    const source = join(dir, 'assembled.bin');
    await writeFile(source, Buffer.from('corrupt'));
    let outputPath = '';
    const fake = fakeFfmpeg(async (call, index) => {
      if (index === 0) return FAILED;
      if (index === 1) {
        outputPath = call.args[call.args.length - 1]!;
        await writeFile(outputPath, Buffer.from('repaired'));
        return CLEAN;
      }
      return { code: null, signal: 'SIGKILL', stderr: '', timedOut: true };
    });

    const caught = await ensureImportableAudio({
      ...CAPS,
      source,
      container: 'flac',
      codec: 'flac',
      runFfmpeg: fake.runFfmpeg,
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(IntegrityUnavailableError);
    expect(caught).not.toBeInstanceOf(DamagedFileError);
    expect((caught as IntegrityUnavailableError).code).toBe('ETIMEDOUT');
    expect(fake.calls).toHaveLength(3);
    await expect(stat(outputPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses a container/codec pair with no demuxer before spawning ffmpeg', async () => {
    const fake = fakeFfmpeg(() => CLEAN);
    const caught = await ensureImportableAudio({
      ...CAPS,
      source: '/tmp/does-not-matter.zip',
      container: 'zip',
      codec: 'zip',
      runFfmpeg: fake.runFfmpeg,
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(UnsupportedCodecError);
    expect(fake.calls).toHaveLength(0);
  });
});

interface FakeBinary {
  dir: string;
  binary: string;
  pidFile: string;
}

async function fakeBinary(body: string): Promise<FakeBinary> {
  const dir = await tempDir();
  const pidFile = join(dir, 'pid');
  const binary = join(dir, 'fake-ffmpeg');
  await writeFile(binary, `#!/bin/sh\necho $$ > '${pidFile}'\n${body}\n`, 'utf8');
  await chmod(binary, 0o755);
  return { dir, binary, pidFile };
}

function isDead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

describe.skipIf(!darwinOrLinux)('runFfmpegHardened (SECURITY §6.5)', () => {
  it('spawns with no shell, PATH-only env, private cwd and passes argv verbatim', async () => {
    const fixtureBinary = await fakeBinary(
      [
        'printf "%s\\n" "$@" > "$(dirname "$0")/args"',
        'printf "%s\\n" "$PWD" > "$(dirname "$0")/cwd"',
        'env > "$(dirname "$0")/env"',
        'exit 0',
      ].join('\n'),
    );
    const previousSecret = process.env.JWT_SECRET;
    const previousDatabase = process.env.DATABASE_URL;
    process.env.JWT_SECRET = 'worker-secret-must-not-reach-a-child';
    process.env.DATABASE_URL = 'postgres://worker-secret-must-not-reach-a-child';
    const hostile = "/library/Artist/Album/01 Song;$(touch /tmp/pwned) 'x'.flac";
    let result: FfmpegRunResult;
    try {
      result = await runFfmpegHardened(fixtureBinary.binary, ['-nostdin', '-i', hostile], 5_000);
    } finally {
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
      if (previousDatabase === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabase;
    }

    expect(result).toEqual({ code: 0, signal: null, stderr: '', timedOut: false });
    const args = (await readFile(join(fixtureBinary.dir, 'args'), 'utf8')).split('\n');
    expect(args).toContain('-nostdin');
    expect(args).toContain(hostile);
    const childEnv = await readFile(join(fixtureBinary.dir, 'env'), 'utf8');
    expect(childEnv).toContain('PATH=');
    expect(childEnv).not.toContain('JWT_SECRET');
    expect(childEnv).not.toContain('worker-secret-must-not-reach-a-child');
    expect(childEnv).not.toContain('DATABASE_URL');
    const cwd = (await readFile(join(fixtureBinary.dir, 'cwd'), 'utf8')).trim();
    expect([tmpdir(), realpathSync(tmpdir())]).toContain(cwd);
  });

  it('kills a hung decoder on the wall clock with SIGKILL', async () => {
    const fixtureBinary = await fakeBinary('exec sleep 30');
    const startedAt = Date.now();
    const result = await runFfmpegHardened(fixtureBinary.binary, ['-version'], 300);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(result).toMatchObject({ code: null, signal: 'SIGKILL', timedOut: true });
    const pid = Number((await readFile(fixtureBinary.pidFile, 'utf8')).trim());
    expect(pid).toBeGreaterThan(0);
    expect(isDead(pid)).toBe(true);
  });

  it('does not mark an external signal kill as its own timeout', async () => {
    const fixtureBinary = await fakeBinary('kill -KILL $$');
    const result = await runFfmpegHardened(fixtureBinary.binary, ['-version'], 5_000);
    expect(result).toMatchObject({ code: null, signal: 'SIGKILL', timedOut: false });
  });

  it('drains stderr and caps what it keeps', async () => {
    const fixtureBinary = await fakeBinary(
      `node -e "process.stderr.write('x'.repeat(200000))"\nexit 3`,
    );
    const result = await runFfmpegHardened(fixtureBinary.binary, ['-version'], 10_000);
    expect(result.code).toBe(3);
    expect(result.timedOut).toBe(false);
    expect(result.stderr.length).toBe(INTEGRITY_STDERR_CAP);
    expect(result.stderr).toBe('x'.repeat(INTEGRITY_STDERR_CAP));
  });

  it('maps a missing binary to IntegrityUnavailableError, never DamagedFileError', async () => {
    const missing = join(tmpdir(), 'no-such-ffmpeg-for-integrity-test');
    const spawned = await runFfmpegHardened(missing, ['-version'], 1_000).catch(
      (error: unknown) => error,
    );
    expect(spawned).toBeInstanceOf(IntegrityUnavailableError);
    expect((spawned as IntegrityUnavailableError).code).toBe('ENOENT');
    expect((spawned as Error).message).toContain('ffmpeg could not be started');
    expect((spawned as Error).message).toContain(basename(missing));
    expect((spawned as Error).message).not.toContain(dirname(missing));

    const caught = await ensureImportableAudio({
      ...CAPS,
      source: fixture('01-test-track.flac'),
      container: 'flac',
      codec: 'flac',
      binary: missing,
    }).catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(IntegrityUnavailableError);
    expect(caught).not.toBeInstanceOf(DamagedFileError);
  });

  it('validates every committed audio fixture cleanly with the system ffmpeg', async () => {
    const names = [
      '01-test-track.flac',
      '02-mp3-track.mp3',
      '03-alac.m4a',
      '04-untagged.mp3',
      '05-second-track.flac',
      '06-aac-faststart.m4a',
      '07-wma-track.wma',
      '08-accented.mp3',
      'bomb-cover.flac',
    ];
    for (const name of names) {
      const path = fixture(name);
      const bytes = await readFile(path);
      const detected = detectAudio(name, bytes.subarray(0, 4096), {
        allowTranscodeCodecs: true,
      });
      const result = await ensureImportableAudio({
        ...CAPS,
        source: path,
        container: detected.container,
        codec: detected.codec,
        binary: 'ffmpeg',
        sha256: sha256(bytes),
        size: bytes.length,
      });
      expect(result.repaired, name).toBe(false);
      expect(result.path, name).toBe(path);
    }
  });
});

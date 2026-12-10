/**
 * The analysis decoder against a fake ffmpeg: the invocation contract of SECURITY §6.5 (no
 * shell, minimal env, private cwd, SIGKILL timeout, protocol whitelist, demuxer pinning, PCM
 * ceiling) and the rule that a failure names the file rather than its absolute path.
 *
 * A script stands in for the binary so every assertion is about the argv and environment the
 * worker really produces, not about an ffmpeg build. The real decode of the repository fixture
 * is covered end to end by `apps/worker/test/integration/features.test.ts`.
 */
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ANALYSIS_MAX_SECONDS, decodeToPcm } from './decode.js';

const darwinOrLinux = process.platform !== 'win32';
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface FakeBinary {
  dir: string;
  binary: string;
}

/** Writes an executable `#!/bin/sh` stand-in for ffmpeg and returns its absolute path. */
async function fakeBinary(body: string): Promise<FakeBinary> {
  const dir = await mkdtemp(join(tmpdir(), 'berrydisco-decode-'));
  directories.push(dir);
  const binary = join(dir, 'fake-ffmpeg');
  await writeFile(binary, `#!/bin/sh\n${body}\n`, 'utf8');
  await chmod(binary, 0o755);
  return { dir, binary };
}

async function readDump(dir: string, name: string): Promise<string> {
  return readFile(join(dir, name), 'utf8');
}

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
    const previous = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'worker-secret-must-not-reach-a-child';

    try {
      await expect(
        decodeToPcm('/library/Artist/Album/01 Song.flac', fixture.binary),
      ).rejects.toThrow(/ffmpeg failed to decode/);
    } finally {
      if (previous === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previous;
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

  it('pins the demuxer from the extension and leaves an unknown one to probing', async () => {
    const fixture = await fakeBinary('printf "%s\\n" "$@" > "$(dirname "$0")/args"\nexit 1');

    await expect(decodeToPcm('/library/x.m4a', fixture.binary)).rejects.toThrow();
    const m4a = (await readDump(fixture.dir, 'args')).split('\n');
    expect(m4a[m4a.indexOf('-f') + 1]).toBe('mov');

    await expect(decodeToPcm('/library/x.bin', fixture.binary)).rejects.toThrow();
    const bin = (await readDump(fixture.dir, 'args')).split('\n');
    // No `-f` before `-i`: the demuxer table has no entry, so ffmpeg keeps probing.
    expect(bin.slice(0, bin.indexOf('-i'))).not.toContain('-f');
  });
});

describe.skipIf(!darwinOrLinux)('decodeToPcm failure containment', () => {
  it('kills a decoder that outlives the timeout instead of holding features.analyze', async () => {
    const fixture = await fakeBinary('exec sleep 10');
    const started = Date.now();
    await expect(
      decodeToPcm('/library/hang.flac', fixture.binary, { timeoutMs: 150 }),
    ).rejects.toThrow(/timed out after 150 ms/);
    // The promise settles on SIGKILL, not when the sleep would have ended.
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('kills a decoder that exceeds the PCM ceiling even when it respects -t', async () => {
    const fixture = await fakeBinary('dd if=/dev/zero bs=4096 count=1 2>/dev/null\nexit 0');
    await expect(
      decodeToPcm('/library/loud.flac', fixture.binary, { maxPcmBytes: 1_024 }),
    ).rejects.toThrow(/PCM ceiling/);
  });

  it('names the file, not its absolute path, in the failure it reports', async () => {
    const fixture = await fakeBinary(
      [
        'prev=""',
        'for a in "$@"; do',
        '  if [ "$prev" = "-i" ]; then echo "[flac @ 0x1] Error opening input file $a" >&2; fi',
        '  prev="$a"',
        'done',
        'exit 1',
      ].join('\n'),
    );

    const message = await decodeToPcm('/srv/secret-place/library/01 Song.flac', fixture.binary).catch(
      (error: Error) => error.message,
    );
    expect(message).toContain('01 Song.flac');
    // SECURITY invariant 3: `analyzeTrack` writes this string to `track_features.error`.
    expect(message).not.toContain('/srv/secret-place');
  });

  it('reports an unstartable binary by name and errno, without the absolute path', async () => {
    const fixture = await fakeBinary('exit 0');
    const missing = join(fixture.dir, 'no-such-ffmpeg');
    const message = await decodeToPcm('/library/x.flac', missing).catch((error: Error) => error.message);
    expect(message).toContain('ffmpeg could not be started');
    expect(message).toContain('ENOENT');
    expect(message).not.toContain(fixture.dir);
  });
});

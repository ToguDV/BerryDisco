/**
 * The transcode cache's pure surface (ADR-0021): which codecs need a derivative, where the file
 * lives, what the server does with the same bytes when the cache is off, and the two filesystem
 * helpers the API and the worker share so "ready" means one thing.
 */
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  derivativeProfileByName,
  derivativeProfileFor,
  derivativeRelativePath,
  derivativeSize,
  detectAudio,
  isTranscodeCodec,
  touchDerivative,
  transcodeInputFormat,
  UnsupportedCodecError,
} from './index.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'berrydisco-derivative-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const SHA = 'a'.repeat(64);

function headerOf(bytes: Buffer): Buffer {
  return bytes.subarray(0, 4096);
}

describe('derivative profiles', () => {
  it('maps the four undecodable codec families to the AAC profile', () => {
    for (const codec of ['alac', 'ape', 'wma', 'dsd']) {
      expect(isTranscodeCodec(codec)).toBe(true);
      expect(derivativeProfileFor(codec)?.name).toBe('aac-160');
      expect(derivativeProfileFor(codec)?.mime).toBe('audio/mp4');
    }
  });

  it('leaves codecs the clients already decode alone', () => {
    for (const codec of ['flac', 'mp3', 'aac', 'vorbis', 'opus', 'pcm', 'aiff', 'unknown']) {
      expect(isTranscodeCodec(codec)).toBe(false);
      expect(derivativeProfileFor(codec)).toBeNull();
    }
  });

  it('looks profiles up by the name carried in a job payload', () => {
    expect(derivativeProfileByName('aac-160')?.extension).toBe('m4a');
    expect(derivativeProfileByName('flac-16')).toBeNull();
  });

  it('never resolves an inherited property as a profile', () => {
    // A job payload naming one of these used to hand back `Object.prototype`/a function, whose
    // missing `codecArgs` blew up the ffmpeg argv spread and burned the job's retries.
    expect(derivativeProfileByName('__proto__')).toBeNull();
    expect(derivativeProfileByName('constructor')).toBeNull();
    expect(derivativeProfileByName('toString')).toBeNull();
    expect(derivativeProfileByName('hasOwnProperty')).toBeNull();
  });

  it('builds the documented cache path and refuses a digest that is not hex', () => {
    const profile = derivativeProfileFor('alac')!;
    expect(derivativeRelativePath(SHA, profile)).toBe(`transcode/${SHA}/aac-160.m4a`);
    expect(() => derivativeRelativePath('../etc', profile)).toThrow(/sha256/);
    expect(() => derivativeRelativePath('A'.repeat(64), profile)).toThrow(/sha256/);
  });

  it('names the input demuxer from our own detection, never from the container', () => {
    expect(transcodeInputFormat('alac')).toBe('mov');
    expect(transcodeInputFormat('wma')).toBe('asf');
    expect(transcodeInputFormat('ape')).toBe('ape');
    expect(transcodeInputFormat('dsd')).toBe('dsf');
    expect(transcodeInputFormat('flac')).toBeNull();
    expect(transcodeInputFormat('unknown')).toBeNull();
  });
});

describe('detectAudio with the transcode switch off (AC-21)', () => {
  it('rejects .wma, .ape and .dsf by extension', async () => {
    const wma = await readFile(new URL('../../../test/fixtures/07-wma-track.wma', import.meta.url));
    const cases: Array<[string, Buffer]> = [
      ['track.wma', headerOf(wma)],
      ['track.ape', Buffer.from('MAC \u0000\u0000', 'latin1')],
      ['track.dsf', Buffer.from('DSD \u0000\u0000', 'latin1')],
    ];
    for (const [name, header] of cases) {
      expect(() => detectAudio(name, header)).toThrow(UnsupportedCodecError);
    }
  });

  it('rejects a renamed WMA even when the extension says flac', async () => {
    const wma = await readFile(new URL('../../../test/fixtures/07-wma-track.wma', import.meta.url));
    expect(() => detectAudio('lied.flac', headerOf(wma))).toThrow(/WMA is not supported/);
  });
});

describe('detectAudio with the transcode switch on', () => {
  it('accepts a WMA file and reports its container', async () => {
    const wma = await readFile(new URL('../../../test/fixtures/07-wma-track.wma', import.meta.url));
    const detected = detectAudio('track.wma', headerOf(wma), { allowTranscodeCodecs: true });
    expect(detected).toMatchObject({
      container: 'wma',
      codec: 'wma',
      mime: 'audio/x-ms-wma',
      extension: 'wma',
    });
  });

  it('accepts APE and DSD by signature', () => {
    expect(
      detectAudio('track.ape', Buffer.from('MAC \u0000\u0000', 'latin1'), {
        allowTranscodeCodecs: true,
      }),
    ).toMatchObject({ container: 'ape', codec: 'ape', lossless: true });
    expect(
      detectAudio('track.dsf', Buffer.from('DSD \u0000\u0000', 'latin1'), {
        allowTranscodeCodecs: true,
      }),
    ).toMatchObject({ container: 'dsf', codec: 'dsd', lossless: true });
  });

  it('still refuses content that disagrees with its extension', async () => {
    const wma = await readFile(new URL('../../../test/fixtures/07-wma-track.wma', import.meta.url));
    const flac = await readFile(new URL('../../../test/fixtures/01-test-track.flac', import.meta.url));
    expect(() =>
      detectAudio('lied.flac', headerOf(wma), { allowTranscodeCodecs: true }),
    ).toThrow(/extension/);
    expect(() =>
      detectAudio('track.wma', headerOf(flac), { allowTranscodeCodecs: true }),
    ).toThrow(/does not match/);
  });
});

describe('derivative filesystem helpers', () => {
  it('treats a missing or empty derivative as not ready', async () => {
    const dir = await tempDir();
    const missing = join(dir, 'aac-160.m4a');
    expect(await derivativeSize(missing)).toBeNull();
    await writeFile(missing, Buffer.alloc(0));
    expect(await derivativeSize(missing)).toBeNull();
    await writeFile(missing, Buffer.alloc(1024));
    expect(await derivativeSize(missing)).toBe(1024);
  });

  it('touch moves the mtime forward, which is what eviction sorts on', async () => {
    const dir = await tempDir();
    const path = join(dir, 'aac-160.m4a');
    await writeFile(path, Buffer.alloc(16));
    const past = new Date(Date.now() - 3_600_000);
    await utimes(path, past, past);
    await touchDerivative(path);
    const info = await stat(path);
    expect(Date.now() - info.mtimeMs).toBeLessThan(60_000);
  });
});

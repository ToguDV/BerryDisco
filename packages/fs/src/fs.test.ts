import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  analysisInputFormat,
  cleanDisplayName,
  detectAudio,
  ensureLibraryDirectory,
  isAllowedExtension,
  normalizeGenreKey,
  normalizeNameKey,
  PathRejected,
  resolveLibraryPath,
  sanitizeDisplayFilename,
  sanitizeSegment,
  sha256Buffer,
  slugify,
  UnsupportedCodecError,
} from './index.js';

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

describe('sanitizeSegment', () => {
  it('replaces path separators and illegal characters', () => {
    expect(sanitizeSegment('AC/DC', 'Unknown')).toBe('AC_DC');
    expect(sanitizeSegment('Why?', 'Unknown')).toBe('Why_');
    expect(sanitizeSegment('a\u0000b', 'Unknown')).toBe('ab');
  });

  it('handles hidden files, trailing dots and reserved names', () => {
    expect(sanitizeSegment('.hidden', 'Unknown')).toBe('_.hidden');
    expect(sanitizeSegment('Album ...', 'Unknown')).toBe('Album');
    expect(sanitizeSegment('CON', 'Unknown')).toBe('CON_');
  });

  it('falls back for empty input and truncates long values', () => {
    expect(sanitizeSegment('   ', 'Unknown')).toBe('Unknown');
    expect([...sanitizeSegment('x'.repeat(300), 'Unknown')].length).toBeLessThanOrEqual(120);
  });

  it('keeps display names readable while path segments stay safe', () => {
    expect(cleanDisplayName('AC/DC', 'Unknown')).toBe('AC/DC');
    expect(cleanDisplayName('  Why?  ', 'Unknown')).toBe('Why?');
    expect(cleanDisplayName('\u0000', 'Unknown')).toBe('Unknown');
  });

  it('keeps display filenames single-line and separator-free', () => {
    expect(sanitizeDisplayFilename('a/b\\c\nnext')).toBe('a_b_c next');
  });
});

describe('keys', () => {
  it('normalises genre spellings', () => {
    expect(normalizeGenreKey('Drum & Bass')).toBe('drum and bass');
    expect(normalizeGenreKey('DnB')).toBe('dnb');
    expect(slugify('Drum & Bass')).toBe('drum-and-bass');
  });

  it('normalises names case-insensitively', () => {
    expect(normalizeNameKey('  Aphex   Twin ')).toBe('aphex twin');
  });
});

describe('detectAudio', () => {
  const header = (text: string) => Buffer.from(text, 'latin1');

  it('detects the accepted containers', () => {
    expect(detectAudio('a.flac', header('fLaC0000')).container).toBe('flac');
    expect(detectAudio('a.mp3', header('ID3')).container).toBe('mp3');
    expect(detectAudio('a.m4a', header('\0\0\0\0ftyp')).container).toBe('mp4');
    expect(detectAudio('a.ogg', header('OggS\0\0vorbis')).codec).toBe('vorbis');
    expect(detectAudio('a.opus', header('OggS\0\0OpusHead')).codec).toBe('opus');
    expect(detectAudio('a.wav', header('RIFF\0\0\0\0WAVE')).container).toBe('wav');
    expect(detectAudio('a.aiff', header('FORM\0\0\0\0AIFF')).container).toBe('aiff');
  });

  it('rejects extensions outside the allow-list', () => {
    expect(() => detectAudio('a.wma', header('0&\u00b2u'))).toThrow(UnsupportedCodecError);
    expect(() => detectAudio('a.ape', header('MAC '))).toThrow(UnsupportedCodecError);
    expect(() => detectAudio('a.dsf', header('DSD '))).toThrow(UnsupportedCodecError);
    expect(() => detectAudio('a.zip', header('PK'))).toThrow(UnsupportedCodecError);
  });

  it('rejects content that disagrees with the extension', () => {
    expect(() => detectAudio('a.flac', header('ID3'))).toThrow(UnsupportedCodecError);
  });

  it('checks the allow-list by extension', () => {
    expect(isAllowedExtension('a.FLAC', ['flac'])).toBe(true);
    expect(isAllowedExtension('a.wma', ['flac'])).toBe(false);
  });
});

describe('analysisInputFormat', () => {
  it('names the ffmpeg demuxer from the detected container, never from the file', () => {
    expect(analysisInputFormat('flac', 'flac')).toBe('flac');
    expect(analysisInputFormat('mp3', 'mp3')).toBe('mp3');
    expect(analysisInputFormat('mp4', 'aac')).toBe('mov');
    expect(analysisInputFormat('mp4', 'alac')).toBe('mov');
    expect(analysisInputFormat('ogg', 'vorbis')).toBe('ogg');
    expect(analysisInputFormat('ogg', 'opus')).toBe('ogg');
    expect(analysisInputFormat('wav', 'pcm')).toBe('wav');
    expect(analysisInputFormat('aiff', 'aiff')).toBe('aiff');
    expect(analysisInputFormat('wma', 'wma')).toBe('asf');
    expect(analysisInputFormat('ape', 'ape')).toBe('ape');
    expect(analysisInputFormat('dsf', 'dsd')).toBe('dsf');
    // `.aac` is the one extension detection stores without a container: its codec names the demuxer.
    expect(analysisInputFormat('unknown', 'aac')).toBe('aac');
  });

  it('returns null for a pair detection never writes, so the caller refuses to spawn', () => {
    expect(analysisInputFormat('unknown', 'unknown')).toBeNull();
    expect(analysisInputFormat('zip', 'zip')).toBeNull();
    expect(analysisInputFormat('', '')).toBeNull();
  });
});

describe('resolveLibraryPath', () => {
  it('resolves a relative path inside the root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'berry-path-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    await mkdir(join(root, 'Artist', 'Album'), { recursive: true });
    const resolved = await resolveLibraryPath(root, 'Artist/Album/track.flac');
    expect(resolved.endsWith('Artist/Album/track.flac')).toBe(true);
  });

  it('rejects traversal, absolute paths and control characters', async () => {
    const root = await mkdtemp(join(tmpdir(), 'berry-path-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    await expect(resolveLibraryPath(root, '../escape')).rejects.toBeInstanceOf(PathRejected);
    await expect(resolveLibraryPath(root, '/etc/passwd')).rejects.toBeInstanceOf(PathRejected);
    await expect(resolveLibraryPath(root, 'a\u0000b')).rejects.toBeInstanceOf(PathRejected);
  });

  it('rejects a symlinked parent escaping the root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'berry-path-'));
    const outside = await mkdtemp(join(tmpdir(), 'berry-outside-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    cleanups.push(() => rm(outside, { recursive: true, force: true }));
    await symlink(outside, join(root, 'link'));
    await expect(resolveLibraryPath(root, 'link/track.flac')).rejects.toBeInstanceOf(PathRejected);
  });
});

describe('ensureLibraryDirectory', () => {
  it('creates a new album directory inside the root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'berry-path-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const resolved = await ensureLibraryDirectory(root, 'Aphex Twin/Selected Ambient Works');
    expect(resolved.endsWith('Aphex Twin/Selected Ambient Works')).toBe(true);
    await expect(writeFile(join(resolved, 'probe'), 'x')).resolves.toBeUndefined();
  });

  it('rejects a symlinked component before creating anything through it', async () => {
    // SECURITY §6.1 regression: `mkdir -p` first and `resolveLibraryPath` second created
    // `outside/Album` before the escape was noticed. The top-down walk must stop at the link.
    const root = await mkdtemp(join(tmpdir(), 'berry-path-'));
    const outside = await mkdtemp(join(tmpdir(), 'berry-outside-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    cleanups.push(() => rm(outside, { recursive: true, force: true }));
    await symlink(outside, join(root, 'Artist'));

    await expect(ensureLibraryDirectory(root, 'Artist/Album')).rejects.toBeInstanceOf(PathRejected);
    await expect(writeFile(join(outside, 'Album', 'probe'), 'x')).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});

describe('sha256Buffer', () => {
  it('matches the known digest', async () => {
    await writeFile('/tmp/berry-hash-probe', 'abc');
    expect(sha256Buffer(Buffer.from('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    await rm('/tmp/berry-hash-probe', { force: true });
  });
});

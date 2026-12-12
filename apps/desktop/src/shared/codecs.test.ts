import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ALLOWED_CODECS,
  audioExtensions,
  extensionOfFile,
  extensionsForCodecs,
  isKnownAudioFile,
  isSupportedAudioFile,
  selectSupported,
} from './codecs.js';

const ALLOWED = new Set(audioExtensions(DEFAULT_ALLOWED_CODECS));

describe('extensionOfFile', () => {
  it('lower-cases and drops the dot', () => {
    expect(extensionOfFile('Xtal.FLAC')).toBe('flac');
    expect(extensionOfFile('/music/1992/Xtal.Mp3')).toBe('mp3');
  });

  it('has no extension for a bare name, a dotfile or a trailing dot', () => {
    expect(extensionOfFile('README')).toBe('');
    expect(extensionOfFile('.flac')).toBe('');
    expect(extensionOfFile('track.')).toBe('');
  });

  it('reads the last segment of a partial download as junk, not as audio', () => {
    expect(extensionOfFile('track.flac.part')).toBe('part');
  });

  it('ignores dots in directories', () => {
    expect(extensionOfFile('/music/1992.remaster/Xtal')).toBe('');
  });
});

describe('codec ids to extensions', () => {
  it('maps the reference set to itself', () => {
    expect(extensionsForCodecs(DEFAULT_ALLOWED_CODECS)).toEqual([
      'aac',
      'aiff',
      'flac',
      'm4a',
      'mp3',
      'ogg',
      'opus',
      'wav',
    ]);
  });

  it('resolves codec aliases a deployment can put in ALLOWED_CODECS', () => {
    expect(extensionsForCodecs(['vorbis', 'pcm', 'mp4'])).toEqual(['m4a', 'ogg', 'wav']);
  });

  it('is case-insensitive and drops unknown ids instead of inventing an extension', () => {
    expect(extensionsForCodecs(['FLAC', '  Mp3 ', 'unknowncodec'])).toEqual(['flac', 'mp3']);
  });

  it('offers the transcode codecs only when the server advertises them (A18, ADR-0021)', () => {
    // The ids the server actually sends: `alac`/`wma`/`ape` codecs plus the `dsf` container id
    // from `TRANSCODE_EXTENSIONS` (`packages/config`) — never the contracts `dsd` codec id.
    expect(audioExtensions(['wma', 'ape', 'dsf', 'alac'])).toEqual([
      'alac',
      'ape',
      'dff',
      'dsf',
      'm4a',
      'wma',
    ]);
    // The reference/fallback set still excludes them: a server without the cache enabled
    // never advertises wma/ape/dsf, so the picker never offers a known failure then.
    expect(audioExtensions(DEFAULT_ALLOWED_CODECS)).not.toContain('wma');
    expect(audioExtensions(DEFAULT_ALLOWED_CODECS)).not.toContain('ape');
    expect(audioExtensions(DEFAULT_ALLOWED_CODECS)).not.toContain('dsf');
  });

  it('falls back to the reference set when the server names nothing usable', () => {
    expect(audioExtensions([])).toEqual(audioExtensions(DEFAULT_ALLOWED_CODECS));
    expect(audioExtensions(['unknowncodec'])).toEqual(audioExtensions(DEFAULT_ALLOWED_CODECS));
  });

  it('narrows to what the server actually allows', () => {
    expect(audioExtensions(['flac', 'mp3'])).toEqual(['flac', 'mp3']);
  });
});

describe('selectSupported', () => {
  it('keeps supported audio in order, counts refused audio, ignores everything else', () => {
    const selection = selectSupported(
      [
        'a.flac',
        'b.MP3',
        'c.wma',
        'd.ape',
        'cover.jpg',
        'notes.txt',
        '.DS_Store',
        'e.flac.part',
        'README',
        'f.dsf',
        'g.m4a',
      ],
      ALLOWED,
    );
    expect(selection.files).toEqual(['a.flac', 'b.MP3', 'g.m4a']);
    expect(selection.skipped).toBe(3);
  });

  it('counts nothing when the folder is all cover art and sidecars', () => {
    expect(selectSupported(['cover.jpg', 'album.cue', 'album.log'], ALLOWED)).toEqual({
      files: [],
      skipped: 0,
    });
  });

  it('uses the server list, not the reference set', () => {
    const flacOnly = new Set(audioExtensions(['flac']));
    expect(selectSupported(['a.flac', 'b.mp3'], flacOnly)).toEqual({ files: ['a.flac'], skipped: 1 });
  });

  it('treats a renamed file as supported by extension: the server decides by bytes', () => {
    // An ALAC file named `.mp3` is offered here and rejected at import with `unsupported_codec`.
    expect(isSupportedAudioFile('really-alac.mp3', ALLOWED)).toBe(true);
    expect(isKnownAudioFile('really-alac.mp3')).toBe(true);
  });
});

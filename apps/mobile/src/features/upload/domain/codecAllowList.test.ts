import {
  audioExtensions,
  CodecAllowList,
  codecExtensions,
  extensionOfFilename,
  extensionsForCodecs,
  fallbackAllowedCodecs,
  isKnownAudioFilename,
  isSupportedAudioFilename,
  splitAudioFiles,
} from '@/features/upload/domain/codecAllowList';

/**
 * Ported from `test/core/media/codec_allow_list_test.dart`.
 *
 * The extension list the picker offers is `GET /server/info` → `limits.allowedCodecs`,
 * translated in one place. Extensions are a pre-filter: the server decides by magic bytes, so a
 * renamed file is still refused by `POST /uploads` with `unsupported_codec`.
 */

describe('extensionOfFilename', () => {
  it('lower-cases and drops the dot', () => {
    expect(extensionOfFilename('Xtal.FLAC')).toBe('flac');
    expect(extensionOfFilename('/sdcard/Music/Xtal.Mp3')).toBe('mp3');
  });

  it('has no extension for a bare name, a dotfile or a trailing dot', () => {
    expect(extensionOfFilename('README')).toBe('');
    expect(extensionOfFilename('.flac')).toBe('');
    expect(extensionOfFilename('track.')).toBe('');
  });

  it('reads the last segment of a partial download as junk', () => {
    expect(extensionOfFilename('track.flac.part')).toBe('part');
  });

  it('ignores dots in directories', () => {
    expect(extensionOfFilename('/music/1992.remaster/Xtal')).toBe('');
  });
});

describe('codec ids to extensions', () => {
  it('maps the reference set to itself', () => {
    expect(extensionsForCodecs(fallbackAllowedCodecs)).toEqual([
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

  it('resolves the aliases a deployment can put in ALLOWED_CODECS', () => {
    expect(extensionsForCodecs(['vorbis', 'pcm', 'mp4'])).toEqual(['m4a', 'ogg', 'wav']);
    expect(codecExtensions.mp4).toEqual(['m4a']);
    expect(codecExtensions.vorbis).toEqual(['ogg']);
    expect(codecExtensions.pcm).toEqual(['wav']);
  });

  it('is case-insensitive and drops unknown ids', () => {
    expect(extensionsForCodecs(['FLAC', ' Mp3 ', 'unknowncodec'])).toEqual(['flac', 'mp3']);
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
    expect(audioExtensions(fallbackAllowedCodecs)).not.toContain('wma');
    expect(audioExtensions(fallbackAllowedCodecs)).not.toContain('ape');
    expect(audioExtensions(fallbackAllowedCodecs)).not.toContain('dsf');
  });

  it('does not offer the mp4 extension the old hard-coded list carried', () => {
    // `packages/fs/src/detect.ts` has no `mp4` extension: the client used to offer a file the
    // server then refused.
    expect(audioExtensions(fallbackAllowedCodecs)).not.toContain('mp4');
  });

  it('falls back to the reference set when the server names nothing usable', () => {
    expect(audioExtensions([])).toEqual(audioExtensions(fallbackAllowedCodecs));
    expect(audioExtensions(['unknowncodec'])).toEqual(audioExtensions(fallbackAllowedCodecs));
  });

  it('narrows to what the server actually allows', () => {
    expect(audioExtensions(['flac', 'mp3'])).toEqual(['flac', 'mp3']);
  });
});

describe('CodecAllowList', () => {
  it('starts on the fallback and adopts the server list', () => {
    const allowList = new CodecAllowList();
    expect(allowList.fromServer).toBe(false);
    expect(allowList.extensions).toEqual(audioExtensions(fallbackAllowedCodecs));

    allowList.adopt(['flac', 'ogg']);

    expect(allowList.fromServer).toBe(true);
    expect(allowList.extensions).toEqual(['flac', 'ogg']);
    expect([...allowList.extensionSet]).toEqual(['flac', 'ogg']);
  });

  it('ignores an empty answer instead of blanking the picker', () => {
    const allowList = new CodecAllowList();
    allowList.adopt(['flac']);
    allowList.adopt([]);
    expect(allowList.extensions).toEqual(['flac']);
    expect(allowList.fromServer).toBe(true);
  });
});

describe('audio filenames', () => {
  const allowed = new Set(audioExtensions(fallbackAllowedCodecs));

  it('knows audio the server refuses and audio it accepts', () => {
    expect(isKnownAudioFilename('x.wma')).toBe(true);
    expect(isKnownAudioFilename('x.ape')).toBe(true);
    expect(isKnownAudioFilename('x.FLAC')).toBe(true);
    expect(isKnownAudioFilename('cover.jpg')).toBe(false);
    expect(isKnownAudioFilename('noextension')).toBe(false);
    expect(isSupportedAudioFilename('x.flac', allowed)).toBe(true);
    expect(isSupportedAudioFilename('x.wma', allowed)).toBe(false);
  });
});

describe('splitAudioFiles', () => {
  it('keeps supported audio, counts refused audio, ignores everything else', () => {
    const split = splitAudioFiles(
      [
        'a.flac',
        'b.MP3',
        'c.wma',
        'd.ape',
        'cover.jpg',
        'notes.txt',
        'e.flac.part',
        'README',
        'f.dsf',
        'g.m4a',
      ],
      (name) => name,
      new Set(audioExtensions(fallbackAllowedCodecs)),
    );

    expect(split.supported).toEqual(['a.flac', 'b.MP3', 'g.m4a']);
    expect(split.skipped).toBe(3);
  });

  it('counts nothing when the pick is all cover art and sidecars', () => {
    const split = splitAudioFiles(
      ['cover.jpg', 'album.cue'],
      (name) => name,
      new Set(audioExtensions(fallbackAllowedCodecs)),
    );
    expect(split.supported).toEqual([]);
    expect(split.skipped).toBe(0);
  });

  it('uses the server list, not the reference set', () => {
    const split = splitAudioFiles(
      ['a.flac', 'b.mp3'],
      (name) => name,
      new Set(['flac']),
    );
    expect(split.supported).toEqual(['a.flac']);
    expect(split.skipped).toBe(1);
  });
});

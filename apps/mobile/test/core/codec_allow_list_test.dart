import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/core/media/codec_allow_list.dart';

/// The extension list the picker offers is `GET /server/info` → `limits.allowedCodecs`,
/// translated in one place (`lib/core/media/codec_allow_list.dart`). Extensions are a
/// pre-filter: the server decides by magic bytes, so a renamed file is still refused by
/// `POST /uploads` with `unsupported_codec`.
void main() {
  group('extensionOfFilename', () {
    test('lower-cases and drops the dot', () {
      expect(extensionOfFilename('Xtal.FLAC'), 'flac');
      expect(extensionOfFilename('/sdcard/Music/Xtal.Mp3'), 'mp3');
    });

    test('has no extension for a bare name, a dotfile or a trailing dot', () {
      expect(extensionOfFilename('README'), isEmpty);
      expect(extensionOfFilename('.flac'), isEmpty);
      expect(extensionOfFilename('track.'), isEmpty);
    });

    test('reads the last segment of a partial download as junk', () {
      expect(extensionOfFilename('track.flac.part'), 'part');
    });

    test('ignores dots in directories', () {
      expect(extensionOfFilename('/music/1992.remaster/Xtal'), isEmpty);
    });
  });

  group('codec ids to extensions', () {
    test('maps the reference set to itself', () {
      expect(extensionsForCodecs(fallbackAllowedCodecs), <String>[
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

    test('resolves codec aliases a deployment can put in ALLOWED_CODECS', () {
      expect(extensionsForCodecs(<String>['vorbis', 'pcm', 'mp4']), <String>[
        'm4a',
        'ogg',
        'wav',
      ]);
    });

    test('is case-insensitive and drops unknown ids', () {
      expect(
        extensionsForCodecs(<String>['FLAC', ' Mp3 ', 'alac', 'wma']),
        <String>['flac', 'mp3'],
      );
    });

    test('never offers a codec the worker rejects', () {
      expect(
        extensionsForCodecs(<String>['alac', 'wma', 'ape', 'dsd']),
        isEmpty,
      );
    });

    test(
      'does not offer the mp4 extension the old hard-coded list carried',
      () {
        // `packages/fs/src/detect.ts` has no `mp4` extension: the client used to offer a file the
        // server then refused.
        expect(audioExtensions(fallbackAllowedCodecs), isNot(contains('mp4')));
      },
    );

    test(
      'falls back to the reference set when the server names nothing usable',
      () {
        expect(
          audioExtensions(<String>[]),
          audioExtensions(fallbackAllowedCodecs),
        );
        expect(
          audioExtensions(<String>['alac']),
          audioExtensions(fallbackAllowedCodecs),
        );
      },
    );

    test('narrows to what the server actually allows', () {
      expect(audioExtensions(<String>['flac', 'mp3']), <String>['flac', 'mp3']);
    });
  });

  group('CodecAllowList', () {
    test('starts on the fallback and adopts the server list', () {
      final allowList = CodecAllowList();
      expect(allowList.fromServer, isFalse);
      expect(allowList.extensions, audioExtensions(fallbackAllowedCodecs));

      allowList.adopt(<String>['flac', 'ogg']);

      expect(allowList.fromServer, isTrue);
      expect(allowList.extensions, <String>['flac', 'ogg']);
      expect(allowList.extensionSet, <String>{'flac', 'ogg'});
    });

    test('ignores an empty answer instead of blanking the picker', () {
      final allowList = CodecAllowList()..adopt(<String>['flac']);
      allowList.adopt(const <String>[]);
      expect(allowList.extensions, <String>['flac']);
    });
  });

  group('splitAudioFiles', () {
    test(
      'keeps supported audio, counts refused audio, ignores everything else',
      () {
        final split = splitAudioFiles<String>(
          <String>[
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
          audioExtensions(fallbackAllowedCodecs).toSet(),
        );

        expect(split.supported, <String>['a.flac', 'b.MP3', 'g.m4a']);
        expect(split.skipped, 3);
      },
    );

    test('counts nothing when the pick is all cover art and sidecars', () {
      final split = splitAudioFiles<String>(
        <String>['cover.jpg', 'album.cue'],
        (name) => name,
        audioExtensions(fallbackAllowedCodecs).toSet(),
      );
      expect(split.supported, isEmpty);
      expect(split.skipped, 0);
    });

    test('uses the server list, not the reference set', () {
      final split = splitAudioFiles<String>(
        <String>['a.flac', 'b.mp3'],
        (name) => name,
        <String>{'flac'},
      );
      expect(split.supported, <String>['a.flac']);
      expect(split.skipped, 1);
    });
  });
}

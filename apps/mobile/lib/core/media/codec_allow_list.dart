/// What the picker offers is the server's answer, not a list in this file.
///
/// `GET /server/info` → `limits.allowedCodecs` is the one source of truth
/// (`docs/api/API.md` §7.3), derived on the server from `ALLOWED_CODECS`
/// (`packages/config`). This file translates those ids into file extensions — the only place in
/// the mobile client that does — so an extension cannot drift from the server by itself.
///
/// Extensions are a *pre-filter only*. The server decides by magic bytes
/// (`packages/fs/src/detect.ts`, `apps/worker/src/metadata.ts`) and answers
/// `unsupported_codec` for anything else, including an ALAC file renamed to `.mp3`
/// (ADR-0005).
library;

/// The reference set, used until `/server/info` answers (cold start, or a failed discovery call).
/// It mirrors the `ALLOWED_CODECS` default and is a fallback, never a second policy: the upload
/// still goes through the server's check.
const List<String> fallbackAllowedCodecs = <String>[
  'flac',
  'mp3',
  'm4a',
  'aac',
  'ogg',
  'opus',
  'wav',
  'aiff',
];

/// Codec id → file extensions. The only table of its kind in this client.
///
/// `vorbis`, `pcm` and `mp4` are aliases a deployment can put in `ALLOWED_CODECS`; they resolve to
/// the extension the file actually carries. `alac`, `wma`, `ape` and `dsd` are deliberately
/// absent: the worker rejects them, so offering them would only queue a known failure.
const Map<String, List<String>> codecExtensions = <String, List<String>>{
  'flac': <String>['flac'],
  'mp3': <String>['mp3'],
  'm4a': <String>['m4a'],
  'mp4': <String>['m4a'],
  'aac': <String>['aac'],
  'ogg': <String>['ogg'],
  'vorbis': <String>['ogg'],
  'opus': <String>['opus'],
  'wav': <String>['wav'],
  'pcm': <String>['wav'],
  'aiff': <String>['aiff'],
};

/// Audio the server refuses. Counted as skipped rather than ignored, because the user meant to
/// add it.
const Set<String> _unsupportedAudioExtensions = <String>{
  // WMA, APE and DSD are named by the worker's own rejection (ADR-0005); the rest are audio
  // containers no BerryDisco version imports.
  // Audio the server refuses, but the user meant to add: counted as skipped, not ignored.
  'wma',
  'ape',
  'dsf',
  'dff',
  'wv',
  'alac',
  'm4p',
  'm4b',
  'aif',
  'aifc',
  'caf',
  'mka',
  'webm',
  'mp2',
  'ac3',
  'dts',
  'au',
  'snd',
  'ra',
  'rm',
  'oga',
  'spx',
};

/// The filename's extension, lower-cased and without the dot; empty when it has none.
String extensionOfFilename(String filename) {
  final slash = filename.lastIndexOf('/');
  final backslash = filename.lastIndexOf('\\');
  final cut = slash > backslash ? slash : backslash;
  final base = cut == -1 ? filename : filename.substring(cut + 1);
  final dot = base.lastIndexOf('.');
  // A leading dot is a hidden file's name, not an extension; a trailing dot is a name that ends
  // in one.
  if (dot <= 0 || dot == base.length - 1) return '';
  return base.substring(dot + 1).toLowerCase();
}

/// Sorted, de-duplicated extensions for a server allow-list. Unknown ids contribute nothing.
List<String> extensionsForCodecs(Iterable<String> codecs) {
  final out = <String>{};
  for (final codec in codecs) {
    out.addAll(codecExtensions[codec.trim().toLowerCase()] ?? const <String>[]);
  }
  final list = out.toList()..sort();
  return list;
}

/// The extension list to offer: the server's, or the reference set when the server named none
/// usable.
List<String> audioExtensions(Iterable<String> codecs) {
  final offered = extensionsForCodecs(codecs);
  return offered.isNotEmpty
      ? offered
      : extensionsForCodecs(fallbackAllowedCodecs);
}

bool isKnownAudioFilename(String filename) {
  final extension = extensionOfFilename(filename);
  if (extension.isEmpty) return false;
  if (codecExtensions.values.any((list) => list.contains(extension))) {
    return true;
  }
  return _unsupportedAudioExtensions.contains(extension);
}

bool isSupportedAudioFilename(String filename, Set<String> allowed) {
  final extension = extensionOfFilename(filename);
  return extension.isNotEmpty && allowed.contains(extension);
}

/// A picked selection, split into what to queue and how many files were refused.
final class AudioFileSplit<T> {
  const AudioFileSplit({required this.supported, required this.skipped});

  final List<T> supported;

  /// Audio files the server would refuse. Announced once, as a count.
  final int skipped;
}

/// Splits a picker result into what to enqueue and what to count.
///
/// [skipped] counts *audio* the server would reject, because that is the only thing the user
/// meant to add. Documents, `.cue`/`.log` sidecars and `track.flac.part` leftovers are ignored
/// silently: a folder of cover art should not produce a wall of numbers
/// (`design/DESIGN.md` §7).
AudioFileSplit<T> splitAudioFiles<T>(
  Iterable<T> files,
  String Function(T) filenameOf,
  Set<String> allowedExtensions,
) {
  final supported = <T>[];
  var skipped = 0;
  for (final file in files) {
    final name = filenameOf(file);
    if (isSupportedAudioFilename(name, allowedExtensions)) {
      supported.add(file);
    } else if (isKnownAudioFilename(name)) {
      skipped += 1;
    }
  }
  return AudioFileSplit<T>(supported: supported, skipped: skipped);
}

/// The allow-list the picker offers, cached for the session.
///
/// It starts on the reference set so the first tap opens a filtered dialog, and adopts the
/// server's answer when `/server/info` arrives. [adopt] ignores an empty list: a server that
/// answered badly must not blank the picker.
final class CodecAllowList {
  CodecAllowList([List<String>? allowedCodecs]) {
    _adopt(allowedCodecs ?? fallbackAllowedCodecs);
  }

  late List<String> _extensions;
  late Set<String> _extensionSet;
  bool _fromServer = false;

  /// Extensions to hand `FilePicker`, sorted.
  List<String> get extensions => _extensions;

  /// The same list as a set, for splitting what the dialog actually returned.
  Set<String> get extensionSet => _extensionSet;

  /// True once the server's own list is in use; false while the fallback stands.
  bool get fromServer => _fromServer;

  void adopt(Iterable<String> allowedCodecs) {
    final list = allowedCodecs.toList();
    if (list.isEmpty) return;
    _adopt(list);
    _fromServer = true;
  }

  void _adopt(Iterable<String> allowedCodecs) {
    final next = audioExtensions(allowedCodecs);
    _extensions = List<String>.unmodifiable(next);
    _extensionSet = Set<String>.unmodifiable(next);
  }
}

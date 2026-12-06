import 'package:material_ui/material_ui.dart';

/// Entities the client displays.
///
/// These are read-only projections of the server's index, never a local source
/// of truth: fields map one-to-one to `components.schemas` in the contract and
/// nothing is derived that the server did not send (ADR-0007).
@immutable
final class Track {
  const Track({
    required this.id,
    required this.title,
    required this.artists,
    required this.albumId,
    required this.albumTitle,
    required this.albumArtistId,
    required this.albumArtistName,
    required this.genreId,
    required this.genreName,
    required this.discNo,
    required this.trackNo,
    required this.year,
    required this.durationMs,
    required this.codec,
    required this.container,
    required this.bitrateKbps,
    required this.lossless,
    required this.sampleRateHz,
    required this.channels,
    required this.fileSizeBytes,
    required this.metadataConfidence,
    required this.playCount,
    required this.lastPlayedAt,
    required this.addedAt,
    required this.hasCover,
  });

  final String id;
  final String title;
  final List<ArtistRef> artists;
  final String albumId;
  final String albumTitle;
  final String albumArtistId;
  final String albumArtistName;
  final String? genreId;
  final String? genreName;
  final int discNo;
  final int trackNo;
  final int? year;
  final int durationMs;

  /// Normalised codec from the contract's closed enum (`flac`, `mp3`, ...).
  final String codec;
  final String container;
  final int bitrateKbps;

  /// `bitrateMode == lossless`; kept as a flag because the UI shows the codec,
  /// never a quality tier (DESIGN.md §10 anti-pattern 12).
  final bool lossless;
  final int sampleRateHz;
  final int channels;
  final int fileSizeBytes;
  final String metadataConfidence;
  final int playCount;
  final DateTime? lastPlayedAt;
  final DateTime addedAt;
  final bool hasCover;

  /// One secondary line for a row: artists, never an explanation (DESIGN.md R1).
  String get artistLine => artists.map((artist) => artist.name).join(', ');

  @override
  bool operator ==(Object other) => other is Track && other.id == id;

  @override
  int get hashCode => id.hashCode;
}

/// Minimal artist credit embedded in a track.
@immutable
final class ArtistRef {
  const ArtistRef({required this.id, required this.name});

  final String id;
  final String name;

  @override
  bool operator ==(Object other) =>
      other is ArtistRef && other.id == id && other.name == name;

  @override
  int get hashCode => Object.hash(id, name);
}

@immutable
final class Album {
  const Album({
    required this.id,
    required this.title,
    required this.albumArtistId,
    required this.albumArtistName,
    required this.year,
    required this.trackCount,
    required this.durationMs,
    required this.addedAt,
    required this.hasCover,
  });

  final String id;
  final String title;
  final String albumArtistId;
  final String albumArtistName;
  final int? year;
  final int trackCount;
  final int durationMs;
  final DateTime addedAt;
  final bool hasCover;

  @override
  bool operator ==(Object other) => other is Album && other.id == id;

  @override
  int get hashCode => id.hashCode;
}

@immutable
final class Artist {
  const Artist({
    required this.id,
    required this.name,
    required this.sortName,
    required this.albumCount,
    required this.trackCount,
  });

  final String id;
  final String name;
  final String sortName;
  final int albumCount;
  final int trackCount;

  @override
  bool operator ==(Object other) => other is Artist && other.id == id;

  @override
  int get hashCode => id.hashCode;
}

@immutable
final class Genre {
  const Genre({
    required this.id,
    required this.slug,
    required this.name,
    required this.trackCount,
  });

  final String id;
  final String slug;
  final String name;
  final int trackCount;

  @override
  bool operator ==(Object other) => other is Genre && other.id == id;

  @override
  int get hashCode => id.hashCode;
}

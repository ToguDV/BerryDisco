import 'package:material_ui/material_ui.dart';

/// A track query, matching the contract's filter and sort vocabulary exactly.
///
/// Equality matters: it is the family key of the track list providers, so two
/// screens asking for the same album share one cached page.
@immutable
final class TrackQuery {
  const TrackQuery({
    this.albumId,
    this.artistId,
    this.albumArtistId,
    this.genreId,
    this.codec,
    this.sort,
  });

  /// All tracks of one album. Ordering by disc then track happens in the client,
  /// because the v1 sort vocabulary has no disc/track field (`GET /albums/{id}`).
  const TrackQuery.album(String albumId) : this(albumId: albumId);

  const TrackQuery.artist(String artistId) : this(artistId: artistId);

  const TrackQuery.genre(String genreId) : this(genreId: genreId);

  final String? albumId;
  final String? artistId;
  final String? albumArtistId;
  final String? genreId;

  /// Contract enum value (`flac`, `mp3`, ...), not a display label.
  final String? codec;

  /// Contract sort syntax: `title`, `-addedAt`, ... Left null for the default.
  final String? sort;

  /// Stable key for provider families and cache logs.
  String get cacheKey => <String>[
    'album=${albumId ?? ''}',
    'artist=${artistId ?? ''}',
    'albumArtist=${albumArtistId ?? ''}',
    'genre=${genreId ?? ''}',
    'codec=${codec ?? ''}',
    'sort=${sort ?? ''}',
  ].join('&');

  @override
  bool operator ==(Object other) =>
      other is TrackQuery &&
      other.albumId == albumId &&
      other.artistId == artistId &&
      other.albumArtistId == albumArtistId &&
      other.genreId == genreId &&
      other.codec == codec &&
      other.sort == sort;

  @override
  int get hashCode =>
      Object.hash(albumId, artistId, albumArtistId, genreId, codec, sort);

  @override
  String toString() => 'TrackQuery($cacheKey)';
}

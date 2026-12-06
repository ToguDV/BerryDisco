import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../api/berry_disco_api.dart'
    hide Album, Artist, ArtistRef, Genre, Track;
import '../../../api/library/models/track_bitrate_mode.dart' as wire;
import '../../../api/library/models/list_tracks_codec.dart' as wire;
import '../../../api/browse/models/album.dart' as wire;
import '../../../api/browse/models/artist.dart' as wire;
import '../../../api/browse/models/genre.dart' as wire;
import '../../../api/library/models/track.dart' as wire;
import '../../../core/config/api_config.dart';
import '../../../core/errors/api_failure.dart';
import '../../../core/http/api_providers.dart';
import '../domain/entities.dart';
import '../domain/library_repository.dart';
import '../domain/paged.dart';
import '../domain/queries.dart';

/// `LibraryRepository` over the generated client.
///
/// The generated models stay in this file: nothing above `data/` imports
/// `lib/api`, so a contract change surfaces as a compile error here and nowhere
/// else.
final class LibraryApiRepository implements LibraryRepository {
  LibraryApiRepository(this._api);

  final BerryDiscoApi _api;

  @override
  Future<Paged<Track>> tracks(TrackQuery query, {String? cursor}) async {
    final page = await _guard(
      () => _api.library2.listTracks(
        limit: ApiConfig.tracksPageSize,
        cursor: cursor == null ? null : Cursor(cursor),
        sort: query.sort,
        albumId: query.albumId,
        artistId: query.artistId,
        albumArtistId: query.albumArtistId,
        genreId: query.genreId,
        codec: _codec(query.codec),
      ),
    );
    return Paged<Track>(
      items: page.items.map(_track).toList(growable: false),
      nextCursor: page.nextCursor?.value,
    );
  }

  @override
  Future<Track> track(String id) async {
    final wire.Track track = await _guard(
      () => _api.library2.getTrack(trackId: id),
    );
    return _track(track);
  }

  @override
  Future<Paged<Album>> albums({String? cursor}) async {
    final page = await _guard(
      () => _api.browse.listAlbums(
        limit: ApiConfig.browsePageSize,
        cursor: cursor == null ? null : Cursor(cursor),
      ),
    );
    return Paged<Album>(
      items: page.items.map(_album).toList(growable: false),
      nextCursor: page.nextCursor?.value,
      total: page.total,
    );
  }

  @override
  Future<Paged<Album>> albumsByArtist(String artistId, {String? cursor}) async {
    final page = await _guard(
      () => _api.browse.listAlbums(
        limit: ApiConfig.browsePageSize,
        cursor: cursor == null ? null : Cursor(cursor),
        artistId: artistId,
      ),
    );
    return Paged<Album>(
      items: page.items.map(_album).toList(growable: false),
      nextCursor: page.nextCursor?.value,
      total: page.total,
    );
  }

  @override
  Future<Album> album(String id) async {
    final wire.Album album = await _guard(
      () => _api.browse.getAlbum(albumId: id),
    );
    return _album(album);
  }

  @override
  Future<Paged<Artist>> artists({String? cursor}) async {
    final page = await _guard(
      () => _api.browse.listArtists(
        limit: ApiConfig.browsePageSize,
        cursor: cursor == null ? null : Cursor(cursor),
      ),
    );
    return Paged<Artist>(
      items: page.items.map(_artist).toList(growable: false),
      nextCursor: page.nextCursor?.value,
      total: page.total,
    );
  }

  @override
  Future<Artist> artist(String id) async {
    final wire.Artist artist = await _guard(
      () => _api.browse.getArtist(artistId: id),
    );
    return _artist(artist);
  }

  @override
  Future<Paged<Genre>> genres({String? cursor}) async {
    final page = await _guard(
      () => _api.browse.listGenres(
        limit: ApiConfig.browsePageSize,
        cursor: cursor == null ? null : Cursor(cursor),
      ),
    );
    return Paged<Genre>(
      items: page.items.map(_genre).toList(growable: false),
      nextCursor: page.nextCursor?.value,
    );
  }

  /// Contract codec enum, or null when the value is not one this client knows.
  /// An unknown codec is a filter that does not apply, not a crash (AC-03).
  wire.ListTracksCodec? _codec(String? value) {
    if (value == null) return null;
    try {
      return wire.ListTracksCodec.fromJson(value);
    } on FormatException {
      return null;
    }
  }

  /// Runs a generated call and normalises every failure into an `ApiFailure`, so
  /// no `DioException` ever reaches a controller or a widget.
  Future<T> _guard<T>(Future<T> Function() call) async {
    try {
      return await call();
    } on DioException catch (error) {
      throw mapDioException(error);
    }
  }

  Track _track(wire.Track track) => trackFromWire(track);

  Album _album(wire.Album album) => Album(
    id: album.id,
    title: album.title,
    albumArtistId: album.albumArtistId,
    albumArtistName: album.albumArtistName,
    year: album.year,
    trackCount: album.trackCount,
    durationMs: album.durationMs,
    addedAt: album.addedAt,
    hasCover: album.hasCover,
  );

  Artist _artist(wire.Artist artist) => Artist(
    id: artist.id,
    name: artist.name,
    sortName: artist.sortName,
    albumCount: artist.albumCount,
    trackCount: artist.trackCount,
  );

  Genre _genre(wire.Genre genre) => Genre(
    id: genre.id,
    slug: genre.slug,
    name: genre.name,
    trackCount: genre.trackCount,
  );
}

/// The library data layer. Overridden in tests with a fake repository.
final libraryRepositoryProvider = Provider<LibraryRepository>(
  (ref) => LibraryApiRepository(ref.watch(apiProvider)),
);

/// Maps a contract `Track` to the domain projection.
///
/// One function, one place: a playlist reads tracks too, and two mappers would
/// drift the moment the contract gains a field.
Track trackFromWire(wire.Track track) => Track(
  id: track.id,
  title: track.title,
  artists: track.artists
      .map((artist) => ArtistRef(id: artist.id, name: artist.name))
      .toList(growable: false),
  albumId: track.albumId,
  albumTitle: track.albumTitle,
  albumArtistId: track.albumArtistId,
  albumArtistName: track.albumArtistName,
  genreId: track.genreId,
  genreName: track.genreName,
  discNo: track.discNo,
  trackNo: track.trackNo,
  year: track.year,
  durationMs: track.durationMs,
  codec: track.codec.value,
  container: track.container.value,
  bitrateKbps: track.bitrateKbps,
  lossless: track.bitrateMode == wire.TrackBitrateMode.lossless,
  sampleRateHz: track.sampleRateHz,
  channels: track.channels,
  fileSizeBytes: track.fileSizeBytes,
  metadataConfidence: track.metadataConfidence.value,
  playCount: track.playCount,
  lastPlayedAt: track.lastPlayedAt,
  addedAt: track.addedAt,
  hasCover: track.hasCover,
);

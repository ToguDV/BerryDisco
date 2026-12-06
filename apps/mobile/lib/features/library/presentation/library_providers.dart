import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/data/auth_api_repository.dart';
import '../data/library_api_repository.dart';
import '../domain/browse_list.dart';
import '../domain/entities.dart';
import '../domain/library_repository.dart';
import '../domain/paged.dart';
import '../domain/queries.dart';
import 'paged_controller.dart';

/// Track list for one query. The family key is the query itself, so an album's
/// page and the album's detail header share one cached answer per session.
final class TrackListController extends PagedController<Track> {
  TrackListController(this.query);

  final TrackQuery query;

  LibraryRepository get _repository => ref.read(libraryRepositoryProvider);

  @override
  Future<Paged<Track>> fetchFirst() => _repository.tracks(query);

  @override
  Future<Paged<Track>> fetchNext(String cursor) =>
      _repository.tracks(query, cursor: cursor);

  @override
  Object idOf(Track item) => item.id;
}

/// Non-autoDispose on purpose: this is the query cache. It lives for the session
/// and is invalidated when the session changes, which is the TanStack `gcTime`
/// analogue in Riverpod.
final trackListProvider =
    AsyncNotifierProvider.family<
      TrackListController,
      BrowseList<Track>,
      TrackQuery
    >(TrackListController.new);

/// Album grid.
final class AlbumListController extends PagedController<Album> {
  LibraryRepository get _repository => ref.read(libraryRepositoryProvider);

  @override
  Future<Paged<Album>> fetchFirst() => _repository.albums();

  @override
  Future<Paged<Album>> fetchNext(String cursor) =>
      _repository.albums(cursor: cursor);

  @override
  Object idOf(Album item) => item.id;
}

final albumListProvider =
    AsyncNotifierProvider<AlbumListController, BrowseList<Album>>(
      AlbumListController.new,
    );

/// Artist list.
final class ArtistListController extends PagedController<Artist> {
  LibraryRepository get _repository => ref.read(libraryRepositoryProvider);

  @override
  Future<Paged<Artist>> fetchFirst() => _repository.artists();

  @override
  Future<Paged<Artist>> fetchNext(String cursor) =>
      _repository.artists(cursor: cursor);

  @override
  Object idOf(Artist item) => item.id;
}

final artistListProvider =
    AsyncNotifierProvider<ArtistListController, BrowseList<Artist>>(
      ArtistListController.new,
    );

/// Genre list. The contract has no total for genres, so this one never shows one.
final class GenreListController extends PagedController<Genre> {
  LibraryRepository get _repository => ref.read(libraryRepositoryProvider);

  @override
  Future<Paged<Genre>> fetchFirst() => _repository.genres();

  @override
  Future<Paged<Genre>> fetchNext(String cursor) =>
      _repository.genres(cursor: cursor);

  @override
  Object idOf(Genre item) => item.id;
}

final genreListProvider =
    AsyncNotifierProvider<GenreListController, BrowseList<Genre>>(
      GenreListController.new,
    );

/// Albums credited to one artist (`GET /albums?artistId=`).
final class ArtistAlbumsController extends PagedController<Album> {
  ArtistAlbumsController(this.artistId);

  final String artistId;

  LibraryRepository get _repository => ref.read(libraryRepositoryProvider);

  @override
  Future<Paged<Album>> fetchFirst() => _repository.albumsByArtist(artistId);

  @override
  Future<Paged<Album>> fetchNext(String cursor) =>
      _repository.albumsByArtist(artistId, cursor: cursor);

  @override
  Object idOf(Album item) => item.id;
}

final artistAlbumsProvider =
    AsyncNotifierProvider.family<
      ArtistAlbumsController,
      BrowseList<Album>,
      String
    >(ArtistAlbumsController.new);

/// Single-entity reads. Cached for the session like the lists.
final trackDetailProvider = FutureProvider.family<Track, String>(
  (ref, id) => ref.watch(libraryRepositoryProvider).track(id),
);

final albumDetailProvider = FutureProvider.family<Album, String>(
  (ref, id) => ref.watch(libraryRepositoryProvider).album(id),
);

final artistDetailProvider = FutureProvider.family<Artist, String>(
  (ref, id) => ref.watch(libraryRepositoryProvider).artist(id),
);

/// Server identity for the settings screen; unauthenticated reads are rejected by
/// the contract, so this is fetched once a session exists.
final serverDescriptionProvider = FutureProvider(
  (ref) => ref.watch(authRepositoryProvider).serverDescription(),
);

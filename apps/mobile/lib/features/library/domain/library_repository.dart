import 'entities.dart';
import 'paged.dart';
import 'queries.dart';

/// Read-only access to the server's index.
///
/// Every method throws `ApiFailure` on failure; the data layer never returns a
/// half-mapped object and never invents an entity the server did not send.
abstract interface class LibraryRepository {
  Future<Paged<Track>> tracks(TrackQuery query, {String? cursor});

  Future<Track> track(String id);

  Future<Paged<Album>> albums({String? cursor});

  Future<Album> album(String id);

  Future<Paged<Artist>> artists({String? cursor});

  Future<Artist> artist(String id);

  Future<Paged<Genre>> genres({String? cursor});

  /// Albums credited to one artist (`GET /albums?artistId=...`).
  Future<Paged<Album>> albumsByArtist(String artistId, {String? cursor});
}

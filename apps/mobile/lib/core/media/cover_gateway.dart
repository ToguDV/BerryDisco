import 'package:dio/dio.dart';

import '../../api/berry_disco_api.dart';
import '../errors/api_failure.dart';

/// Artwork over the contract, as the repository needs it.
///
/// Two calls, because the contract has one cover route: `GET /tracks/{id}/cover`
/// (authenticated, bearer header attached by the Dio interceptor) and a one-item
/// `GET /tracks?albumId=` used to find a track whose artwork *is* the album's.
abstract interface class CoverGateway {
  /// Cover bytes of one track, or null when the track has no artwork
  /// (`404 details.reason: no_cover`).
  Future<List<int>?> trackCover(String trackId);

  /// A track of the album that has artwork, or null.
  Future<String?> coverTrackOfAlbum(String albumId);
}

final class ApiCoverGateway implements CoverGateway {
  ApiCoverGateway(this._api);

  final BerryDiscoApi _api;

  @override
  Future<List<int>?> trackCover(String trackId) async {
    try {
      // A streamed binary response (`stream_binary_responses: true`), so the
      // whole image is only in memory once it has arrived.
      final chunks = <int>[];
      await for (final chunk in _api.media.getTrackCover(trackId: trackId)) {
        chunks.addAll(chunk);
      }
      return chunks;
    } on DioException catch (error) {
      final failure = mapDioException(error);
      // `no_cover` is an answer, not a failure: render the placeholder and never
      // retry (`API.md` §8). Every other failure is a real one.
      if (failure is ServerFailure && failure.statusCode == 404) return null;
      throw failure;
    }
  }

  @override
  Future<String?> coverTrackOfAlbum(String albumId) async {
    try {
      final page = await _api.library2.listTracks(albumId: albumId, limit: 50);
      for (final track in page.items) {
        if (track.hasCover) return track.id;
      }
      return null;
    } on DioException catch (error) {
      throw mapDioException(error);
    }
  }
}

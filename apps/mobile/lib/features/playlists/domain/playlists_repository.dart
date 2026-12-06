import '../../library/domain/entities.dart';
import '../../library/domain/paged.dart';
import 'playlist_entities.dart';

/// Read/write access to playlists and read-only access to collections.
///
/// Lists are paged by the contract; the repository hides the cursor for the small
/// sets a playlist is (a playlist page is at most 200 items, and the client needs
/// the whole order to reorder it — `PATCH /playlists/{id}/items` takes a full
/// permutation, not a move).
///
/// Every method throws `ApiFailure`. Nothing here invents a playlist, an item or a
/// count: the server is authoritative (ADR-0007).
abstract interface class PlaylistsRepository {
  Future<List<PlaylistSummary>> playlists();

  Future<PlaylistSummary> playlist(String id);

  /// Creates a manual playlist. `name` is not unique in the contract, and this is
  /// the only field the MVP asks for.
  Future<PlaylistSummary> createManual(String name);

  /// Creates a smart playlist. Rules are required by the contract for `isSmart`.
  Future<PlaylistSummary> createSmart({
    required String name,
    required RuleGroup rules,
  });

  Future<PlaylistSummary> rename(String id, String name);

  /// Replaces a smart playlist's rules; membership and `itemCount` change
  /// immediately (`docs/api/API.md` §10, `patchPlaylist`).
  Future<PlaylistSummary> updateRules(String id, RuleGroup rules);

  Future<void> delete(String id);

  /// Every entry in playlist order, following `nextCursor` to the end.
  Future<List<PlaylistEntry>> entries(String id);

  Future<void> addTracks(String id, List<String> trackIds, {int? position});

  Future<void> removeEntry(String id, String itemId);

  /// Sends the complete new order. The contract requires a permutation of the
  /// current item ids, so this is never a partial move.
  Future<void> reorder(String id, List<String> itemIds);

  Future<List<CollectionSummary>> collections();

  Future<Paged<Track>> collectionTracks(String id, {String? cursor});
}

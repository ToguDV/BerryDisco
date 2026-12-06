import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_failure.dart';
import '../../../core/errors/failure_surface.dart';
import '../../library/domain/browse_list.dart';
import '../../library/domain/entities.dart';
import '../../library/domain/paged.dart';
import '../../library/presentation/paged_controller.dart';
import '../data/playlists_api_repository.dart';
import '../domain/playlist_entities.dart';
import '../domain/playlists_repository.dart';

/// Playlists tab: every playlist, manual and smart, as the server lists them.
final playlistsProvider = FutureProvider<List<PlaylistSummary>>(
  (ref) => ref.watch(playlistsRepositoryProvider).playlists(),
);

/// One playlist's metadata, for the detail header and the rules screen.
final playlistDetailProvider = FutureProvider.family<PlaylistSummary, String>(
  (ref, id) => ref.watch(playlistsRepositoryProvider).playlist(id),
);

/// Every entry of one playlist, in playlist order.
///
/// Reordering is optimistic and rolls back, which is `AC-28`: the drag is applied
/// to this list first, one request carries the whole permutation
/// (`PATCH /playlists/{id}/items`), and a failure puts the previous order back and
/// hands the reason to the one failure surface. Nothing is left half-moved.
final class PlaylistEntriesController
    extends AsyncNotifier<List<PlaylistEntry>> {
  PlaylistEntriesController(this.playlistId);

  final String playlistId;

  PlaylistsRepository get _repository => ref.read(playlistsRepositoryProvider);

  @override
  Future<List<PlaylistEntry>> build() => _repository.entries(playlistId);

  /// Applies a drag from [oldIndex] to [newIndex] (`ReorderableListView` gives the
  /// index before the item is removed).
  Future<void> reorder(int oldIndex, int newIndex) async {
    final current = state.value;
    if (current == null) return;
    final target = newIndex > oldIndex ? newIndex - 1 : newIndex;
    if (target == oldIndex || oldIndex < 0 || oldIndex >= current.length) {
      return;
    }
    final next = List<PlaylistEntry>.of(current);
    final moved = next.removeAt(oldIndex);
    next.insert(target.clamp(0, next.length), moved);
    // Positions are the server's ordering field; renumber optimistically so a
    // rebuild during the request renders the order the user just made.
    final renumbered = <PlaylistEntry>[
      for (var index = 0; index < next.length; index++)
        next[index].copyWith(position: index),
    ];
    state = AsyncValue<List<PlaylistEntry>>.data(renumbered);
    try {
      await _repository.reorder(playlistId, <String>[
        for (final entry in renumbered) entry.itemId,
      ]);
      // The server recomputes the timestamps and the count; the order is already
      // right, so only the summary is refreshed, not the list.
      ref.invalidate(playlistDetailProvider(playlistId));
      ref.invalidate(playlistsProvider);
    } on ApiFailure catch (failure) {
      state = AsyncValue<List<PlaylistEntry>>.data(current);
      ref.read(failureSurfaceProvider.notifier).show(failure);
    }
  }

  /// Removes one entry optimistically, restoring it on failure.
  Future<void> remove(String itemId) async {
    final current = state.value;
    if (current == null) return;
    final next = <PlaylistEntry>[
      for (final entry in current)
        if (entry.itemId != itemId) entry,
    ];
    if (next.length == current.length) return;
    state = AsyncValue<List<PlaylistEntry>>.data(next);
    try {
      await _repository.removeEntry(playlistId, itemId);
      ref.invalidate(playlistDetailProvider(playlistId));
      ref.invalidate(playlistsProvider);
    } on ApiFailure catch (failure) {
      state = AsyncValue<List<PlaylistEntry>>.data(current);
      ref.read(failureSurfaceProvider.notifier).show(failure);
    }
  }

  /// Appends tracks. Not optimistic: the server assigns item ids, and inventing
  /// them would break the permutation the reorder sends.
  Future<void> addTracks(List<String> trackIds) async {
    if (trackIds.isEmpty) return;
    try {
      await _repository.addTracks(playlistId, trackIds);
      ref.invalidateSelf();
      ref.invalidate(playlistDetailProvider(playlistId));
      ref.invalidate(playlistsProvider);
      await future;
    } on ApiFailure catch (failure) {
      ref.read(failureSurfaceProvider.notifier).show(failure);
    }
  }

  Future<void> refresh() async {
    ref.invalidateSelf();
    await future;
  }
}

final playlistEntriesProvider =
    AsyncNotifierProvider.family<
      PlaylistEntriesController,
      List<PlaylistEntry>,
      String
    >(PlaylistEntriesController.new);

/// Smart collections: server-seeded and user, read-only in v1.
final collectionsProvider = FutureProvider<List<CollectionSummary>>(
  (ref) => ref.watch(playlistsRepositoryProvider).collections(),
);

/// The evaluated tracks of one collection, paginated like any track list.
final class CollectionTracksController extends PagedController<Track> {
  CollectionTracksController(this.collectionId);

  final String collectionId;

  PlaylistsRepository get _repository => ref.read(playlistsRepositoryProvider);

  @override
  Future<Paged<Track>> fetchFirst() =>
      _repository.collectionTracks(collectionId);

  @override
  Future<Paged<Track>> fetchNext(String cursor) =>
      _repository.collectionTracks(collectionId, cursor: cursor);

  @override
  Object idOf(Track item) => item.id;
}

final collectionTracksProvider =
    AsyncNotifierProvider.family<
      CollectionTracksController,
      BrowseList<Track>,
      String
    >(CollectionTracksController.new);

/// Mutations that are not part of a list's own state machine: create, rename,
/// delete, rules.
///
/// Each one shows its failure on the single failure surface and returns null (or
/// false) instead of throwing, so a screen never needs a `try` around a button
/// tap and cannot invent a second error surface.
final class PlaylistCommands {
  PlaylistCommands(this._ref);

  final Ref _ref;

  PlaylistsRepository get _repository => _ref.read(playlistsRepositoryProvider);

  Future<PlaylistSummary?> createManual(String name) =>
      _run(() => _repository.createManual(name.trim()));

  Future<PlaylistSummary?> createSmart({
    required String name,
    required RuleGroup rules,
  }) => _run(() => _repository.createSmart(name: name.trim(), rules: rules));

  Future<PlaylistSummary?> rename(String id, String name) =>
      _run(() => _repository.rename(id, name.trim()));

  Future<PlaylistSummary?> updateRules(String id, RuleGroup rules) =>
      _run(() => _repository.updateRules(id, rules));

  Future<bool> delete(String id) async {
    try {
      await _repository.delete(id);
      _invalidate(id);
      return true;
    } on ApiFailure catch (failure) {
      _ref.read(failureSurfaceProvider.notifier).show(failure);
      return false;
    }
  }

  Future<PlaylistSummary?> _run(Future<PlaylistSummary> Function() call) async {
    try {
      final playlist = await call();
      _invalidate(playlist.id);
      return playlist;
    } on ApiFailure catch (failure) {
      _ref.read(failureSurfaceProvider.notifier).show(failure);
      return null;
    }
  }

  void _invalidate(String id) {
    _ref.invalidate(playlistsProvider);
    _ref.invalidate(playlistDetailProvider(id));
    _ref.invalidate(playlistEntriesProvider(id));
  }
}

final playlistCommandsProvider = Provider<PlaylistCommands>(
  PlaylistCommands.new,
);

/// Refreshes everything a successful mutation of [id] can change.
Future<void> refreshPlaylist(Ref ref, String id) async {
  ref.invalidate(playlistsProvider);
  ref.invalidate(playlistDetailProvider(id));
  await ref.read(playlistEntriesProvider(id).future);
}

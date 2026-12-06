import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/features/library/domain/entities.dart';
import 'package:berrydisco/features/library/domain/paged.dart';
import 'package:berrydisco/features/playlists/domain/playlist_entities.dart';
import 'package:berrydisco/features/playlists/domain/playlists_repository.dart';

import 'fake_player.dart';

/// A playlist repository with no HTTP in it.
///
/// Counts what a screen asked for, so a test can prove that an invalid rule never
/// became a request (`AC-27`) and that a reorder sent one permutation (`AC-28`).
final class FakePlaylistsRepository implements PlaylistsRepository {
  FakePlaylistsRepository({
    List<PlaylistSummary>? playlists,
    List<PlaylistEntry>? entries,
  }) : _playlists = playlists ?? <PlaylistSummary>[],
       _entries = entries ?? <PlaylistEntry>[];

  final List<PlaylistSummary> _playlists;
  List<PlaylistEntry> _entries;

  /// Every `reorder` payload, in order.
  final List<List<String>> reorderCalls = <List<String>>[];

  /// Every `createSmart` payload, in order.
  final List<RuleGroup> createdSmart = <RuleGroup>[];

  /// Every `updateRules` payload, in order.
  final List<RuleGroup> updatedRules = <RuleGroup>[];

  /// When set, the next `reorder` throws it.
  ApiFailure? reorderFailure;

  /// When set, the next `removeEntry` throws it.
  ApiFailure? removeFailure;

  int entriesCalls = 0;

  @override
  Future<List<PlaylistSummary>> playlists() async => _playlists;

  @override
  Future<PlaylistSummary> playlist(String id) async =>
      _playlists.firstWhere((playlist) => playlist.id == id);

  @override
  Future<PlaylistSummary> createManual(String name) async {
    final playlist = PlaylistSummary(
      id: 'created',
      name: name,
      isSmart: false,
      itemCount: 0,
      durationMs: 0,
      updatedAt: DateTime.utc(2026, 12, 5),
    );
    _playlists.add(playlist);
    return playlist;
  }

  @override
  Future<PlaylistSummary> createSmart({
    required String name,
    required RuleGroup rules,
  }) async {
    createdSmart.add(rules);
    return PlaylistSummary(
      id: 'smart-created',
      name: name,
      isSmart: true,
      itemCount: 7,
      durationMs: 0,
      updatedAt: DateTime.utc(2026, 12, 5),
      rules: rules,
    );
  }

  @override
  Future<PlaylistSummary> rename(String id, String name) async => playlist(id);

  @override
  Future<PlaylistSummary> updateRules(String id, RuleGroup rules) async {
    updatedRules.add(rules);
    return PlaylistSummary(
      id: id,
      name: 'Late night',
      isSmart: true,
      itemCount: 3,
      durationMs: 0,
      updatedAt: DateTime.utc(2026, 12, 5),
      rules: rules,
    );
  }

  @override
  Future<void> delete(String id) async {}

  @override
  Future<List<PlaylistEntry>> entries(String id) async {
    entriesCalls++;
    return _entries;
  }

  @override
  Future<void> addTracks(
    String id,
    List<String> trackIds, {
    int? position,
  }) async {}

  @override
  Future<void> removeEntry(String id, String itemId) async {
    final failure = removeFailure;
    if (failure != null) throw failure;
    _entries = <PlaylistEntry>[
      for (final entry in _entries)
        if (entry.itemId != itemId) entry,
    ];
  }

  @override
  Future<void> reorder(String id, List<String> itemIds) async {
    reorderCalls.add(itemIds);
    final failure = reorderFailure;
    if (failure != null) throw failure;
    final byId = <String, PlaylistEntry>{
      for (final entry in _entries) entry.itemId: entry,
    };
    _entries = <PlaylistEntry>[
      for (var index = 0; index < itemIds.length; index++)
        byId[itemIds[index]]!.copyWith(position: index),
    ];
  }

  @override
  Future<List<CollectionSummary>> collections() async =>
      const <CollectionSummary>[];

  @override
  Future<Paged<Track>> collectionTracks(String id, {String? cursor}) async =>
      Paged<Track>(
        items: <Track>[trackFixture(id: 'collection-1')],
        nextCursor: null,
      );
}

/// An entry fixture: a playlist item pointing at a hydrated track.
PlaylistEntry entryFixture(String suffix, {int position = 0}) => PlaylistEntry(
  itemId: 'item-$suffix',
  trackId: 'track-$suffix',
  position: position,
  track: trackFixture(
    id: 'track-$suffix',
    title: 'Track $suffix',
    durationMs: 60000,
  ),
);

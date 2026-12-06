import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../../api/berry_disco_api.dart'
    hide
        Collection,
        Cursor,
        Playlist,
        PlaylistCreate,
        PlaylistItem,
        PlaylistItemsAdd,
        PlaylistItemsReplace,
        PlaylistPatch,
        SmartRuleList,
        SmartRules,
        Track;
import '../../../api/library/models/cursor.dart';
import '../../../api/playlists/models/playlist.dart' as wire;
import '../../../api/playlists/models/playlist_create.dart';
import '../../../api/playlists/models/playlist_item.dart' as wire;
import '../../../api/playlists/models/playlist_items_add.dart';
import '../../../api/playlists/models/playlist_items_replace.dart';
import '../../../api/playlists/models/playlist_patch.dart';
import '../../../api/playlists/models/smart_rule_list.dart';
import '../../../api/playlists/models/smart_rules.dart';
import '../../../api/collections/models/collection.dart' as wire;
import '../../../core/config/api_config.dart';
import '../../../core/errors/api_failure.dart';
import '../../../core/http/api_providers.dart';
import '../../library/data/library_api_repository.dart';
import '../../library/domain/entities.dart';
import '../../library/domain/paged.dart';
import '../domain/playlist_entities.dart';
import '../domain/playlists_repository.dart';

/// [PlaylistsRepository] over the generated client.
///
/// Contract shapes stay in this file: nothing above `data/` imports `lib/api`, so
/// a contract change is a compile error here and nowhere else (the same rule the
/// library repository follows).
final class PlaylistsApiRepository implements PlaylistsRepository {
  PlaylistsApiRepository(this._api, {String Function()? newId})
    : _newId = newId ?? (() => const Uuid().v7());

  final BerryDiscoApi _api;

  /// `Idempotency-Key` for the two mutating creates. A replayed key returns the
  /// original playlist instead of a duplicate (`docs/api/API.md` §4.4).
  final String Function() _newId;

  @override
  Future<List<PlaylistSummary>> playlists() async {
    final summaries = <PlaylistSummary>[];
    String? cursor;
    do {
      final page = await _guard(
        () => _api.playlists.listPlaylists(
          limit: ApiConfig.browsePageSize,
          cursor: cursor == null ? null : Cursor(cursor),
        ),
      );
      summaries.addAll(page.items.map(_summary));
      cursor = page.nextCursor?.value;
    } while (cursor != null);
    return summaries;
  }

  @override
  Future<PlaylistSummary> playlist(String id) async {
    final playlist = await _guard(
      () => _api.playlists.getPlaylist(playlistId: id),
    );
    return _summary(playlist);
  }

  @override
  Future<PlaylistSummary> createManual(String name) async {
    final playlist = await _guard(
      () => _api.playlists.createPlaylist(
        idempotencyKey: _newId(),
        body: PlaylistCreate(name: name),
      ),
    );
    return _summary(playlist);
  }

  @override
  Future<PlaylistSummary> createSmart({
    required String name,
    required RuleGroup rules,
  }) async {
    final playlist = await _guard(
      () => _api.playlists.createPlaylist(
        idempotencyKey: _newId(),
        body: PlaylistCreate(
          name: name,
          isSmart: true,
          rules: toWireRules(rules),
        ),
      ),
    );
    return _summary(playlist);
  }

  @override
  Future<PlaylistSummary> rename(String id, String name) async {
    final playlist = await _guard(
      () => _api.playlists.patchPlaylist(
        playlistId: id,
        body: PlaylistPatch(name: name),
      ),
    );
    return _summary(playlist);
  }

  @override
  Future<PlaylistSummary> updateRules(String id, RuleGroup rules) async {
    final playlist = await _guard(
      () => _api.playlists.patchPlaylist(
        playlistId: id,
        body: PlaylistPatch(rules: toWireRules(rules)),
      ),
    );
    return _summary(playlist);
  }

  @override
  Future<void> delete(String id) async {
    await _guard(() => _api.playlists.deletePlaylist(playlistId: id));
  }

  @override
  Future<List<PlaylistEntry>> entries(String id) async {
    final entries = <PlaylistEntry>[];
    String? cursor;
    do {
      final page = await _guard(
        () => _api.playlists.listPlaylistItems(
          playlistId: id,
          limit: ApiConfig.tracksPageSize,
          cursor: cursor == null ? null : Cursor(cursor),
        ),
      );
      entries.addAll(page.items.map(_entry));
      cursor = page.nextCursor?.value;
    } while (cursor != null);
    return entries;
  }

  @override
  Future<void> addTracks(
    String id,
    List<String> trackIds, {
    int? position,
  }) async {
    await _guard(
      () => _api.playlists.addPlaylistItems(
        playlistId: id,
        idempotencyKey: _newId(),
        body: PlaylistItemsAdd(trackIds: trackIds, position: position),
      ),
    );
  }

  @override
  Future<void> removeEntry(String id, String itemId) async {
    await _guard(
      () => _api.playlists.removePlaylistItem(playlistId: id, itemId: itemId),
    );
  }

  @override
  Future<void> reorder(String id, List<String> itemIds) async {
    await _guard(
      () => _api.playlists.replacePlaylistItems(
        playlistId: id,
        body: PlaylistItemsReplace(itemIds: itemIds),
      ),
    );
  }

  @override
  Future<List<CollectionSummary>> collections() async {
    final summaries = <CollectionSummary>[];
    String? cursor;
    do {
      final page = await _guard(
        () => _api.collections.listCollections(
          limit: ApiConfig.browsePageSize,
          cursor: cursor == null ? null : Cursor(cursor),
        ),
      );
      summaries.addAll(page.items.map(_collection));
      cursor = page.nextCursor?.value;
    } while (cursor != null);
    return summaries;
  }

  @override
  Future<Paged<Track>> collectionTracks(String id, {String? cursor}) async {
    final page = await _guard(
      () => _api.collections.listCollectionTracks(
        collectionId: id,
        limit: ApiConfig.tracksPageSize,
        cursor: cursor == null ? null : Cursor(cursor),
      ),
    );
    return Paged<Track>(
      items: page.items.map(trackFromWire).toList(growable: false),
      nextCursor: page.nextCursor?.value,
    );
  }

  /// Runs a generated call and normalises every failure into an `ApiFailure`, so
  /// no `DioException` reaches a controller or a widget.
  Future<T> _guard<T>(Future<T> Function() call) async {
    try {
      return await call();
    } on DioException catch (error) {
      throw mapDioException(error);
    }
  }

  PlaylistSummary _summary(wire.Playlist playlist) => PlaylistSummary(
    id: playlist.id,
    name: playlist.name,
    description: playlist.description,
    isSmart: playlist.isSmart,
    itemCount: playlist.itemCount,
    durationMs: playlist.durationMs,
    updatedAt: playlist.updatedAt,
    rules: playlist.rules == null ? null : groupFromWire(playlist.rules!),
  );

  PlaylistEntry _entry(wire.PlaylistItem item) {
    final track = item.track;
    return PlaylistEntry(
      itemId: item.id,
      trackId: item.trackId,
      position: item.position,
      track: track == null ? null : trackFromWire(track),
    );
  }

  CollectionSummary _collection(wire.Collection collection) =>
      CollectionSummary(
        id: collection.id,
        slug: collection.slug,
        name: collection.name,
        trackCount: collection.trackCount,
        isBuiltIn: collection.isBuiltIn,
        rules: groupFromWire(collection.rules),
      );
}

/// Encodes a rule group as the contract's `oneOf`.
///
/// Exactly one of `all`/`any` is emitted, which the schema requires; the empty
/// group is a client-side error the form catches before this runs.
SmartRules toWireRules(RuleGroup group) {
  final list = SmartRuleList(
    group.rules.cast<SmartRule>().toList(growable: false),
  );
  return group.match == RuleMatch.all
      ? SmartRulesObject(all: list)
      : SmartRulesObject2(any: list);
}

/// Decodes either variant of the contract's `oneOf`.
RuleGroup groupFromWire(SmartRules rules) => switch (rules) {
  SmartRulesObject(:final all) => RuleGroup(
    match: RuleMatch.all,
    rules: all.value,
  ),
  SmartRulesObject2(:final any) => RuleGroup(
    match: RuleMatch.any,
    rules: any.value,
  ),
};

/// The playlists data layer. Overridden in tests with a fake repository.
final playlistsRepositoryProvider = Provider<PlaylistsRepository>(
  (ref) => PlaylistsApiRepository(ref.watch(apiProvider)),
);

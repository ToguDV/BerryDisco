import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/core/errors/failure_surface.dart';
import 'package:berrydisco/features/playlists/data/playlists_api_repository.dart';
import 'package:berrydisco/features/playlists/domain/playlist_entities.dart';
import 'package:berrydisco/features/playlists/presentation/playlists_providers.dart';

import '../../support/fake_playlists.dart';

/// `AC-28`: the drag is applied immediately, one request carries the whole
/// permutation, and a failure restores the previous order with a message.
void main() {
  late FakePlaylistsRepository repository;
  late ProviderContainer container;

  const String playlistId = 'p1';

  List<PlaylistEntry> entries() => <PlaylistEntry>[
    entryFixture('a', position: 0),
    entryFixture('b', position: 1),
    entryFixture('c', position: 2),
    entryFixture('d', position: 3),
  ];

  setUp(() {
    repository = FakePlaylistsRepository(
      playlists: <PlaylistSummary>[
        PlaylistSummary(
          id: playlistId,
          name: 'Late night',
          isSmart: false,
          itemCount: 4,
          durationMs: 240000,
          updatedAt: DateTime.utc(2026, 12, 5),
        ),
      ],
      entries: entries(),
    );
    container = ProviderContainer(
      overrides: [playlistsRepositoryProvider.overrideWithValue(repository)],
      retry: (retryCount, error) => null,
    );
    addTearDown(container.dispose);
  });

  Future<List<PlaylistEntry>> loaded() =>
      container.read(playlistEntriesProvider(playlistId).future);

  test('dragging item 3 to position 1 sends one full permutation', () async {
    await loaded();

    // ReorderableListView's onReorderItem already adjusted the target index: the
    // row at 2 lands on 0.
    await container
        .read(playlistEntriesProvider(playlistId).notifier)
        .reorder(2, 0);

    final order = (await loaded()).map((entry) => entry.itemId).toList();
    expect(order, <String>['item-c', 'item-a', 'item-b', 'item-d']);
    expect(repository.reorderCalls, hasLength(1));
    expect(
      repository.reorderCalls.single.toSet(),
      <String>{'item-a', 'item-b', 'item-c', 'item-d'},
      reason: 'the contract requires a permutation: no member added, none lost',
    );
    expect(repository.reorderCalls.single, hasLength(4));
    // Positions stay contiguous from zero, which is what the server writes back.
    expect((await loaded()).map((entry) => entry.position).toList(), <int>[
      0,
      1,
      2,
      3,
    ]);
    expect(container.read(failureSurfaceProvider), isNull);
  });

  test('a rejected reorder rolls back and reports it once', () async {
    await loaded();
    repository.reorderFailure = const NetworkFailure(host: '127.0.0.1');

    await container
        .read(playlistEntriesProvider(playlistId).notifier)
        .reorder(3, 0);

    final order = (await loaded()).map((entry) => entry.itemId).toList();
    expect(order, <String>[
      'item-a',
      'item-b',
      'item-c',
      'item-d',
    ], reason: 'the optimistic order is discarded, not left half-applied');
    // The failure went to the one surface, with the shared copy, and no screen
    // invented a sentence of its own.
    expect(
      container.read(failureSurfaceProvider)?.message,
      'Server unreachable. Retry.',
    );
    expect(repository.reorderCalls.single, hasLength(4));
  });

  test(
    'a removal is optimistic, and a rejected removal puts the row back',
    () async {
      await loaded();
      final controller = container.read(
        playlistEntriesProvider(playlistId).notifier,
      );

      await controller.remove('item-b');
      expect((await loaded()).map((entry) => entry.itemId), <String>[
        'item-a',
        'item-c',
        'item-d',
      ]);

      repository.removeFailure = const ServerFailure(
        statusCode: 404,
        code: null,
      );
      await controller.remove('item-c');
      expect((await loaded()).map((entry) => entry.itemId), <String>[
        'item-a',
        'item-c',
        'item-d',
      ], reason: 'the row came back with the others in their order');
    },
  );
}

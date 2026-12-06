import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../design/tokens.g.dart';
import '../../../design/widgets/berry_empty_state.dart';
import '../../../design/widgets/berry_skeleton.dart';
import '../../../router.dart';
import '../../library/domain/format.dart';
import '../../library/domain/entities.dart';
import '../../library/presentation/widgets/failure_view.dart';
import '../../library/presentation/widgets/track_row.dart';
import '../../player/presentation/player_providers.dart';
import '../domain/playlist_entities.dart';
import 'playlists_providers.dart';
import 'widgets/playlist_prompts.dart';
import 'widgets/playlist_row.dart';
import 'widgets/smart_rules_summary.dart';

/// Which half of the Playlists tab is on screen. Ephemeral UI state.
enum PlaylistsSection { playlists, collections }

final class PlaylistsSectionController extends Notifier<PlaylistsSection> {
  @override
  PlaylistsSection build() => PlaylistsSection.playlists;

  void select(PlaylistsSection section) => state = section;
}

final playlistsSectionProvider =
    NotifierProvider<PlaylistsSectionController, PlaylistsSection>(
      PlaylistsSectionController.new,
    );

/// Playlists tab: the owner's playlists and the server's smart collections
/// (`DESIGN.md` §3.2).
///
/// Two lists in one tab because they answer the same question — "what can I press
/// play on" — and because v1 exposes no collection mutation: the collections half
/// is read-only and says so by offering no actions.
class PlaylistsScreen extends ConsumerWidget {
  const PlaylistsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final section = ref.watch(playlistsSectionProvider);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Playlists'),
        actions: [
          IconButton(
            onPressed: () => showCreatePlaylistSheet(context, ref),
            icon: const Icon(Icons.add),
            tooltip: 'New playlist',
          ),
        ],
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _SectionChips(selected: section),
          Expanded(
            child: switch (section) {
              PlaylistsSection.playlists => const _PlaylistsView(),
              PlaylistsSection.collections => const _CollectionsView(),
            },
          ),
        ],
      ),
    );
  }
}

class _SectionChips extends ConsumerWidget {
  const _SectionChips({required this.selected});

  final PlaylistsSection selected;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return SizedBox(
      height: BerrySize.touchTargetMin,
      child: Row(
        children: [
          for (final section in PlaylistsSection.values)
            Padding(
              padding: const EdgeInsets.only(
                left: BerryLayout.mobileScreenGutter,
              ),
              child: ChoiceChip(
                label: Text(switch (section) {
                  PlaylistsSection.playlists => 'Playlists',
                  PlaylistsSection.collections => 'Collections',
                }),
                selected: section == selected,
                onSelected: (_) =>
                    ref.read(playlistsSectionProvider.notifier).select(section),
                backgroundColor: BerryColor.surfaceDefault,
                selectedColor: BerryColor.surfaceSelected,
                labelStyle: BerryTypography.labelMd.copyWith(
                  color: section == selected
                      ? BerryColor.textPrimary
                      : BerryColor.textSecondary,
                ),
                side: const BorderSide(color: BerryColor.borderSubtle),
                shape: const StadiumBorder(),
                showCheckmark: false,
              ),
            ),
        ],
      ),
    );
  }
}

class _PlaylistsView extends ConsumerWidget {
  const _PlaylistsView();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final playlists = ref.watch(playlistsProvider);
    return playlists.when(
      loading: () => const BerrySkeletonRows(),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.invalidate(playlistsProvider),
      ),
      data: (items) {
        if (items.isEmpty) {
          return BerryEmptyState(
            icon: Icons.queue_music_outlined,
            label: 'No playlists yet',
            action: FilledButton(
              onPressed: () => showCreatePlaylistSheet(context, ref),
              child: const Text('New playlist'),
            ),
          );
        }
        return RefreshIndicator(
          onRefresh: () async => ref.invalidate(playlistsProvider),
          color: BerryColor.accentBerry500,
          backgroundColor: BerryColor.surfaceRaised,
          child: ListView.builder(
            itemCount: items.length,
            itemBuilder: (context, index) {
              final playlist = items[index];
              return PlaylistRow(
                playlist: playlist,
                onTap: () => context.push(Routes.playlist(playlist.id)),
              );
            },
          ),
        );
      },
    );
  }
}

class _CollectionsView extends ConsumerWidget {
  const _CollectionsView();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final collections = ref.watch(collectionsProvider);
    return collections.when(
      loading: () => const BerrySkeletonRows(),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.invalidate(collectionsProvider),
      ),
      data: (items) {
        if (items.isEmpty) {
          return const BerryEmptyState(
            icon: Icons.rule,
            label: 'No collections',
          );
        }
        return RefreshIndicator(
          onRefresh: () async => ref.invalidate(collectionsProvider),
          color: BerryColor.accentBerry500,
          backgroundColor: BerryColor.surfaceRaised,
          child: ListView.builder(
            itemCount: items.length,
            itemBuilder: (context, index) {
              final collection = items[index];
              return _CollectionRow(
                collection: collection,
                onTap: () => context.push(Routes.collection(collection.id)),
              );
            },
          ),
        );
      },
    );
  }
}

class _CollectionRow extends StatelessWidget {
  const _CollectionRow({required this.collection, required this.onTap});

  final CollectionSummary collection;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: SizedBox(
        height: BerryLayout.mobileRowHeight,
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: BerryLayout.mobileScreenGutter,
          ),
          child: Row(
            children: [
              const Icon(
                Icons.rule,
                size: BerrySize.iconMd,
                color: BerryColor.textTertiary,
              ),
              const SizedBox(width: BerrySpace.s3),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      collection.name,
                      style: BerryTypography.titleSm,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: BerrySpace.px),
                    Row(
                      children: [
                        Text(
                          formatCount(collection.trackCount),
                          style: BerryTypography.numericMd.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                        ),
                        const SizedBox(width: BerrySpace.s1),
                        Text(
                          collection.trackCount == 1 ? 'track' : 'tracks',
                          style: BerryTypography.bodySm.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const Icon(
                Icons.chevron_right,
                size: BerrySize.iconMd,
                color: BerryColor.textTertiary,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Collection detail: the rules that produced it, then the tracks the server
/// evaluated. Read-only: v1 has no collection mutation route.
class CollectionDetailScreen extends ConsumerWidget {
  const CollectionDetailScreen({required this.collectionId, super.key});

  final String collectionId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final collections = ref.watch(collectionsProvider);
    final summary = _find(collections.value, collectionId);
    return Scaffold(
      appBar: AppBar(title: Text(summary?.name ?? 'Collection')),
      body: ListView(
        children: [
          if (summary != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                BerryLayout.mobileScreenGutter,
                BerrySpace.s2,
                BerryLayout.mobileScreenGutter,
                BerrySpace.s3,
              ),
              child: SmartRulesSummary(group: summary.rules),
            ),
          _CollectionTracks(collectionId: collectionId, label: summary?.name),
        ],
      ),
    );
  }
}

class _CollectionTracks extends ConsumerWidget {
  const _CollectionTracks({required this.collectionId, required this.label});

  final String collectionId;
  final String? label;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = collectionTracksProvider(collectionId);
    final list = ref.watch(provider);
    return list.when(
      loading: () => const BerrySkeletonRows(),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.read(provider.notifier).refresh(),
      ),
      data: (data) {
        if (data.isEmpty) {
          return const BerryEmptyState(
            icon: Icons.rule,
            label: 'Nothing matches',
          );
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final track in data.items)
              TrackRow(
                track: track,
                onTap: () => ref
                    .read(playerControllerProvider.notifier)
                    .playQueue(
                      List<Track>.of(data.items),
                      startIndex: data.items.indexOf(track),
                      context: label,
                    ),
              ),
            ListFooter(
              loadingMore: data.loadingMore,
              hasMore: data.hasMore,
              failure: data.loadMoreFailure,
              onLoadMore: () => ref.read(provider.notifier).loadMore(),
            ),
          ],
        );
      },
    );
  }
}

/// The collection with [id], or null when the list has not loaded it yet.
CollectionSummary? _find(List<CollectionSummary>? collections, String id) {
  if (collections == null) return null;
  for (final collection in collections) {
    if (collection.id == id) return collection;
  }
  return null;
}

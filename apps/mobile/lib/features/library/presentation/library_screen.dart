import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/config/api_config.dart';
import '../../../design/tokens.g.dart';
import '../../../design/widgets/berry_empty_state.dart';
import '../../../design/widgets/berry_skeleton.dart';
import '../../player/presentation/player_providers.dart';
import '../../upload/presentation/upload_sheet.dart';
import '../domain/entities.dart';
import '../domain/queries.dart';
import 'library_providers.dart';
import 'widgets/album_card.dart';
import 'widgets/artist_row.dart';
import 'widgets/failure_view.dart';
import 'widgets/genre_row.dart';
import 'widgets/track_row.dart';

/// The four browsable entities, as the chips row at the top of the library tab.
enum LibrarySection { tracks, albums, artists, genres }

/// Which chip is selected. Ephemeral UI state, so it lives in Riverpod and not
/// in the query cache.
final class LibrarySectionController extends Notifier<LibrarySection> {
  @override
  LibrarySection build() => LibrarySection.tracks;

  void select(LibrarySection section) => state = section;
}

final librarySectionProvider =
    NotifierProvider<LibrarySectionController, LibrarySection>(
      LibrarySectionController.new,
    );

/// Requests the next page when the user is close to the end of the loaded rows.
bool onScrollNearEnd(ScrollNotification notification, VoidCallback loadMore) {
  if (notification.metrics.extentAfter < ApiConfig.paginationPrefetchPixels) {
    loadMore();
  }
  return false;
}

/// Library tab: chips + one list per entity. Screens 3–7 of the inventory.
class LibraryScreen extends ConsumerWidget {
  const LibraryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final section = ref.watch(librarySectionProvider);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Library'),
        actions: [
          // Upload lives here, not in a FAB: the tab's primary action is
          // browsing, and the sheet is one tap from it (DESIGN.md §5.4).
          IconButton(
            onPressed: () => showUploadSheet(context),
            icon: const Icon(Icons.upload_file),
            tooltip: 'Upload',
          ),
        ],
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _SectionChips(selected: section),
          Expanded(
            child: switch (section) {
              LibrarySection.tracks => const _TracksView(),
              LibrarySection.albums => const _AlbumsView(),
              LibrarySection.artists => const _ArtistsView(),
              LibrarySection.genres => const _GenresView(),
            },
          ),
        ],
      ),
    );
  }
}

class _SectionChips extends ConsumerWidget {
  const _SectionChips({required this.selected});

  final LibrarySection selected;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return SizedBox(
      height: BerrySize.touchTargetMin,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(
          horizontal: BerryLayout.mobileScreenGutter,
        ),
        children: [
          for (final section in LibrarySection.values)
            Padding(
              padding: const EdgeInsets.only(right: BerrySpace.s2),
              child: ChoiceChip(
                label: Text(switch (section) {
                  LibrarySection.tracks => 'Tracks',
                  LibrarySection.albums => 'Albums',
                  LibrarySection.artists => 'Artists',
                  LibrarySection.genres => 'Genres',
                }),
                selected: section == selected,
                onSelected: (_) =>
                    ref.read(librarySectionProvider.notifier).select(section),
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

/// Tracks: the default home of the library tab.
class _TracksView extends ConsumerWidget {
  const _TracksView();

  static const TrackQuery _query = TrackQuery();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = trackListProvider(_query);
    final list = ref.watch(provider);
    return list.when(
      loading: () => const BerrySkeletonRows(),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.read(provider.notifier).refresh(),
      ),
      data: (data) {
        if (data.isEmpty) {
          return BerryEmptyState(
            icon: Icons.library_music_outlined,
            label: 'Library empty',
            action: FilledButton(
              onPressed: () => showUploadSheet(context),
              child: const Text('Upload'),
            ),
          );
        }
        return RefreshIndicator(
          onRefresh: () => ref.read(provider.notifier).refresh(),
          color: BerryColor.accentBerry500,
          backgroundColor: BerryColor.surfaceRaised,
          child: NotificationListener<ScrollNotification>(
            onNotification: (notification) => onScrollNearEnd(
              notification,
              () => ref.read(provider.notifier).loadMore(),
            ),
            child: ListView.builder(
              itemCount: data.items.length + 1,
              itemBuilder: (context, index) {
                if (index == data.items.length) {
                  return ListFooter(
                    loadingMore: data.loadingMore,
                    hasMore: data.hasMore,
                    failure: data.loadMoreFailure,
                    onLoadMore: () => ref.read(provider.notifier).loadMore(),
                  );
                }
                final track = data.items[index];
                return TrackRow(
                  track: track,
                  onTap: () => context.push('/library/tracks/${track.id}'),
                  onPlay: () => ref
                      .read(playerControllerProvider.notifier)
                      .playQueue(
                        List<Track>.of(data.items),
                        startIndex: index,
                        context: 'your library',
                      ),
                );
              },
            ),
          ),
        );
      },
    );
  }
}

class _AlbumsView extends ConsumerWidget {
  const _AlbumsView();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(albumListProvider);
    return list.when(
      loading: () => const BerrySkeletonRows(),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.read(albumListProvider.notifier).refresh(),
      ),
      data: (data) {
        if (data.isEmpty) {
          return const BerryEmptyState(
            icon: Icons.album_outlined,
            label: 'No albums yet',
          );
        }
        return RefreshIndicator(
          onRefresh: () => ref.read(albumListProvider.notifier).refresh(),
          color: BerryColor.accentBerry500,
          backgroundColor: BerryColor.surfaceRaised,
          child: NotificationListener<ScrollNotification>(
            onNotification: (notification) => onScrollNearEnd(
              notification,
              () => ref.read(albumListProvider.notifier).loadMore(),
            ),
            child: GridView.builder(
              padding: const EdgeInsets.all(BerryLayout.mobileScreenGutter),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 2,
                mainAxisExtent: AlbumCard.extent,
                crossAxisSpacing: BerrySpace.s3,
                mainAxisSpacing: BerrySpace.s4,
              ),
              itemCount: data.items.length + 1,
              itemBuilder: (context, index) {
                if (index == data.items.length) {
                  return ListFooter(
                    loadingMore: data.loadingMore,
                    hasMore: data.hasMore,
                    failure: data.loadMoreFailure,
                    onLoadMore: () =>
                        ref.read(albumListProvider.notifier).loadMore(),
                  );
                }
                final album = data.items[index];
                return AlbumCard(
                  album: album,
                  onTap: () => context.push('/library/albums/${album.id}'),
                );
              },
            ),
          ),
        );
      },
    );
  }
}

class _ArtistsView extends ConsumerWidget {
  const _ArtistsView();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(artistListProvider);
    return list.when(
      loading: () => const BerrySkeletonRows(),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.read(artistListProvider.notifier).refresh(),
      ),
      data: (data) {
        if (data.isEmpty) {
          return const BerryEmptyState(
            icon: Icons.person_outline,
            label: 'No artists yet',
          );
        }
        return RefreshIndicator(
          onRefresh: () => ref.read(artistListProvider.notifier).refresh(),
          color: BerryColor.accentBerry500,
          backgroundColor: BerryColor.surfaceRaised,
          child: NotificationListener<ScrollNotification>(
            onNotification: (notification) => onScrollNearEnd(
              notification,
              () => ref.read(artistListProvider.notifier).loadMore(),
            ),
            child: ListView.builder(
              itemCount: data.items.length + 1,
              itemBuilder: (context, index) {
                if (index == data.items.length) {
                  return ListFooter(
                    loadingMore: data.loadingMore,
                    hasMore: data.hasMore,
                    failure: data.loadMoreFailure,
                    onLoadMore: () =>
                        ref.read(artistListProvider.notifier).loadMore(),
                  );
                }
                final artist = data.items[index];
                return ArtistRow(
                  artist: artist,
                  onTap: () => context.push('/library/artists/${artist.id}'),
                );
              },
            ),
          ),
        );
      },
    );
  }
}

class _GenresView extends ConsumerWidget {
  const _GenresView();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(genreListProvider);
    return list.when(
      loading: () => const BerrySkeletonRows(),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.read(genreListProvider.notifier).refresh(),
      ),
      data: (data) {
        if (data.isEmpty) {
          return const BerryEmptyState(
            icon: Icons.category_outlined,
            label: 'No genres yet',
          );
        }
        return RefreshIndicator(
          onRefresh: () => ref.read(genreListProvider.notifier).refresh(),
          color: BerryColor.accentBerry500,
          backgroundColor: BerryColor.surfaceRaised,
          child: NotificationListener<ScrollNotification>(
            onNotification: (notification) => onScrollNearEnd(
              notification,
              () => ref.read(genreListProvider.notifier).loadMore(),
            ),
            child: ListView.builder(
              itemCount: data.items.length + 1,
              itemBuilder: (context, index) {
                if (index == data.items.length) {
                  return ListFooter(
                    loadingMore: data.loadingMore,
                    hasMore: data.hasMore,
                    failure: data.loadMoreFailure,
                    onLoadMore: () =>
                        ref.read(genreListProvider.notifier).loadMore(),
                  );
                }
                final genre = data.items[index];
                return GenreRow(
                  genre: genre,
                  onTap: () => context.push('/library/genres/${genre.id}'),
                );
              },
            ),
          ),
        );
      },
    );
  }
}

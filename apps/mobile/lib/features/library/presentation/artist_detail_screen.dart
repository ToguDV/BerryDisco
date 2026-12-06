import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../design/tokens.g.dart';
import '../../../design/widgets/berry_empty_state.dart';
import '../../../design/widgets/berry_skeleton.dart';
import '../../../design/widgets/section_header.dart';
import '../domain/format.dart';
import '../domain/entities.dart';
import '../domain/queries.dart';
import '../../player/presentation/player_providers.dart';
import 'library_providers.dart';
import 'widgets/album_card.dart';
import 'widgets/failure_view.dart';
import 'widgets/track_row.dart';

/// Artist detail: counted header, the artist's albums, then its tracks.
class ArtistDetailScreen extends ConsumerWidget {
  const ArtistDetailScreen({required this.artistId, super.key});

  final String artistId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final artist = ref.watch(artistDetailProvider(artistId));
    return Scaffold(
      appBar: AppBar(title: Text(artist.value?.name ?? 'Artist')),
      body: artist.when(
        loading: () => const BerrySkeletonRows(),
        error: (error, _) => FailureView(
          error: error,
          onRetry: () => ref.invalidate(artistDetailProvider(artistId)),
        ),
        data: (artist) => ListView(
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: BerryLayout.mobileScreenGutter,
                vertical: BerrySpace.s4,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(artist.name, style: BerryTypography.titleLg),
                  const SizedBox(height: BerrySpace.px),
                  Text(
                    '${formatCount(artist.albumCount)} albums · '
                    '${formatCount(artist.trackCount)} tracks',
                    style: BerryTypography.numericMd.copyWith(
                      color: BerryColor.textTertiary,
                    ),
                  ),
                ],
              ),
            ),
            const SectionHeader('Albums'),
            _ArtistAlbums(artistId: artistId),
            const SectionHeader('Tracks'),
            _ArtistTracks(artistId: artistId),
          ],
        ),
      ),
    );
  }
}

class _ArtistAlbums extends ConsumerWidget {
  const _ArtistAlbums({required this.artistId});

  final String artistId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = artistAlbumsProvider(artistId);
    final list = ref.watch(provider);
    return list.when(
      loading: () => const BerrySkeletonRows(count: 4),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.read(provider.notifier).refresh(),
      ),
      data: (data) {
        if (data.isEmpty) {
          return const Padding(
            padding: EdgeInsets.all(BerryLayout.mobileScreenGutter),
            child: BerryEmptyState(
              icon: Icons.album_outlined,
              label: 'No albums under this artist',
            ),
          );
        }
        return SizedBox(
          height: AlbumCard.extent,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(
              horizontal: BerryLayout.mobileScreenGutter,
            ),
            itemCount: data.items.length,
            separatorBuilder: (context, index) =>
                const SizedBox(width: BerrySpace.s3),
            itemBuilder: (context, index) {
              final album = data.items[index];
              return SizedBox(
                width: BerrySize.artworkCard,
                child: AlbumCard(
                  album: album,
                  onTap: () => context.push('/library/albums/${album.id}'),
                ),
              );
            },
          ),
        );
      },
    );
  }
}

class _ArtistTracks extends ConsumerWidget {
  const _ArtistTracks({required this.artistId});

  final String artistId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = trackListProvider(TrackQuery.artist(artistId));
    final list = ref.watch(provider);
    return list.when(
      loading: () => const BerrySkeletonRows(count: 8),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.read(provider.notifier).refresh(),
      ),
      data: (data) {
        if (data.isEmpty) {
          return const Padding(
            padding: EdgeInsets.all(BerryLayout.mobileScreenGutter),
            child: BerryEmptyState(
              icon: Icons.library_music_outlined,
              label: 'No tracks',
            ),
          );
        }
        return Column(
          children: [
            for (final track in data.items)
              TrackRow(
                track: track,
                onTap: () => context.push('/library/tracks/${track.id}'),
                onPlay: () => ref
                    .read(playerControllerProvider.notifier)
                    .playQueue(
                      List<Track>.of(data.items),
                      startIndex: data.items.indexOf(track),
                      context: track.artistLine,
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

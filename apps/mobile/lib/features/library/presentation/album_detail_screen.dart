import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/media/cover_reference.dart';
import '../../../design/tokens.g.dart';
import '../../../design/widgets/artwork_monogram.dart';
import '../../../design/widgets/berry_cover.dart';
import '../../../design/widgets/berry_empty_state.dart';
import '../../../design/widgets/berry_skeleton.dart';
import '../../../design/widgets/section_header.dart';
import '../domain/entities.dart';
import '../domain/format.dart';
import '../domain/ordering.dart';
import '../domain/queries.dart';
import '../../player/presentation/player_providers.dart';
import 'library_providers.dart';
import 'widgets/failure_view.dart';
import 'widgets/track_row.dart';

/// Album detail: header, then the album's tracks in disc/track order.
///
/// `GET /albums/{id}` does not embed tracks and the v1 sort vocabulary has no
/// disc/track field, so the client orders them (contract, `GET /albums/{albumId}`).
class AlbumDetailScreen extends ConsumerWidget {
  const AlbumDetailScreen({required this.albumId, super.key});

  final String albumId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final album = ref.watch(albumDetailProvider(albumId));
    return Scaffold(
      appBar: AppBar(title: Text(album.value?.title ?? 'Album')),
      body: album.when(
        loading: () => const BerrySkeletonRows(),
        error: (error, _) => FailureView(
          error: error,
          onRetry: () => ref.invalidate(albumDetailProvider(albumId)),
        ),
        data: (album) => ListView(
          children: [
            _AlbumHeader(album: album),
            const SectionHeader('Tracks'),
            _AlbumTracks(albumId: album.id),
          ],
        ),
      ),
    );
  }
}

class _AlbumHeader extends StatelessWidget {
  const _AlbumHeader({required this.album});

  final Album album;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: BerryLayout.mobileScreenGutter,
        vertical: BerrySpace.s4,
      ),
      child: Column(
        children: [
          if (album.hasCover)
            BerryCover(
              reference: CoverReference.album(album.id),
              label: album.title,
              size: BerrySize.artworkDetail,
              radius: BerryRadius.md,
            )
          else
            ArtworkMonogram(label: album.title, size: BerrySize.artworkDetail),
          const SizedBox(height: BerrySpace.s3),
          Text(
            album.title,
            style: BerryTypography.titleLg,
            textAlign: TextAlign.center,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          const SizedBox(height: BerrySpace.px),
          Text(
            [
              album.albumArtistName,
              if (album.year != null) '${album.year}',
              '${formatCount(album.trackCount)} tracks',
              formatDurationMs(album.durationMs),
            ].join(' · '),
            style: BerryTypography.numericMd.copyWith(
              color: BerryColor.textTertiary,
            ),
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }
}

class _AlbumTracks extends ConsumerWidget {
  const _AlbumTracks({required this.albumId});

  final String albumId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = trackListProvider(TrackQuery.album(albumId));
    final list = ref.watch(provider);
    return list.when(
      loading: () => const BerrySkeletonRows(count: 8),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.read(provider.notifier).refresh(),
      ),
      data: (data) {
        if (data.isEmpty) {
          return const BerryEmptyState(
            icon: Icons.album_outlined,
            label: 'No tracks',
          );
        }
        final tracks = orderAlbumTracks(data.items);
        return Column(
          children: [
            for (final track in tracks)
              TrackRow(
                track: track,
                showArtwork: false,
                onTap: () => context.push('/library/tracks/${track.id}'),
                onPlay: () => ref
                    .read(playerControllerProvider.notifier)
                    .playQueue(
                      List<Track>.of(tracks),
                      startIndex: tracks.indexOf(track),
                      context: track.albumTitle,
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

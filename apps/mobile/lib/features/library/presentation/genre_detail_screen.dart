import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../design/tokens.g.dart';
import '../../../design/widgets/berry_empty_state.dart';
import '../../../design/widgets/berry_skeleton.dart';
import '../domain/format.dart';
import '../domain/entities.dart';
import '../domain/queries.dart';
import '../../player/presentation/player_providers.dart';
import 'library_providers.dart';
import 'widgets/failure_view.dart';
import 'widgets/track_row.dart';

/// Genre detail. The contract has no `GET /genres/{id}`, so the header comes from
/// the genre list the user tapped through and the tracks from the track filter.
class GenreDetailScreen extends ConsumerWidget {
  const GenreDetailScreen({required this.genreId, this.genreName, super.key});

  final String genreId;

  /// Passed by the list for the title; the server is still the source of the
  /// tracks. Null when the screen was opened from a deep link.
  final String? genreName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = trackListProvider(TrackQuery.genre(genreId));
    final list = ref.watch(provider);
    return Scaffold(
      appBar: AppBar(title: Text(genreName ?? 'Genre')),
      body: list.when(
        loading: () => const BerrySkeletonRows(),
        error: (error, _) => FailureView(
          error: error,
          onRetry: () => ref.read(provider.notifier).refresh(),
        ),
        data: (data) {
          if (data.isEmpty) {
            return const BerryEmptyState(
              icon: Icons.library_music_outlined,
              label: 'No tracks',
            );
          }
          return RefreshIndicator(
            onRefresh: () => ref.read(provider.notifier).refresh(),
            color: BerryColor.accentBerry500,
            backgroundColor: BerryColor.surfaceRaised,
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
                        startIndex: data.items.indexOf(track),
                        context: genreName,
                      ),
                );
              },
            ),
          );
        },
      ),
    );
  }
}

/// Track detail: file-level facts, not a "quality: high" summary
/// (DESIGN.md P1, anti-pattern 12).
class TrackDetailScreen extends ConsumerWidget {
  const TrackDetailScreen({required this.trackId, super.key});

  final String trackId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final track = ref.watch(trackDetailProvider(trackId));
    return Scaffold(
      appBar: AppBar(title: const Text('Track')),
      body: track.when(
        loading: () => const BerrySkeletonRows(count: 8),
        error: (error, _) => FailureView(
          error: error,
          onRetry: () => ref.invalidate(trackDetailProvider(trackId)),
        ),
        data: (track) => ListView(
          padding: const EdgeInsets.symmetric(vertical: BerrySpace.s4),
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: BerryLayout.mobileScreenGutter,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(track.title, style: BerryTypography.titleLg),
                  const SizedBox(height: BerrySpace.px),
                  Text(
                    '${track.artistLine} · ${formatDurationMs(track.durationMs)}',
                    style: BerryTypography.numericMd.copyWith(
                      color: BerryColor.textTertiary,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: BerrySpace.s4),
            _FactRow(label: 'Album', value: track.albumTitle),
            _FactRow(label: 'Album artist', value: track.albumArtistName),
            if (track.genreName != null)
              _FactRow(label: 'Genre', value: track.genreName!),
            if (track.year != null)
              _FactRow(label: 'Year', value: '${track.year}'),
            _FactRow(label: 'Codec', value: track.codec),
            _FactRow(label: 'Container', value: track.container),
            _FactRow(
              label: 'Bitrate',
              value: track.lossless
                  ? 'Lossless'
                  : formatBitrate(track.bitrateKbps),
            ),
            _FactRow(
              label: 'Sample rate',
              value: formatSampleRate(track.sampleRateHz),
            ),
            _FactRow(label: 'Channels', value: '${track.channels}'),
            _FactRow(label: 'Size', value: formatBytes(track.fileSizeBytes)),
            _FactRow(label: 'Plays', value: formatCount(track.playCount)),
            if (track.lastPlayedAt != null)
              _FactRow(
                label: 'Last played',
                value: formatDate(track.lastPlayedAt!),
              ),
            _FactRow(label: 'Added', value: formatDate(track.addedAt)),
          ],
        ),
      ),
    );
  }
}

class _FactRow extends StatelessWidget {
  const _FactRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: BerryLayout.mobileScreenGutter,
        vertical: BerrySpace.s2,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: BerrySpace.s20,
            child: Text(
              label,
              style: BerryTypography.bodySm.copyWith(
                color: BerryColor.textTertiary,
              ),
            ),
          ),
          Expanded(child: Text(value, style: BerryTypography.numericMd)),
        ],
      ),
    );
  }
}

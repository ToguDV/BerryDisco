import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/media/cover_reference.dart';
import '../../../design/tokens.g.dart';
import '../../../design/widgets/berry_cover.dart';
import '../../library/domain/entities.dart';
import '../domain/player_state.dart';
import '../presentation/player_providers.dart';

/// The 64 dp transport above the tab bar (`DESIGN.md` §3.2, screen 12/14).
///
/// It renders only when the queue has a track, so nothing is reserved for a
/// player that is not playing. Tapping the left half opens Now playing; the
/// play/pause control is the only button, because there is nothing else a 64 dp
/// row can hold honestly.
class MiniPlayer extends ConsumerWidget {
  const MiniPlayer({required this.onOpen, super.key});

  /// Opens the full-screen player.
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(playerControllerProvider);
    final track = state.current;
    if (track == null) return const SizedBox.shrink();
    final controller = ref.read(playerControllerProvider.notifier);
    return Container(
      height: BerryLayout.mobileMiniPlayerHeight,
      decoration: const BoxDecoration(
        color: BerryColor.surfaceRaised,
        border: Border(
          top: BorderSide(
            color: BerryColor.borderSubtle,
            width: BerryBorderWidth.hairline,
          ),
        ),
      ),
      child: Row(
        children: [
          Expanded(
            child: InkWell(
              onTap: onOpen,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: BerrySpace.s4),
                child: Row(
                  children: [
                    _MiniArtwork(track: track),
                    const SizedBox(width: BerrySpace.s3),
                    Expanded(
                      child: _MiniLabels(track: track, state: state),
                    ),
                  ],
                ),
              ),
            ),
          ),
          _TransportButton(
            icon: state.isPlaying ? Icons.pause : Icons.play_arrow,
            label: state.isPlaying ? 'Pause' : 'Play',
            onPressed: state.hasFailed
                ? () => controller.retry()
                : () => controller.toggle(),
          ),
          const SizedBox(width: BerrySpace.s2),
        ],
      ),
    );
  }
}

class _MiniArtwork extends StatelessWidget {
  const _MiniArtwork({required this.track});

  final Track track;

  @override
  Widget build(BuildContext context) {
    if (!track.hasCover) {
      return const SizedBox(
        width: BerrySize.artworkThumb,
        height: BerrySize.artworkThumb,
      );
    }
    return BerryCover(
      reference: CoverReference.track(track.id),
      label: track.albumTitle,
      size: BerrySize.artworkThumb,
    );
  }
}

class _MiniLabels extends StatelessWidget {
  const _MiniLabels({required this.track, required this.state});

  final Track track;
  final PlayerState state;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          track.title,
          style: BerryTypography.titleSm,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        const SizedBox(height: BerrySpace.px),
        Text(
          state.hasFailed ? (state.failureMessage ?? '') : track.artistLine,
          style: BerryTypography.bodySm.copyWith(
            color: state.hasFailed
                ? BerryColor.semanticDanger
                : BerryColor.textTertiary,
          ),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ],
    );
  }
}

/// 48 dp target, icon only, with an accessible name (`DESIGN.md` R2).
class _TransportButton extends StatelessWidget {
  const _TransportButton({
    required this.icon,
    required this.label,
    required this.onPressed,
  });

  final IconData icon;
  final String label;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      onPressed: onPressed,
      icon: Icon(icon),
      iconSize: BerrySize.iconLg,
      color: BerryColor.textPrimary,
      tooltip: label,
      constraints: const BoxConstraints(
        minWidth: BerrySize.touchTargetMin,
        minHeight: BerrySize.touchTargetMin,
      ),
    );
  }
}

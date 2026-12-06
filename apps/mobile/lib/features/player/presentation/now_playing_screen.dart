import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/media/cover_reference.dart';
import '../../../design/tokens.g.dart';
import '../../../design/widgets/artwork_monogram.dart';
import '../../../design/widgets/berry_cover.dart';
import '../../../design/widgets/berry_error_banner.dart';
import '../../library/domain/entities.dart';
import '../../library/domain/format.dart';
import '../domain/player_state.dart';
import 'player_providers.dart';

/// Full-screen transport (`DESIGN.md` §4 screen 14).
///
/// Three things: the artwork, the seek, the three buttons. Shuffle and repeat are
/// rendered disabled because they are M3 (`DESIGN.md` §5.6): their slots stay so
/// enabling them later does not reflow the transport.
class NowPlayingScreen extends ConsumerWidget {
  const NowPlayingScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(playerControllerProvider);
    final controller = ref.read(playerControllerProvider.notifier);
    final track = state.current;
    return Scaffold(
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.keyboard_arrow_down),
          tooltip: 'Close',
          onPressed: () => Navigator.of(context).maybePop(),
        ),
      ),
      body: track == null
          ? const SizedBox.shrink()
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (state.hasFailed)
                  BerryErrorBanner(
                    message:
                        state.failureMessage ?? 'Could not play this file.',
                    onRetry: () => controller.retry(),
                  ),
                Expanded(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.symmetric(
                      horizontal: BerrySpace.s6,
                      vertical: BerrySpace.s4,
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        // The artwork is the drag surface: a vertical drag on a
                        // scrollable body would be claimed by the scroll view, and
                        // a gesture that only sometimes collapses is worse than one
                        // that is where the design says it is (`DESIGN.md` §6.2).
                        Center(
                          child: GestureDetector(
                            onVerticalDragEnd: (details) {
                              if ((details.primaryVelocity ?? 0) > 0) {
                                Navigator.of(context).maybePop();
                              }
                            },
                            child: _Artwork(track: track),
                          ),
                        ),
                        const SizedBox(height: BerrySpace.s6),
                        Text(
                          track.title,
                          style: BerryTypography.titleLg,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                        const SizedBox(height: BerrySpace.s1),
                        Text(
                          '${track.artistLine} · ${track.albumTitle}',
                          style: BerryTypography.bodySm.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        if (state.context != null) ...[
                          const SizedBox(height: BerrySpace.s1),
                          Text(
                            'Playing from ${state.context}',
                            style: BerryTypography.bodySm.copyWith(
                              color: BerryColor.textTertiary,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                        const SizedBox(height: BerrySpace.s6),
                        _Seek(
                          state: state,
                          onSeek: (position) => controller.seek(position),
                        ),
                        if (state.isLoading)
                          const Padding(
                            padding: EdgeInsets.only(top: BerrySpace.s2),
                            child: LinearProgressIndicator(
                              minHeight: BerryBorderWidth.focus,
                              color: BerryComponent.playerProgressFill,
                              backgroundColor:
                                  BerryComponent.playerProgressTrack,
                            ),
                          ),
                        const SizedBox(height: BerrySpace.s4),
                        _Transport(
                          state: state,
                          onPrevious: () => controller.previous(),
                          onPlayPause: () => controller.toggle(),
                          onNext: () => controller.next(),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
    );
  }
}

class _Artwork extends StatelessWidget {
  const _Artwork({required this.track});

  final Track track;

  @override
  Widget build(BuildContext context) {
    const size = BerrySize.artworkDetail;
    if (!track.hasCover) {
      return ArtworkMonogram(
        label: track.albumTitle,
        size: size,
        radius: BerryRadius.md,
      );
    }
    return BerryCover(
      reference: CoverReference.track(track.id),
      label: track.albumTitle,
      size: size,
      radius: BerryRadius.md,
    );
  }
}

/// Seek bar plus the two times, both in `numeric-md` and never the proportional
/// stack (`DESIGN.md` §7).
class _Seek extends StatefulWidget {
  const _Seek({required this.state, required this.onSeek});

  final PlayerState state;
  final ValueChanged<Duration> onSeek;

  @override
  State<_Seek> createState() => _SeekState();
}

class _SeekState extends State<_Seek> {
  /// While the finger is down the thumb follows it and the request waits, so a
  /// scrub is one seek instead of one per pixel (`DESIGN.md` §6.2).
  double? _dragging;

  @override
  Widget build(BuildContext context) {
    final duration = widget.state.durationMs;
    final position = _dragging ?? widget.state.positionMs.toDouble();
    final max = duration <= 0 ? 1.0 : duration.toDouble();
    final value = position.clamp(0.0, max);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SliderTheme(
          data: SliderTheme.of(context).copyWith(
            trackHeight: BerryBorderWidth.focus,
            activeTrackColor: BerryComponent.playerProgressFill,
            inactiveTrackColor: BerryComponent.playerProgressTrack,
            thumbColor: BerryColor.accentBerry400,
            overlayColor: BerryColor.accentBerry500,
            thumbShape: const RoundSliderThumbShape(
              enabledThumbRadius: BerrySpace.s2,
            ),
            overlayShape: const RoundSliderOverlayShape(
              overlayRadius: BerrySpace.s4,
            ),
          ),
          child: Slider(
            value: value,
            max: max,
            semanticFormatterCallback: (value) =>
                formatDurationMs(value.round()),
            onChanged: duration <= 0
                ? null
                : (next) => setState(() => _dragging = next),
            onChangeEnd: duration <= 0
                ? null
                : (next) {
                    setState(() => _dragging = null);
                    widget.onSeek(Duration(milliseconds: next.round()));
                  },
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: BerrySpace.s2),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                formatDurationMs(value.round()),
                style: BerryTypography.numericMd.copyWith(
                  color: BerryColor.textTertiary,
                ),
              ),
              Text(
                formatDurationMs(duration),
                style: BerryTypography.numericMd.copyWith(
                  color: BerryColor.textTertiary,
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _Transport extends StatelessWidget {
  const _Transport({
    required this.state,
    required this.onPrevious,
    required this.onPlayPause,
    required this.onNext,
  });

  final PlayerState state;
  final VoidCallback onPrevious;
  final VoidCallback onPlayPause;
  final VoidCallback onNext;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceEvenly,
      children: [
        // M3 modes, rendered disabled so the row does not reflow when they land.
        const _DisabledMode(icon: Icons.shuffle, label: 'Shuffle'),
        IconButton(
          onPressed: onPrevious,
          icon: const Icon(Icons.skip_previous),
          iconSize: BerrySize.iconXl,
          color: BerryColor.textPrimary,
          tooltip: 'Previous',
          constraints: const BoxConstraints(
            minWidth: BerrySize.touchTargetMin,
            minHeight: BerrySize.touchTargetMin,
          ),
        ),
        IconButton.filled(
          onPressed: onPlayPause,
          icon: Icon(state.isPlaying ? Icons.pause : Icons.play_arrow),
          iconSize: BerrySize.iconXl,
          style: IconButton.styleFrom(
            backgroundColor: BerryComponent.buttonPrimaryBg,
            foregroundColor: BerryComponent.buttonPrimaryText,
            minimumSize: const Size(BerrySize.controlXl, BerrySize.controlXl),
          ),
          tooltip: state.isPlaying ? 'Pause' : 'Play',
        ),
        IconButton(
          onPressed: onNext,
          icon: const Icon(Icons.skip_next),
          iconSize: BerrySize.iconXl,
          color: BerryColor.textPrimary,
          tooltip: 'Next',
          constraints: const BoxConstraints(
            minWidth: BerrySize.touchTargetMin,
            minHeight: BerrySize.touchTargetMin,
          ),
        ),
        const _DisabledMode(icon: Icons.repeat, label: 'Repeat'),
      ],
    );
  }
}

/// A control that exists for layout parity and is explicitly not available in the
/// MVP: disabled colour, no tooltip sentence, semantics name only (`DESIGN.md` §5.6).
class _DisabledMode extends StatelessWidget {
  const _DisabledMode({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: label,
      enabled: false,
      button: true,
      child: Icon(
        icon,
        size: BerrySize.iconLg,
        color: BerryColor.textDisabled.withValues(alpha: BerryOpacity.disabled),
      ),
    );
  }
}

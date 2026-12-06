import 'package:material_ui/material_ui.dart';

import '../../../../core/media/cover_reference.dart';
import '../../../../design/tokens.g.dart';
import '../../../../design/widgets/artwork_monogram.dart';
import '../../../../design/widgets/berry_cover.dart';
import '../../domain/entities.dart';
import '../../domain/format.dart';

/// One track in a list: artwork, title and a single data secondary line.
///
/// No badge, no format chip, no helper text (DESIGN.md R1, R5). The tap target is
/// the whole 64 dp row, and the tap opens the track; the trailing control is the
/// one action a list of tracks needs everywhere it appears — play from here.
class TrackRow extends StatelessWidget {
  const TrackRow({
    required this.track,
    required this.onTap,
    this.onPlay,
    this.showArtwork = true,
    super.key,
  });

  final Track track;

  /// Opens the track's detail.
  final VoidCallback onTap;

  /// Plays the row's list starting here. Null keeps the detail chevron.
  final VoidCallback? onPlay;

  /// Detail screens repeat the row without artwork for the album's own tracks.
  final bool showArtwork;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: SizedBox(
        height: BerryLayout.mobileRowHeight,
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: BerryLayout.mobileScreenGutter,
            vertical: BerrySpace.s1,
          ),
          child: Row(
            children: [
              if (showArtwork) ...[
                // `hasCover` is the server's answer, so a track without artwork
                // never costs a request: it keeps the monogram from the start
                // (`API.md` §8: render a placeholder, never retry).
                if (track.hasCover)
                  BerryCover(
                    reference: CoverReference.track(track.id),
                    label: track.albumTitle,
                    size: BerrySize.artworkRow,
                  )
                else
                  ArtworkMonogram(
                    label: track.albumTitle,
                    size: BerrySize.artworkRow,
                  ),
                const SizedBox(width: BerrySpace.s3),
              ],
              Expanded(
                child: Column(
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
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            track.artistLine,
                            style: BerryTypography.bodySm.copyWith(
                              color: BerryColor.textTertiary,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        Text(
                          ' · ',
                          style: BerryTypography.bodySm.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                        ),
                        Text(
                          formatDurationMs(track.durationMs),
                          style: BerryTypography.numericMd.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              if (onPlay == null)
                const Icon(
                  Icons.chevron_right,
                  size: BerrySize.iconMd,
                  color: BerryColor.textTertiary,
                )
              else
                IconButton(
                  onPressed: onPlay,
                  icon: const Icon(Icons.play_arrow),
                  iconSize: BerrySize.iconMd,
                  color: BerryColor.textSecondary,
                  tooltip: 'Play',
                  constraints: const BoxConstraints(
                    minWidth: BerrySize.touchTargetMin,
                    minHeight: BerrySize.touchTargetMin,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

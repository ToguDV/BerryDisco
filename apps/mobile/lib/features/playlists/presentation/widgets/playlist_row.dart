import 'package:material_ui/material_ui.dart';

import '../../../../design/tokens.g.dart';
import '../../../library/domain/format.dart';
import '../../domain/playlist_entities.dart';

/// One playlist in the Playlists tab: name plus the two numbers a playlist has.
///
/// The smart/manual distinction is a leading glyph, not a text badge
/// (`DESIGN.md` R2, R4); the secondary line is data only (`DESIGN.md` R1).
class PlaylistRow extends StatelessWidget {
  const PlaylistRow({required this.playlist, required this.onTap, super.key});

  final PlaylistSummary playlist;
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
              Icon(
                playlist.isSmart ? Icons.rule : Icons.queue_music,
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
                      playlist.name,
                      style: BerryTypography.titleSm,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: BerrySpace.px),
                    Row(
                      children: [
                        Text(
                          formatCount(playlist.itemCount),
                          style: BerryTypography.numericMd.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                        ),
                        const SizedBox(width: BerrySpace.s1),
                        Text(
                          playlist.itemCount == 1 ? 'track' : 'tracks',
                          style: BerryTypography.bodySm.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                        ),
                        Text(
                          ' · ',
                          style: BerryTypography.bodySm.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                        ),
                        Text(
                          formatDurationMs(playlist.durationMs),
                          style: BerryTypography.numericMd.copyWith(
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

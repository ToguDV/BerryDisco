import 'package:material_ui/material_ui.dart';

import '../../../../design/tokens.g.dart';
import '../../../../design/widgets/artwork_monogram.dart';
import '../../domain/entities.dart';
import '../../domain/format.dart';

/// Artist row: name plus one line of counts, both data.
class ArtistRow extends StatelessWidget {
  const ArtistRow({required this.artist, required this.onTap, super.key});

  final Artist artist;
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
            vertical: BerrySpace.s1,
          ),
          child: Row(
            children: [
              ArtworkMonogram(
                label: artist.name,
                size: BerrySize.artworkRow,
                radius: BerryRadius.pill,
              ),
              const SizedBox(width: BerrySpace.s3),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      artist.name,
                      style: BerryTypography.titleSm,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: BerrySpace.px),
                    Text(
                      '${formatCount(artist.albumCount)} albums · '
                      '${formatCount(artist.trackCount)} tracks',
                      style: BerryTypography.numericMd.copyWith(
                        color: BerryColor.textTertiary,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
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

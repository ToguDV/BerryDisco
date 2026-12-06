import 'package:material_ui/material_ui.dart';

import '../../../../core/media/cover_reference.dart';
import '../../../../design/tokens.g.dart';
import '../../../../design/widgets/artwork_monogram.dart';
import '../../../../design/widgets/berry_cover.dart';
import '../../domain/entities.dart';

/// Album cell: flat monogram artwork and two lines of data.
class AlbumCard extends StatelessWidget {
  const AlbumCard({required this.album, required this.onTap, super.key});

  final Album album;
  final VoidCallback onTap;

  /// Height of one grid cell: artwork plus the two text lines under it.
  static const double extent = BerrySize.artworkCard + BerrySpace.s12;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (album.hasCover)
            BerryCover(
              reference: CoverReference.album(album.id),
              label: album.title,
              size: BerrySize.artworkCard,
            )
          else
            ArtworkMonogram(label: album.title, size: BerrySize.artworkCard),
          const SizedBox(height: BerrySpace.s2),
          Text(
            album.title,
            style: BerryTypography.titleSm,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          const SizedBox(height: BerrySpace.px),
          Text(
            album.year == null
                ? album.albumArtistName
                : '${album.albumArtistName} · ${album.year}',
            style: BerryTypography.bodySm.copyWith(
              color: BerryColor.textTertiary,
            ),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }
}

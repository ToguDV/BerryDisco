import 'package:material_ui/material_ui.dart';

import '../../../../design/tokens.g.dart';
import '../../domain/entities.dart';
import '../../domain/format.dart';

/// Genre row: canonical name plus a track count. The slug is the normalisation
/// key, not something a user reads.
class GenreRow extends StatelessWidget {
  const GenreRow({required this.genre, required this.onTap, super.key});

  final Genre genre;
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
              Expanded(
                child: Text(
                  genre.name,
                  style: BerryTypography.titleSm,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              Text(
                '${formatCount(genre.trackCount)} tracks',
                style: BerryTypography.numericMd.copyWith(
                  color: BerryColor.textTertiary,
                ),
              ),
              const SizedBox(width: BerrySpace.s2),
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

import { Pressable, StyleSheet, View } from 'react-native';

import { useCover } from '@/core/media/cover';
import { BerryText, Cover, PlayButton, Skeleton } from '@/design/components';
import { theme } from '@/design/theme';
import { t } from '@/i18n';
import type { Album } from '../../domain/entities';

const titleLine = theme.type.titleSm.lineHeight ?? theme.type.titleSm.fontSize ?? 0;
const secondaryLine = theme.type.bodySm.lineHeight ?? theme.type.bodySm.fontSize ?? 0;

/**
 * The card's width: half the viewport minus the gutters and one grid gap, capped at the design
 * system's 200 dp maximum. The 168 dp floor is the design width, but a narrower viewport wins:
 * a card that cannot fit its column is an overflow, not a card (the Flutter grid overflowed
 * here at 360 dp).
 */
export function albumCardWidth(windowWidth: number): number {
  if (!Number.isFinite(windowWidth) || windowWidth <= 0) return theme.size.artwork.card;
  const column = Math.floor(
    (windowWidth - theme.layout.mobile.screenGutter * 2 - theme.space[4]) / 2,
  );
  return Math.max(
    theme.size.touchTargetMin,
    Math.min(theme.size.artwork.card + theme.space[8], column),
  );
}

/** A card's height, from tokens: artwork, one gap, the title lines, the artist line. */
export function albumCardHeight(artworkSize: number, titleLines: 1 | 2 = 2): number {
  return (
    artworkSize +
    theme.space[2] +
    titleLine * titleLines +
    theme.space.px +
    secondaryLine
  );
}

function AlbumArtwork({ album, size }: { album: Album; size: number }) {
  const uri = useCover({ kind: 'album', id: album.id, hasCover: album.hasCover });
  return <Cover uri={uri} seed={album.title} size={size} radius={theme.radius.md} />;
}

export type AlbumCardProps = {
  album: Album;
  /** Column width; the artwork is square and scales with it. */
  artworkSize: number;
  titleLines?: 1 | 2;
  onOpen: () => void;
  onPlay: () => void;
  testID?: string;
};

/** Album cell: square artwork with a play affordance, title, artist · year. */
export function AlbumCard({
  album,
  artworkSize,
  titleLines = 2,
  onOpen,
  onPlay,
  testID,
}: AlbumCardProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={album.title}
      onPress={onOpen}
      style={({ pressed }) => [
        styles.card,
        { width: artworkSize, height: albumCardHeight(artworkSize, titleLines) },
        pressed && styles.pressed,
      ]}
    >
      <View style={{ width: artworkSize, height: artworkSize }}>
        <AlbumArtwork album={album} size={artworkSize} />
        {/* 48 dp touch-target floor, inset 12 dp from the artwork's bottom-right corner (DESIGN_SYSTEM §7.6), and
            its own target so pressing play never opens the album. */}
        <PlayButton label={t('common.play')} size="md" onPress={onPlay} style={styles.play} />
      </View>
      <BerryText variant="titleSm" numberOfLines={titleLines} style={styles.title}>
        {album.title}
      </BerryText>
      <BerryText variant="bodySm" tone="tertiary" numberOfLines={1} style={styles.meta}>
        {album.year === null
          ? album.albumArtistName
          : t('library.row.albumLine', { artist: album.albumArtistName, year: album.year })}
      </BerryText>
    </Pressable>
  );
}

export type AlbumGridSkeletonProps = { artworkSize: number; count?: number };

/**
 * Card-shaped skeleton for the album grid: the design system's rule is "mirror the real
 * layout", so the placeholder is an artwork block plus two text runs, never a list row.
 */
export function AlbumGridSkeleton({ artworkSize, count = 6 }: AlbumGridSkeletonProps) {
  const height = albumCardHeight(artworkSize);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={t('common.loading')}
      style={styles.skeleton}
    >
      {Array.from({ length: Math.ceil(count / 2) }, (_, row) => (
        <View key={row} style={styles.skeletonRow}>
          {Array.from({ length: 2 }, (_, column) => {
            const index = row * 2 + column;
            if (index >= count) return <View key={column} style={{ width: artworkSize }} />;
            return (
              <View key={column} style={{ width: artworkSize, height }}>
                <Skeleton
                  width={artworkSize}
                  height={artworkSize}
                  radius={theme.radius.md}
                />
                <Skeleton width={Math.round(artworkSize * 0.7)} height={titleLine} style={styles.skeletonTitle} />
                <Skeleton width={Math.round(artworkSize * 0.45)} height={secondaryLine} />
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'visible' },
  pressed: { opacity: theme.opacity.muted },
  play: { position: 'absolute', right: theme.space[3], bottom: theme.space[3] },
  title: { marginTop: theme.space[2] },
  meta: { marginTop: theme.space.px },
  skeleton: {
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingTop: theme.space[2],
    gap: theme.space[6],
  },
  skeletonRow: { flexDirection: 'row', gap: theme.space[4] },
  skeletonTitle: { marginTop: theme.space[2], marginBottom: theme.space[1] },
  railSkeleton: {
    flexDirection: 'row',
    gap: theme.space[3],
    paddingHorizontal: theme.layout.mobile.screenGutter,
  },
});

export type AlbumRailSkeletonProps = { count?: number };

/** The artist rail's placeholder: card-shaped, 168 wide, laid out horizontally. */
export function AlbumRailSkeleton({ count = 2 }: AlbumRailSkeletonProps) {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={t('common.loading')}
      style={styles.railSkeleton}
    >
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={{ width: theme.size.artwork.card }}>
          <Skeleton
            width={theme.size.artwork.card}
            height={theme.size.artwork.card}
            radius={theme.radius.md}
          />
          <Skeleton
            width={theme.size.artwork.card - theme.space[12]}
            height={titleLine}
            style={styles.skeletonTitle}
          />
          <Skeleton width={theme.space[12] * 2} height={secondaryLine} />
        </View>
      ))}
    </View>
  );
}

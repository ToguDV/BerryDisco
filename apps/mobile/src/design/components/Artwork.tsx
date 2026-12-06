import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';

const PALETTE = [
  theme.color.artwork[1],
  theme.color.artwork[2],
  theme.color.artwork[3],
  theme.color.artwork[4],
  theme.color.artwork[5],
  theme.color.artwork[6],
] as const;

/** Deterministic palette index: the same album is the same flat colour everywhere. */
export function artworkColor(seed: string): string {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  }
  return PALETTE[Math.abs(hash) % PALETTE.length] ?? theme.color.artwork[1];
}

/** First letter of the first non-empty word, or `?`. */
export function monogramOf(seed: string | null | undefined): string {
  if (!seed) return '?';
  const word = seed.trim().split(/\s+/).find(Boolean);
  return word ? (word[0] ?? '?').toUpperCase() : '?';
}

export type ArtworkMonogramProps = {
  seed: string | null | undefined;
  size: number;
  radius?: number;
  /** Artists are round; albums, tracks and playlists are not. */
  round?: boolean;
};

/** A flat `color.artwork.*` square with one letter. No gradients, no tinting. */
export function ArtworkMonogram({ seed, size, radius = theme.radius.sm, round = false }: ArtworkMonogramProps) {
  const label = monogramOf(seed);
  return (
    <View
      accessible={false}
      style={[
        styles.monogram,
        {
          width: size,
          height: size,
          borderRadius: round ? size / 2 : radius,
          backgroundColor: artworkColor(seed ?? ''),
        },
      ]}
    >
      <BerryText
        variant="titleMd"
        style={{ fontSize: Math.round(size * 0.4), lineHeight: Math.round(size * 0.48) }}
      >
        {label}
      </BerryText>
    </View>
  );
}

export type CoverProps = {
  /** Data URI or file URI produced by the cover repository, or `undefined` while it loads. */
  uri?: string | undefined;
  seed: string | null | undefined;
  size: number;
  radius?: number;
  round?: boolean;
  /** For the screenshot harness: forces the loaded state without a network round trip. */
  testID?: string;
};

/**
 * Real artwork when the repository has bytes, the monogram otherwise. The image is never
 * tinted, blurred or overlaid, and a missing cover is not an error state (DESIGN_SYSTEM §10).
 */
export function Cover({ uri, seed, size, radius = theme.radius.sm, round = false, testID }: CoverProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);
  if (!uri || failed) {
    return <ArtworkMonogram seed={seed} size={size} radius={radius} round={round} />;
  }
  return (
    <Image
      testID={testID}
      source={{ uri }}
      onError={() => setFailed(true)}
      accessibilityIgnoresInvertColors
      style={{
        width: size,
        height: size,
        borderRadius: round ? size / 2 : radius,
        backgroundColor: theme.color.surface.raised,
      }}
    />
  );
}

const styles = StyleSheet.create({
  monogram: { alignItems: 'center', justifyContent: 'center' },
});

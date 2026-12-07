import { useRef, useState } from 'react';
import { PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';

export type SeekWaveformProps = {
  positionMs: number;
  durationMs: number;
  onSeek: (positionMs: number) => void;
  /** No track or no duration: the control is inert but still drawn. */
  disabled?: boolean;
  testID?: string;
};

const BAR_COUNT = 48;

/** Deterministic decorative envelope; real peaks are M4. Never Math.random at render. */
function barHeight(index: number): number {
  const wave = Math.sin(index * 0.7) * 0.5 + Math.sin(index * 0.23 + 1.3) * 0.5;
  return 0.18 + Math.abs(wave) * 0.82;
}

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/**
 * The waveform seek: decorative bars inside a 44 dp hit area, with the times carrying the
 * data. Bars are `aria-hidden`; the control exposes a range so keyboard and screen readers can
 * seek without touching the drawing (DESIGN_SYSTEM §7.8).
 */
export function SeekWaveform({ positionMs, durationMs, onSeek, disabled = false, testID }: SeekWaveformProps) {
  const [, setWidth] = useState(0);
  const widthRef = useRef(0);
  const seekRef = useRef(onSeek);
  seekRef.current = onSeek;
  const durationRef = useRef(durationMs);
  durationRef.current = durationMs;
  const enabled = !disabled && durationMs > 0;
  // The PanResponder is created once, so its predicates must read the current value: a player that
  // mounts before the duration arrives (NowPlaying starts at 0) would otherwise stay inert.
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => enabledRef.current,
      onMoveShouldSetPanResponder: () => enabledRef.current,
      onPanResponderGrant: (event) => {
        if (widthRef.current <= 0 || durationRef.current <= 0) return;
        seekRef.current(Math.round((event.nativeEvent.locationX / widthRef.current) * durationRef.current));
      },
      onPanResponderMove: (event) => {
        if (widthRef.current <= 0 || durationRef.current <= 0) return;
        seekRef.current(Math.round((event.nativeEvent.locationX / widthRef.current) * durationRef.current));
      },
    }),
  ).current;

  const progress = durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;
  const played = Math.round(progress * BAR_COUNT);

  const onLayout = (event: LayoutChangeEvent) => {
    widthRef.current = event.nativeEvent.layout.width;
    setWidth(event.nativeEvent.layout.width);
  };

  return (
    <View style={styles.wrap} testID={testID}>
      <View
        {...pan.panHandlers}
        onLayout={onLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Seek"
        accessibilityState={{ disabled: !enabled }}
        accessibilityValue={{
          min: 0,
          max: Math.max(1, Math.round(durationMs / 1000)),
          now: Math.round(positionMs / 1000),
          text: `${formatTime(positionMs)} of ${formatTime(durationMs)}`,
        }}
        style={styles.hit}
        aria-hidden={false}
      >
        {Array.from({ length: BAR_COUNT }, (_, index) => (
          <View
            key={index}
            aria-hidden
            style={[
              styles.bar,
              {
                height: Math.max(
                  theme.component.player.waveformBarMinHeight,
                  barHeight(index) * theme.component.player.waveformBarMaxHeight,
                ),
                backgroundColor:
                  index < played
                    ? theme.component.player.waveformPlayed
                    : theme.color.accent.teal[500],
                opacity: index < played ? 1 : theme.opacity.inactive,
              },
            ]}
          />
        ))}
      </View>
      <View style={styles.times}>
        <BerryText variant="numericMd" tone="tertiary">
          {formatTime(positionMs)}
        </BerryText>
        <BerryText variant="numericMd" tone="tertiary">
          {`-${formatTime(Math.max(0, durationMs - positionMs))}`}
        </BerryText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%' },
  hit: {
    height: theme.size.control.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.half,
    width: '100%',
  },
  // The bar *width* token is the design's 3 dp at its narrowest; `flex` lets the same 48 bars
  // spread across a 390 dp screen instead of ending a third of the way along it.
  bar: {
    flex: 1,
    minWidth: theme.component.player.waveformBarMinWidth,
    maxWidth: theme.component.player.waveformBarMaxWidth,
    borderRadius: theme.radius.pill,
  },
  times: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: theme.space[1],
  },
});

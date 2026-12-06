import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { theme } from '../theme';

export type ProgressBarProps = {
  /** 0..1. Omit for the indeterminate state used while a request is in flight. */
  value?: number;
  tone?: 'playback' | 'upload' | 'success' | 'danger';
  height?: number;
  /** Indeterminate needs a colour; a finished bar does not loop. */
  label?: string;
};

const fill = {
  playback: theme.component.player.progressFill,
  upload: theme.component.upload.progressFill,
  success: theme.component.upload.progressSuccess,
  danger: theme.component.upload.progressError,
} as const;

/**
 * Track `border.strong`, fill by role. The indeterminate state is a 35 % violet fill travelling
 * once per `motion.duration.base` — never a gradient, never a loop on an idle screen
 * (DESIGN_SYSTEM §7.8).
 */
export function ProgressBar({ value, tone = 'upload', height = 4, label }: ProgressBarProps) {
  const travel = useRef(new Animated.Value(0)).current;
  const indeterminate = value === undefined;

  useEffect(() => {
    if (!indeterminate) return;
    const loop = Animated.loop(
      Animated.timing(travel, {
        toValue: 1,
        duration: theme.motion.duration.base,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [indeterminate, travel]);

  const clamped = Math.min(1, Math.max(0, value ?? 0));

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={indeterminate ? { text: 'Processing' } : { min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={[styles.track, { height, borderRadius: height / 2 }]}
    >
      {indeterminate ? (
        <Animated.View
          style={[
            styles.fill,
            {
              width: '35%',
              backgroundColor: fill[tone],
              transform: [
                {
                  translateX: travel.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-120, 320],
                  }),
                },
              ],
            },
          ]}
        />
      ) : (
        <View style={[styles.fill, { width: `${clamped * 100}%`, backgroundColor: fill[tone] }]} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    width: '100%',
    overflow: 'hidden',
    backgroundColor: theme.component.player.progressTrack,
  },
  fill: { height: '100%' },
});

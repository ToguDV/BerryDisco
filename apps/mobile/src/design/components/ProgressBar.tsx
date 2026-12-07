import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { theme } from '../theme';

export type ProgressBarProps = {
  /** 0..1. Omit for the indeterminate state used while a request is in flight. */
  value?: number;
  tone?: 'playback' | 'upload' | 'success' | 'danger';
  /** Indeterminate needs a colour; a finished bar does not loop. */
  label?: string;
  testID?: string;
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
 *
 * The track height is `component.progress.track-height` (4 dp) for every caller. It is not a
 * prop: the one time a caller passed `borderWidth.focus` the bar shipped at half the height
 * DESIGN_SYSTEM §7.8 requires, which is also what §1.3 forbids (a component borrowing another
 * component's token).
 */
export function ProgressBar({ value, tone = 'upload', label, testID }: ProgressBarProps) {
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
      testID={testID}
      accessibilityValue={indeterminate ? { text: 'Processing' } : { min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={styles.track}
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
  // 4 dp track with pill ends (DESIGN_SYSTEM §7.8); the height has one source, the token.
  track: {
    width: '100%',
    height: theme.component.progress.trackHeight,
    borderRadius: theme.radius.pill,
    overflow: 'hidden',
    backgroundColor: theme.component.player.progressTrack,
  },
  fill: { height: '100%' },
});

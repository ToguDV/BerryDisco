import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { useCover } from '@/core/media/cover';
import { BerryText, Cover, IconButton } from '@/design/components';
import { theme } from '@/design/theme';
import { artistLine } from '@/features/library/domain/entities';
import { t } from '@/i18n';
import { playerSelectors } from '../domain/playerState';
import { usePlayback } from './playback';

/**
 * The 64 dp transport above the tab bar (`DESIGN.md` §3.2, screen 14).
 *
 * It renders only when the queue has a track, so nothing is reserved for a player that is not
 * playing. The left region opens Now playing; the play/pause control is the only button, because
 * there is nothing else a 64 dp row can hold honestly. The 2 dp rule along the bottom edge is the
 * progress, not a decoration.
 */
export function MiniPlayer() {
  const router = useRouter();
  const state = usePlayback((store) => store.state);
  const track = playerSelectors.current(state);
  const cover = useCover(
    track ? { kind: 'track', id: track.id, hasCover: track.hasCover } : null,
  );
  if (!track) return null;

  const failed = playerSelectors.hasFailed(state);
  const playing = playerSelectors.isPlaying(state);
  // The verbs come from the store, which is created once per process: reading them here cannot
  // restart the machine, and a handler does not need a subscription.
  const open = () => router.push('/player');
  const control = () => {
    const store = usePlayback.getState();
    return failed ? store.retry() : store.toggle();
  };

  return (
    <View testID="mini-player" style={styles.bar}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('player.openPlayer')}
        onPress={open}
        style={({ pressed }) => [styles.open, pressed && styles.pressed]}
      >
        <Cover uri={cover} seed={track.albumTitle} size={theme.size.artwork.thumb} />
        <View style={styles.labels}>
          <BerryText variant="titleSm" numberOfLines={1}>
            {track.title}
          </BerryText>
          {failed ? (
            <BerryText variant="bodySm" tone="danger" numberOfLines={1}>
              {state.failureMessage ?? t('player.playFailed')}
            </BerryText>
          ) : (
            <BerryText variant="bodySm" tone="tertiary" numberOfLines={1}>
              {artistLine(track)}
            </BerryText>
          )}
        </View>
      </Pressable>
      <IconButton
        icon={failed ? 'refresh-cw' : playing ? 'pause' : 'play'}
        label={failed ? t('common.retry') : playing ? t('common.pause') : t('common.play')}
        size="lg"
        onPress={() => void control()}
      />
      <View style={styles.track} aria-hidden>
        <View
          style={[styles.fill, { width: `${playerSelectors.progress(state) * 100}%` }]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: theme.layout.mobile.miniPlayerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: theme.space[2],
    backgroundColor: theme.color.surface.raised,
    borderTopWidth: theme.borderWidth.hairline,
    borderTopColor: theme.color.border.subtle,
  },
  open: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[3],
    paddingLeft: theme.layout.mobile.screenGutter,
    paddingRight: theme.space[3],
    height: '100%',
  },
  pressed: { backgroundColor: theme.color.surface.overlay },
  labels: { flex: 1, minWidth: 0, gap: theme.space.px },
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: theme.component.progress.trackHeight,
    backgroundColor: theme.component.player.progressTrack,
  },
  fill: { height: '100%', backgroundColor: theme.component.player.progressFill },
});

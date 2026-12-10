import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import {
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';

import { useCover } from '@/core/media/cover';
import {
  AppBar,
  BerryText,
  Button,
  Cover,
  EmptyState,
  ErrorBanner,
  Icon,
  ProgressBar,
  Screen,
  SeekWaveform,
  formatTime,
  icons,
  type IconName,
} from '@/design/components';
import { theme } from '@/design/theme';
import { artistLine, type Track } from '@/features/library/domain/entities';
import { t } from '@/i18n';
import type { RepeatMode } from '../domain/playOrder';
import { playerSelectors } from '../domain/playerState';
import { usePlayback } from './playback';

/**
 * The Now playing geometry cap from `DESIGN.md` §9.2: `min(width − 2 gutters, 360)`. It is a
 * layout maximum the token set does not carry, so it is named here rather than written inline.
 */
const ARTWORK_MAX = 360;

type Panel = 'queue' | 'lyrics';

/**
 * Full-screen transport (`DESIGN.md` §4 screen 14).
 *
 * Three things: the artwork, the seek, the transport. Shuffle and repeat are rendered disabled
 * because they are M3 (§5.6): their slots stay so enabling them later does not reflow the
 * transport. The artwork is the drag surface — a vertical drag there collapses the screen, and a
 * downward drag only settles when the finger has actually travelled, so a tap on the art is not a
 * collapse.
 */
export function NowPlaying() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const state = usePlayback((store) => store.state);
  const track = playerSelectors.current(state);
  const cover = useCover(
    track ? { kind: 'track', id: track.id, hasCover: track.hasCover } : null,
  );
  const [panel, setPanel] = useState<Panel>('queue');

  const collapse = () => router.back();
  // The responder is created once; the ref keeps the handler pointed at the current navigation.
  const collapseRef = useRef(collapse);
  collapseRef.current = collapse;
  const drag = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) => gesture.dy > 0,
      onPanResponderRelease: (_event, gesture) => {
        if (gesture.dy > theme.size.touchTargetMin && gesture.vy > 0) collapseRef.current();
      },
    }),
  ).current;

  if (!track) {
    return (
      <Screen edges={['top', 'bottom']}>
        <AppBar
          title={state.context ?? ''}
          titleVariant="eyebrow"
          centerTitle
          leading={{ icon: icons['chevron-down'], label: t('common.close'), onPress: collapse }}
        />
        <EmptyState icon="music" title={t('player.nothingPlaying')} />
      </Screen>
    );
  }

  const failed = playerSelectors.hasFailed(state);
  const playing = playerSelectors.isPlaying(state);
  const loading = playerSelectors.isLoading(state);
  const artworkSize = Math.min(width - theme.layout.mobile.screenGutter * 2, ARTWORK_MAX);
  // One store, one machine: reading the verbs here cannot restart playback.
  const store = usePlayback.getState();

  return (
    <Screen edges={['top', 'bottom']}>
      <AppBar
        title={state.context ?? ''}
        titleVariant="eyebrow"
        centerTitle
        leading={{ icon: icons['chevron-down'], label: t('common.close'), onPress: collapse }}
      />
      {failed ? (
        <ErrorBanner
          message={state.failureMessage ?? t('player.playFailed')}
          onRetry={() => void store.retry()}
        />
      ) : null}
      <ScrollView
        style={styles.top}
        contentContainerStyle={styles.topContent}
        showsVerticalScrollIndicator={false}
      >
        <View {...drag.panHandlers} style={styles.artwork} testID="now-playing-artwork">
          <Cover uri={cover} seed={track.albumTitle} size={artworkSize} radius={theme.radius.lg} />
        </View>
        <BerryText variant="titleLg" numberOfLines={2} style={styles.title} testID="now-playing-title">
          {track.title}
        </BerryText>
        <BerryText variant="numericMd" tone="tertiary" numberOfLines={1} style={styles.meta}>
          {`${artistLine(track)} · ${track.albumTitle}`}
        </BerryText>
        <View style={styles.seek}>
          <SeekWaveform
            positionMs={state.positionMs}
            durationMs={state.durationMs}
            onSeek={(positionMs) => void store.seek(positionMs)}
            disabled={state.durationMs <= 0}
          />
        </View>
        {state.resume ? (
          <View style={styles.resume}>
            <Button
              label={t('player.continueFrom', { time: formatTime(state.resume.positionMs) })}
              onPress={() => void store.acceptResume()}
              testID="resume-offer"
            />
            <Button
              label={t('player.dismissResume')}
              variant="ghost"
              onPress={() => store.dismissResume()}
              testID="resume-dismiss"
            />
          </View>
        ) : null}
        {loading ? (
          <View style={styles.loading}>
            <ProgressBar tone="playback" label={t('common.loading')} />
          </View>
        ) : null}
        <View style={styles.transport}>
          <ModeButton
            icon="shuffle"
            label={t('player.shuffle')}
            selected={state.shuffle}
            onPress={() => store.setShuffle(!state.shuffle)}
          />
          <TransportButton
            icon="skip-back"
            label={t('player.previous')}
            onPress={() => void store.previous()}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              failed ? t('common.retry') : playing ? t('common.pause') : t('common.play')
            }
            onPress={() => void (failed ? store.retry() : store.toggle())}
            style={({ pressed }) => [styles.play, pressed && styles.playPressed]}
          >
            <Icon
              name={failed ? 'refresh-cw' : playing ? 'pause' : 'play'}
              size={theme.size.icon.xl}
              color={theme.color.text.onAccent}
            />
          </Pressable>
          <TransportButton icon="skip-forward" label={t('player.next')} onPress={() => void store.next()} />
          <ModeButton
            icon={state.repeat === 'one' ? 'repeat-1' : 'repeat'}
            label={t(`player.repeat.${state.repeat}`)}
            selected={state.repeat !== 'off'}
            onPress={() => store.setRepeat(nextRepeat(state.repeat))}
          />
        </View>
      </ScrollView>
      <View style={styles.tabs} accessibilityRole="tablist">
        <PanelTab
          label={t('player.queueTab')}
          selected={panel === 'queue'}
          onPress={() => setPanel('queue')}
        />
        <PanelTab
          label={t('player.lyricsTab')}
          selected={panel === 'lyrics'}
          onPress={() => setPanel('lyrics')}
        />
      </View>
      <View style={styles.panel}>
        {panel === 'lyrics' ? (
          <EmptyState icon="music" title={t('player.lyricsPlaceholder')} />
        ) : state.queue.length === 0 ? (
          <EmptyState icon="list-music" title={t('player.nothingQueued')} />
        ) : (
          <ScrollView contentContainerStyle={styles.queueContent}>
            {state.queue.map((item, index) => (
              <QueueRow
                key={`${item.id}-${index}`}
                track={item}
                index={index}
                current={index === state.index}
                durationMs={index === state.index ? state.durationMs : item.durationMs}
                onPress={() => {
                  void store.playQueue([...state.queue], {
                    startIndex: index,
                    ...(state.context ? { context: state.context } : {}),
                  });
                }}
              />
            ))}
          </ScrollView>
        )}
      </View>
    </Screen>
  );
}

/** 48 dp target, 32 dp glyph: the transport's previous/next (`DESIGN_SYSTEM` §7.3). */
function TransportButton({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.hit, pressed && styles.hitPressed]}
    >
      <Icon name={icon} size={theme.size.icon.xl} color={theme.color.text.primary} />
    </Pressable>
  );
}

/**
 * Shuffle and repeat (`DESIGN.md` §5.6, which reserved their slots so enabling them would not
 * reflow the transport). State is carried by colour **and** the accessible selected state, never by
 * colour alone; the accessible name states which mode is on, so a screen reader does not read the
 * same word three times.
 */
function ModeButton({
  icon,
  label,
  selected,
  onPress,
}: {
  icon: IconName;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.hit, pressed && styles.hitPressed]}
    >
      <Icon
        name={icon}
        size={theme.size.icon.lg}
        color={selected ? theme.color.accent.berry[400] : theme.color.text.secondary}
      />
    </Pressable>
  );
}

/** Shuffle is a toggle, repeat a three-state cycle: off → all → one → off. */
export function nextRepeat(mode: RepeatMode): RepeatMode {
  if (mode === 'off') return 'all';
  if (mode === 'all') return 'one';
  return 'off';
}

function PanelTab({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.tab, selected && styles.tabSelected]}
    >
      <BerryText variant="labelMd" tone={selected ? 'accent' : 'tertiary'}>
        {label}
      </BerryText>
    </Pressable>
  );
}

/** One queue row: position, title, duration. The current row is berry.400. */
function QueueRow({
  track,
  index,
  current,
  durationMs,
  onPress,
}: {
  track: Track;
  index: number;
  current: boolean;
  durationMs: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={track.title}
      accessibilityState={{ selected: current }}
      onPress={onPress}
      style={({ pressed }) => [styles.queueRow, pressed && styles.hitPressed]}
    >
      <BerryText variant="numericMd" tone="tertiary" style={styles.queueIndex}>
        {String(index + 1)}
      </BerryText>
      <BerryText variant="titleSm" tone={current ? 'accent' : 'primary'} numberOfLines={1} style={styles.queueTitle}>
        {track.title}
      </BerryText>
      <BerryText variant="numericMd" tone="tertiary">
        {formatTime(durationMs)}
      </BerryText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  top: { flexShrink: 1 },
  topContent: {
    paddingHorizontal: theme.space[6],
    paddingTop: theme.space[4],
    paddingBottom: theme.space[4],
  },
  artwork: { alignItems: 'center', marginBottom: theme.space[6] },
  title: { marginBottom: theme.space[1] },
  meta: { marginBottom: theme.space[1] },
  seek: { marginTop: theme.space[6] },
  resume: { marginTop: theme.space[4], flexDirection: 'row', alignItems: 'center', gap: theme.space[2] },
  loading: { marginTop: theme.space[2] },
  transport: {
    marginTop: theme.space[4],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
  },
  hit: {
    minWidth: theme.size.touchTargetMin,
    minHeight: theme.size.touchTargetMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.sm,
  },
  hitPressed: { backgroundColor: theme.color.surface.raised },
  play: {
    width: theme.size.control.xl,
    height: theme.size.control.xl,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.component.button.primary.bg,
  },
  playPressed: { backgroundColor: theme.component.button.primary.bgPressed },
  tabs: {
    flexDirection: 'row',
    gap: theme.space[4],
    paddingHorizontal: theme.layout.mobile.screenGutter,
    borderBottomWidth: theme.borderWidth.hairline,
    borderBottomColor: theme.color.border.subtle,
  },
  tab: {
    minHeight: theme.size.touchTargetMin,
    justifyContent: 'center',
    // The 2 dp rule under the active tab is the label's width, not the 48 dp target's.
    paddingHorizontal: theme.space.half,
    borderBottomWidth: theme.borderWidth.focus,
    // The canvas under the tab row, not a transparent border: the row sits on `Screen`'s
    // canvas, so the reserved rule vanishes without inventing a colour literal.
    borderBottomColor: theme.color.surface.canvas,
  },
  tabSelected: { borderBottomColor: theme.color.accent.berry[400] },
  panel: { flex: 1 },
  queueContent: { paddingVertical: theme.space[2] },
  queueRow: {
    minHeight: theme.size.touchTargetMin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[3],
    paddingHorizontal: theme.layout.mobile.screenGutter,
  },
  queueIndex: { width: theme.space[6], textAlign: 'right' },
  queueTitle: { flex: 1, minWidth: 0 },
});

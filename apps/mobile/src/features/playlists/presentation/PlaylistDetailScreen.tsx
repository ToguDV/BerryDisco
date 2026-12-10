import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { PanResponder, ScrollView, StyleSheet, View } from 'react-native';

import { failureOf } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';
import {
  AppBar,
  ArtworkMonogram,
  BerryText,
  Button,
  EmptyState,
  FailureBanner,
  Icon,
  IconButton,
  ListRow,
  Screen,
  Sheet,
  SkeletonRows,
  icons,
} from '@/design/components';
import { theme, toneColor } from '@/design/theme';
import { formatCount, formatDurationMs } from '@/features/library/domain/format';
import { playFrom } from '@/features/player/presentation/playback';
import { t } from '@/i18n';

import type { PlaylistEntry } from '../domain/entities';
import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import { playlistsRepository } from '../data/playlistService';
import { draggedIndex } from './reorder';
import { playlistsKeys } from './queryKeys';
import { usePlaylistDetail, usePlaylistEntries } from './usePlaylistEntries';
import { ConfirmDialog, NameDialog } from './widgets/dialogs';
import { countRun, entrySecondary, entryTitle } from './widgets/copy';
import { FailureView } from './widgets/failureView';
import { SmartRulesSummary } from './widgets/smartRulesSummary';

export type PlaylistDetailScreenProps = {
  playlistId: string;
  repository?: PlaylistsRepository;
};

/** The queue is the playlist itself, skipping entries the server can no longer hydrate. */
function queueOf(entries: readonly PlaylistEntry[]) {
  const tracks = entries.flatMap((entry) => (entry.track ? [entry.track] : []));
  const indexIn = (entryIndex: number) =>
    entries.slice(0, entryIndex).filter((entry) => entry.track !== null).length;
  return { tracks, indexIn };
}

/**
 * Playlist detail (screen 8). Manual playlists are reorderable and editable; smart playlists are
 * evaluated on read by the server and expose their rules instead of an order.
 *
 * The app bar's overflow opens a `Sheet` — the app has no popup-menu component, and a sheet is the
 * Android control the design system defines for a short list of actions.
 */
export function PlaylistDetailScreen({
  playlistId,
  repository = playlistsRepository,
}: PlaylistDetailScreenProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const showFailure = useFailureSurface((state) => state.show);
  const detail = usePlaylistDetail(playlistId, repository);
  const entries = usePlaylistEntries(playlistId, repository);
  const playlist = detail.playlist;

  const [menuOpen, setMenuOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const back = useCallback(() => router.back(), [router]);

  const refreshList = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: playlistsKeys.list() });
  }, [queryClient]);

  const openRename = () => {
    setMenuOpen(false);
    if (!playlist) return;
    setRenameValue(playlist.name);
    setRenameOpen(true);
  };

  const openDelete = () => {
    setMenuOpen(false);
    setDeleteOpen(true);
  };

  const submitRename = async () => {
    const name = renameValue.trim();
    if (!playlist || name.length === 0 || renaming) return;
    setRenaming(true);
    try {
      await repository.rename(playlist.id, name);
      setRenameOpen(false);
      await queryClient.invalidateQueries({ queryKey: playlistsKeys.detail(playlist.id) });
      await refreshList();
    } catch (error) {
      showFailure(failureOf(error));
    } finally {
      setRenaming(false);
    }
  };

  const confirmDelete = async () => {
    if (!playlist || deleting) return;
    setDeleting(true);
    try {
      await repository.delete(playlist.id);
      setDeleteOpen(false);
      await refreshList();
      router.back();
    } catch (error) {
      // The playlist is still there: the screen stays and says why once (DESIGN.md §4 screen 8).
      setDeleteOpen(false);
      showFailure(failureOf(error));
    } finally {
      setDeleting(false);
    }
  };

  const actions = playlist
    ? [
        ...(playlist.isSmart
          ? [
              {
                icon: icons.sliders,
                label: t('playlists.actions.editRules'),
                onPress: () => router.push(`/playlists/${playlist.id}/rules`),
              },
            ]
          : [
              {
                icon: icons.plus,
                label: t('playlists.actions.addTracks'),
                onPress: () => router.push(`/playlists/${playlist.id}/add`),
              },
            ]),
        {
          icon: icons['more-vertical'],
          label: t('playlists.actions.menu'),
          onPress: () => setMenuOpen(true),
        },
      ]
    : [];

  return (
    <Screen>
      <FailureBanner />
      <AppBar
        title={playlist?.name ?? t('playlists.playlist')}
        onBack={back}
        actions={actions}
      />
      {detail.loading ? <SkeletonRows count={12} /> : null}
      {detail.failure ? <FailureView failure={detail.failure} onRetry={detail.retry} /> : null}
      {playlist ? (
        <ScrollView
          testID="playlist-detail"
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          {playlist.isSmart && playlist.rules ? (
            <SmartRulesSummary group={playlist.rules} />
          ) : null}
          <View style={styles.countLine}>
            <BerryText variant="numericMd" tone="tertiary">
              {formatCount(playlist.itemCount)}
            </BerryText>
            <BerryText variant="bodySm" tone="tertiary">
              {countRun(playlist.itemCount)}
            </BerryText>
            <BerryText variant="numericMd" tone="tertiary">
              {formatDurationMs(playlist.durationMs)}
            </BerryText>
          </View>
          {entries.loading ? <SkeletonRows count={12} /> : null}
          {entries.failure ? (
            <FailureView failure={entries.failure} onRetry={entries.retry} />
          ) : null}
          {!entries.loading && !entries.failure && entries.entries.length === 0 ? (
            <EmptyState
              icon="list-music"
              title={t('playlists.empty.detail')}
              action={
                playlist.isSmart ? undefined : (
                  <Button
                    label={t('playlists.actions.addTracks')}
                    onPress={() => router.push(`/playlists/${playlist.id}/add`)}
                  />
                )
              }
            />
          ) : null}
          {!entries.loading && !entries.failure && entries.entries.length > 0 ? (
            playlist.isSmart ? (
              <ReadOnlyEntries entries={entries.entries} playlistName={playlist.name} />
            ) : (
              <ReorderableEntries
                entries={entries.entries}
                playlistName={playlist.name}
                onReorder={entries.reorder}
                onRemove={entries.remove}
              />
            )
          ) : null}
        </ScrollView>
      ) : null}

      <Sheet visible={menuOpen} onDismiss={() => setMenuOpen(false)} testID="playlist-menu">
        <ListRow
          title={t('playlists.actions.rename')}
          leading={<Icon name="settings-2" size={theme.size.icon.md} color={toneColor.tertiary} />}
          onPress={openRename}
          testID="playlist-menu-rename"
        />
        <ListRow
          title={t('playlists.actions.delete')}
          leading={<Icon name="trash-2" size={theme.size.icon.md} color={toneColor.danger} />}
          onPress={openDelete}
          testID="playlist-menu-delete"
        />
      </Sheet>

      <NameDialog
        visible={renameOpen}
        title={t('playlists.dialogs.renameTitle')}
        value={renameValue}
        onChangeText={setRenameValue}
        onCancel={() => setRenameOpen(false)}
        onSave={() => void submitRename()}
        busy={renaming}
      />
      <ConfirmDialog
        visible={deleteOpen}
        title={t('playlists.dialogs.deleteTitle', {
          name: playlist?.name ?? t('playlists.playlist'),
        })}
        body={t('playlists.dialogs.deleteBody', { count: formatCount(playlist?.itemCount ?? 0) })}
        cancelLabel={t('playlists.actions.keep')}
        confirmLabel={t('playlists.actions.delete')}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void confirmDelete()}
        busy={deleting}
      />
    </Screen>
  );
}

function ReadOnlyEntries({
  entries,
  playlistName,
}: {
  entries: readonly PlaylistEntry[];
  playlistName: string;
}) {
  const { tracks, indexIn } = queueOf(entries);
  return (
    <View testID="playlist-entries">
      {entries.map((entry, index) => (
        <ListRow
          key={entry.itemId}
          testID={`playlist-entry-${entry.itemId}`}
          title={entryTitle(entry)}
          secondary={entrySecondary(entry) ?? undefined}
          leading={<ArtworkMonogram seed={entry.track?.albumTitle ?? null} size={theme.size.artwork.row} />}
          onPress={
            entry.track
              ? () => playFrom(tracks, indexIn(index), playlistName)
              : undefined
          }
        />
      ))}
    </View>
  );
}

type DragState = { index: number; dy: number } | null;

function ReorderableEntries({
  entries,
  playlistName,
  onReorder,
  onRemove,
}: {
  entries: readonly PlaylistEntry[];
  playlistName: string;
  onReorder: (from: number, to: number) => Promise<void>;
  onRemove: (itemId: string) => Promise<void>;
}) {
  const { tracks, indexIn } = queueOf(entries);
  const [drag, setDrag] = useState<DragState>(null);

  const start = useCallback((index: number) => setDrag({ index, dy: 0 }), []);
  const move = useCallback((dy: number) => {
    setDrag((current) => (current ? { ...current, dy } : current));
  }, []);
  const cancel = useCallback(() => setDrag(null), []);
  const end = useCallback(
    (from: number, dy: number) => {
      setDrag(null);
      const to = draggedIndex(from, dy, theme.layout.mobile.rowHeight, entries.length);
      if (to === from) return;
      void onReorder(from, to);
    },
    [entries.length, onReorder],
  );

  return (
    <View testID="playlist-entries">
      {entries.map((entry, index) => (
        <ManualEntryRow
          key={entry.itemId}
          entry={entry}
          index={index}
          drag={drag}
          onDragStart={start}
          onDragMove={move}
          onDragEnd={end}
          onDragCancel={cancel}
          onPlay={() => playFrom(tracks, indexIn(index), playlistName)}
          onRemove={() => void onRemove(entry.itemId)}
        />
      ))}
    </View>
  );
}

type ManualEntryRowProps = {
  entry: PlaylistEntry;
  index: number;
  drag: DragState;
  onDragStart: (index: number) => void;
  onDragMove: (dy: number) => void;
  onDragEnd: (index: number, dy: number) => void;
  onDragCancel: () => void;
  onPlay: () => void;
  onRemove: () => void;
};

/**
 * One manual entry: the 64 dp row, a 48 dp remove target, and a drag handle.
 *
 * The handle owns a `PanResponder` instead of a gesture library: rows are a fixed 64 dp, so the
 * target index is `round(dy / 64)` and the whole move is one pure function. The dragged row is
 * drawn at its finger offset and the list is only changed on release, so no row is renumbered
 * while the finger is still deciding.
 */
function ManualEntryRow({
  entry,
  index,
  drag,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragCancel,
  onPlay,
  onRemove,
}: ManualEntryRowProps) {
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => onDragStart(index),
        onPanResponderMove: (_event, gesture) => onDragMove(gesture.dy),
        onPanResponderRelease: (_event, gesture) => onDragEnd(index, gesture.dy),
        onPanResponderTerminate: () => onDragCancel(),
      }),
    [index, onDragStart, onDragMove, onDragEnd, onDragCancel],
  );

  const active = drag?.index === index;
  const offset = active && drag ? drag.dy : 0;

  return (
    <View
      style={[
        active ? styles.lifted : null,
        active ? { transform: [{ translateY: offset }] } : null,
      ]}
    >
      <ListRow
        testID={`playlist-entry-${entry.itemId}`}
        title={entryTitle(entry)}
        secondary={entrySecondary(entry) ?? undefined}
        leading={<ArtworkMonogram seed={entry.track?.albumTitle ?? null} size={theme.size.artwork.row} />}
        trailing={
          <IconButton
            icon="x"
            label={t('playlists.entry.remove')}
            size="sm"
            onPress={onRemove}
          />
        }
        onPress={entry.track ? onPlay : undefined}
        dragHandle={
          <View
            {...responder.panHandlers}
            accessibilityRole="button"
            accessibilityLabel={t('playlists.entry.reorder', { title: entryTitle(entry) })}
            style={styles.handle}
            testID={`playlist-entry-handle-${entry.itemId}`}
          >
            <Icon name="grip-vertical" size={theme.size.icon.md} color={toneColor.tertiary} />
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, paddingBottom: theme.space[2] },
  countLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[2],
  },
  lifted: {
    zIndex: theme.z.stickyHeader,
    backgroundColor: theme.color.surface.overlay,
  },
  handle: {
    width: theme.size.touchTargetMin,
    height: theme.size.touchTargetMin,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

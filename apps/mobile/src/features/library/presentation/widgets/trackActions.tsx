import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import {
  BerryText,
  Button,
  Chip,
  DialogFrame,
  Icon,
  ListRow,
  Sheet,
  TextField,
} from '@/design/components';
import { theme, toneColor } from '@/design/theme';
import { t } from '@/i18n';
import { failureOf } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';
import { usePlayback } from '@/features/player/presentation/playback';
import type { Track } from '../../domain/entities';
import { libraryRepository, type LibraryRepository } from '../../data/libraryApiRepository';
import { libraryKeys } from '../queryKeys';

/**
 * Removing a track, and the two surfaces that ask for it.
 *
 * The confirm dialog is the mobile half of `DESIGN.md` §6.4: it names the count, offers the
 * index-only removal, and only asks for a typed word when the request would unlink the audio file
 * (`deleteFiles`, API.md §8.2). The typed word is not decoration — it is the only thing between a
 * long-press and a file that no rescan can bring back.
 */

export function useTrackRemoval(repository: LibraryRepository = libraryRepository) {
  const queryClient = useQueryClient();
  const showFailure = useFailureSurface((state) => state.show);

  return useCallback(
    async (trackIds: readonly string[], deleteFiles: boolean): Promise<boolean> => {
      try {
        const result = await repository.deleteTracks(trackIds, deleteFiles);
        await usePlayback.getState().removeTracks(result.deleted);
        // The library cache is keyed by server ids and the server just dropped these rows; every
        // page, album, artist and genre count that mentioned them is stale (ADR-0007).
        await queryClient.invalidateQueries({ queryKey: libraryKeys.all() });
        await queryClient.invalidateQueries({ queryKey: ['playlists'] });
        return true;
      } catch (error) {
        showFailure(failureOf(error));
        return false;
      }
    },
    [queryClient, repository, showFailure],
  );
}

export type RemoveTrackDialogProps = {
  track: Track;
  visible: boolean;
  onCancel: () => void;
  /** Called once the server removed the row, so the caller can leave a detail screen. */
  onRemoved?: () => void;
  repository?: LibraryRepository;
};

export function RemoveTrackDialog({
  track,
  visible,
  onCancel,
  onRemoved,
  repository = libraryRepository,
}: RemoveTrackDialogProps) {
  const [deleteFiles, setDeleteFiles] = useState(true);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const remove = useTrackRemoval(repository);

  const confirmed = !deleteFiles || typed.trim().toUpperCase() === t('library.remove.confirmWord');
  const body = deleteFiles ? t('library.remove.bodyFiles') : t('library.remove.bodyIndex');

  const submit = async () => {
    if (!confirmed || busy) return;
    setBusy(true);
    const ok = await remove([track.id], deleteFiles);
    setBusy(false);
    if (!ok) return;
    setTyped('');
    onRemoved?.();
  };

  return (
    <DialogFrame
      visible={visible}
      title={t('library.remove.title', { title: track.title })}
      busy={busy}
      onCancel={onCancel}
      testID="remove-track-dialog"
    >
      <View style={styles.dialogBody}>
        <View style={styles.toggleRow}>
          <Chip
            label={t('library.remove.keepFiles')}
            selected={!deleteFiles}
            onPress={() => setDeleteFiles(false)}
            testID="remove-track-keep-files"
          />
          <Chip
            label={t('library.remove.deleteFiles')}
            selected={deleteFiles}
            onPress={() => setDeleteFiles(true)}
            testID="remove-track-delete-files"
          />
        </View>
        <View style={styles.bodyText}>
          <BerryText variant="bodyMd" tone="secondary">
            {body}
          </BerryText>
        </View>
        {deleteFiles ? (
          <TextField
            label={t('library.remove.typeLabel')}
            value={typed}
            onChangeText={setTyped}
            placeholder={t('library.remove.confirmWord')}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect={false}
            testID="remove-track-confirm-input"
          />
        ) : null}
        <View style={styles.actions}>
          <Button label={t('common.cancel')} variant="ghost" size="md" onPress={onCancel} disabled={busy} />
          <Button
            label={t('library.remove.confirm')}
            variant="destructive"
            size="md"
            busy={busy}
            onPress={() => void submit()}
            disabled={!confirmed}
            testID="remove-track-confirm"
          />
        </View>
      </View>
    </DialogFrame>
  );
}

export type TrackActionsSheetProps = {
  track: Track;
  visible: boolean;
  onDismiss: () => void;
  onOpenDetails: () => void;
  onRemoved?: () => void;
  repository?: LibraryRepository;
};

/** The long-press sheet of `DESIGN.md` §6.2: every action here also exists somewhere else. */
export function TrackActionsSheet({
  track,
  visible,
  onDismiss,
  onOpenDetails,
  onRemoved,
  repository = libraryRepository,
}: TrackActionsSheetProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <Sheet visible={visible && !confirmOpen} onDismiss={onDismiss} title={track.title} testID="track-actions">
        <ListRow
          title={t('library.actions.open')}
          leading={<Icon name="file-audio" size={theme.size.icon.md} color={toneColor.tertiary} />}
          onPress={() => {
            onDismiss();
            onOpenDetails();
          }}
          testID="track-actions-open"
        />
        <ListRow
          title={t('library.actions.remove')}
          leading={<Icon name="trash-2" size={theme.size.icon.md} color={toneColor.danger} />}
          onPress={() => setConfirmOpen(true)}
          testID="track-actions-remove"
        />
      </Sheet>
      <RemoveTrackDialog
        track={track}
        visible={confirmOpen}
        repository={repository}
        onCancel={() => {
          setConfirmOpen(false);
          onDismiss();
        }}
        onRemoved={() => {
          setConfirmOpen(false);
          onDismiss();
          onRemoved?.();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  dialogBody: { gap: theme.space[3] },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[2],
    flexWrap: 'wrap',
  },
  bodyText: { gap: theme.space[1] },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.space[2],
  },
});

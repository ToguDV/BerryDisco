import { useState } from 'react';

import { failureOf } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';
import { Icon, ListRow, Sheet } from '@/design/components';
import { theme, toneColor } from '@/design/theme';
import { t } from '@/i18n';

import type { PlaylistSummary } from '../../domain/entities';
import type { PlaylistsRepository } from '../../data/playlistsApiRepository';
import { NameDialog } from './dialogs';

export type CreatePlaylistStage = 'closed' | 'choose' | 'name';

export type CreatePlaylistFlowProps = {
  stage: CreatePlaylistStage;
  /** The sheet's two rows are the only way into a name, and the only way back out. */
  onStage: (stage: CreatePlaylistStage) => void;
  onSmart: () => void;
  onCreated: (playlist: PlaylistSummary) => void;
  repository: PlaylistsRepository;
};

/**
 * The two ways to start a playlist (`DESIGN.md` R2: a create action may carry a label), then a
 * name. A smart playlist needs rules, so choosing it opens the rules screen with no id rather
 * than asking for a name the server will not accept on its own.
 *
 * The create request is not optimistic: the playlist has no id until the server answers, and the
 * screen navigates to that id.
 */
export function CreatePlaylistFlow({
  stage,
  onStage,
  onSmart,
  onCreated,
  repository,
}: CreatePlaylistFlowProps) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const showFailure = useFailureSurface((state) => state.show);

  const close = () => {
    if (busy) return;
    setName('');
    onStage('closed');
  };

  const create = async () => {
    const trimmed = name.trim();
    if (busy || trimmed.length === 0) return;
    setBusy(true);
    try {
      const created = await repository.createManual(trimmed);
      setName('');
      onCreated(created);
    } catch (error) {
      showFailure(failureOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Sheet
        visible={stage === 'choose'}
        onDismiss={close}
        testID="new-playlist-sheet"
      >
        <ListRow
          title={t('playlists.playlist')}
          leading={<Icon name="list-music" size={theme.size.icon.md} color={toneColor.tertiary} />}
          onPress={() => onStage('name')}
          testID="new-playlist-manual"
        />
        <ListRow
          title={t('playlists.smartPlaylist')}
          leading={<Icon name="sliders" size={theme.size.icon.md} color={toneColor.tertiary} />}
          onPress={onSmart}
          testID="new-playlist-smart"
        />
      </Sheet>
      <NameDialog
        visible={stage === 'name'}
        title={t('playlists.newPlaylist')}
        value={name}
        onChangeText={setName}
        onCancel={close}
        onSave={() => void create()}
        busy={busy}
      />
    </>
  );
}

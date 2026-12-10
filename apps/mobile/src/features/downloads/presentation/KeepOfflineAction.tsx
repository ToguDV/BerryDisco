/**
 * The album's one download control, and its two states.
 *
 * `Keep offline` is explicit (`ADR-0007`: no silent pre-buffering): the album downloads because
 * the user asked, and the same control becomes `Downloaded`, which removes the local files. Two
 * labels, one control, one state — never a toggle whose meaning the user has to infer.
 *
 * The component owns its download list read (TanStack) so the album screen stays a reader; it is
 * rendered only when the route injects a controller, which is what keeps the album screen's
 * existing tests free of `expo-sqlite`.
 */

import { StyleSheet, View } from 'react-native';

import { Badge, Button, theme } from '@/design/components';
import { t } from '@/i18n';
import type { Track } from '@/features/library/domain/entities';
import { downloadsController, type DownloadsController } from './downloadsRuntime';
import { useDownloads } from './useDownloads';

export type KeepOfflineActionProps = {
  albumId: string;
  tracks: readonly Track[];
  controller?: DownloadsController;
};

export function KeepOfflineAction({
  albumId,
  tracks,
  controller = downloadsController,
}: KeepOfflineActionProps) {
  const downloads = useDownloads(controller);
  const ready = downloads.rows.filter((row) => row.stage === 'ready');
  const downloaded =
    tracks.length > 0 && tracks.every((track) => ready.some((row) => row.trackId === track.id));

  return (
    <View style={styles.wrap}>
      {downloaded ? <Badge label={t('downloads.downloaded')} tone="success" /> : null}
      <Button
        label={downloaded ? t('downloads.remove') : t('downloads.keepOffline')}
        variant={downloaded ? 'secondary' : 'secondary'}
        size="md"
        busy={downloads.busy}
        disabled={tracks.length === 0}
        onPress={() =>
          downloaded ? void downloads.removeAlbum(albumId) : void downloads.keepOffline(tracks)
        }
        testID="album-keep-offline"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: theme.space[3] },
});

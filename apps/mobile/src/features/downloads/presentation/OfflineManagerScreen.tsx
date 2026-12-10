/**
 * Offline manager (screen 15, M3).
 *
 * Two lists, and they are different questions:
 *
 * * **On this device** — albums whose tracks are `ready`. Each row is the stored copy, so it
 *   carries a `Stored copy` badge: the title and counts came from the download table, not from a
 *   `GET /albums` that just answered (the staleness the roadmap asks the UI to mark).
 * * **Failed** — one row per failed track, with one retry. A failure is a row, not a banner, so a
 *   single unreadable file never blanks the album that did download (`DESIGN.md` P3).
 *
 * The storage line is `used / budget`; eviction is the engine's, and the screen only reports it.
 * No empty-state sentence explains how to download: `Keep offline` is a button on the album, and
 * helper text is banned (R1, copy budget §7).
 */

import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { failureMessage } from '@/core/errors/apiFailure';
import {
  AppBar,
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  Icon,
  IconButton,
  ListRow,
  Screen,
  SectionHeader,
  SectionLabel,
  SkeletonRows,
  theme,
  toneColor,
} from '@/design/components';
import { t } from '@/i18n';
import { formatBytes } from '@/features/library/domain/format';
import { readyBytes } from '../domain/eviction';
import { offlineAlbums } from '../domain/offlineAlbum';
import { downloadsController, type DownloadsController } from './downloadsRuntime';
import { useDownloads } from './useDownloads';

export type OfflineManagerScreenProps = {
  controller?: DownloadsController;
  /** Injected by tests so the "stored at" instant is fixed. */
  now?: () => number;
};

export function OfflineManagerScreen({
  controller = downloadsController,
  now = () => Date.now(),
}: OfflineManagerScreenProps) {
  const router = useRouter();
  const downloads = useDownloads(controller);
  const at = now();
  const albums = offlineAlbums(downloads.rows, at);
  const failed = downloads.rows.filter((row) => row.stage === 'failed');
  const used = readyBytes(downloads.rows);

  return (
    <Screen>
      <AppBar title={t('downloads.title')} onBack={() => router.back()} />
      {downloads.loading ? <SkeletonRows count={4} /> : null}
      {downloads.failure ? (
        <ErrorBanner message={failureMessage(downloads.failure)} onRetry={downloads.refresh} />
      ) : null}
      {!downloads.loading && !downloads.failure ? (
        <ScrollView contentContainerStyle={styles.list} testID="offline-manager">
          {albums.length === 0 && failed.length === 0 ? (
            <EmptyState icon="download" title={t('downloads.empty')} />
          ) : null}
          {albums.length > 0 ? (
            <>
              <SectionHeader title={t('downloads.onDevice')} />
              <SectionLabel
                title={t('downloads.storage')}
                value={`${formatBytes(used)} / ${formatBytes(controller.budgetBytes)}`}
              />
              {albums.map((album) => (
                <ListRow
                  key={album.albumId}
                  testID={`download-album-${album.albumId}`}
                  title={album.albumTitle}
                  secondary={t('downloads.albumLine', {
                    count: album.tracks.length,
                    size: formatBytes(
                      album.tracks.reduce(
                        (total, track) =>
                          total +
                          (downloads.rows.find((row) => row.trackId === track.trackId)?.sizeBytes ??
                            0),
                        0,
                      ),
                    ),
                  })}
                  leading={<Icon name="hard-drive" size={theme.size.icon.md} color={toneColor.tertiary} />}
                  trailing={
                    <View style={styles.trailing}>
                      <Badge label={t('downloads.stale')} />
                      <IconButton
                        icon="trash-2"
                        label={t('downloads.remove')}
                        size="sm"
                        disabled={downloads.busy}
                        onPress={() => void downloads.removeAlbum(album.albumId)}
                        testID={`download-remove-${album.albumId}`}
                      />
                    </View>
                  }
                />
              ))}
            </>
          ) : null}
          {failed.length > 0 ? (
            <>
              <SectionHeader title={t('downloads.failed')} />
              {failed.map((row) => (
                <ListRow
                  key={row.trackId}
                  testID={`download-failed-${row.trackId}`}
                  title={row.title}
                  secondary={row.albumTitle}
                  secondaryTone="danger"
                  leading={<Icon name="alert-circle" size={theme.size.icon.md} color={toneColor.danger} />}
                />
              ))}
              <Button
                label={t('downloads.retry')}
                variant="secondary"
                busy={downloads.busy}
                onPress={() => void downloads.retryFailed()}
                style={styles.retry}
                testID="download-retry"
              />
            </>
          ) : null}
        </ScrollView>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingBottom: theme.space[8] },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: theme.space[2] },
  retry: { marginHorizontal: theme.layout.mobile.screenGutter, marginTop: theme.space[4] },
});

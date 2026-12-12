import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useCover } from '@/core/media/cover';
import { type CapabilityGate } from '@/core/capabilities';
import { playFrom } from '@/features/player/presentation/playback';
import {
  AppBar,
  BerryText,
  Button,
  Cover,
  EmptyState,
  PlayButton,
  Screen,
  SectionHeader,
  SkeletonRows,
} from '@/design/components';
import { theme } from '@/design/theme';
import { t } from '@/i18n';
import { formatCount, formatDurationMs } from '../domain/format';
import type { Album, Track } from '../domain/entities';
import { orderAlbumTracks } from '../domain/ordering';
import { trackQuery } from '../domain/queries';
import { KeepOfflineAction } from '@/features/downloads/presentation/KeepOfflineAction';
import type { DownloadsController } from '@/features/downloads/presentation/downloadsRuntime';
import { libraryRepository, type LibraryRepository } from '../data/libraryApiRepository';
import { libraryKeys } from './queryKeys';
import { useEntityQuery } from './useEntityQuery';
import { usePagedQuery, type PagedQuery } from './usePagedQuery';
import { DetailFailure } from './widgets/listFeedback';
import { PagedList } from './widgets/pagedList';
import { TrackListRow } from './widgets/rows';

const idOfTrack = (track: Track): string => track.id;

export type AlbumDetailScreenProps = {
  albumId: string;
  repository?: LibraryRepository;
  /**
   * The `recommendations` gate for the radio action, resolved by the route from
   * `/server/info`. Required like every other screen gate: a missing gate must fail
   * closed (absent/loading renders nothing), never open (see `core/capabilities.ts`).
   */
  radioCapability: CapabilityGate;
  /**
   * The download list. The route injects it; when it is absent (screen tests that only assert the
   * album) no `Keep offline` control renders and the download engine is never reached — the
   * module is imported statically, but its store opens its database on first use, so nothing
   * touches SQLite for a screen that passes no controller.
   */
  downloads?: DownloadsController;
};

/**
 * Album detail: a 240 dp header, then the album's tracks in disc/track order.
 *
 * `GET /albums/{id}` does not embed tracks and the v1 sort vocabulary has no disc/track field,
 * so the client orders them itself (`API.md` → `GET /albums/{albumId}`).
 */
export function AlbumDetailScreen({
  albumId,
  repository = libraryRepository,
  radioCapability,
  downloads,
}: AlbumDetailScreenProps) {
  const router = useRouter();
  const back = () => router.back();
  const album = useEntityQuery(libraryKeys.album(albumId), () => repository.album(albumId));
  const query = trackQuery.album(albumId);
  const tracks = usePagedQuery(
    libraryKeys.tracks(query),
    (cursor) => repository.tracks(query, cursor),
    idOfTrack,
  );

  const ordered = orderAlbumTracks([...tracks.items]);
  const orderedPage: PagedQuery<Track> = { ...tracks, items: ordered };

  return (
    <Screen>
      <AppBar title={album.data?.title ?? t('library.fallbackTitle.album')} onBack={back} />
      {album.loading ? <SkeletonRows count={8} /> : null}
      {album.failure ? (
        <DetailFailure failure={album.failure} onRetry={album.retry} onBack={back} />
      ) : null}
      {album.data ? (
        <PagedList
          testID="album-tracks"
          page={orderedPage}
          keyOf={idOfTrack}
          header={
            <>
              <AlbumHeader
                album={album.data}
                onPlay={ordered.length > 0 ? () => playFrom(ordered, 0, album.data?.title ?? '') : undefined}
                onRadio={
                  !radioCapability.loading && radioCapability.available && album.data
                    ? () =>
                        router.push(
                          `/recommendations/radio?seedType=album&seedId=${album.data?.id ?? ''}&title=${encodeURIComponent(album.data?.title ?? '')}`,
                        )
                    : undefined
                }
                {...(downloads ? { downloads: { controller: downloads, tracks: ordered } } : {})}
              />
              <SectionHeader title={t('library.sections.tracks')} />
            </>
          }
          skeleton={<SkeletonRows count={8} />}
          empty={<EmptyState icon="disc" title={t('library.empty.tracks')} />}
          renderRow={(track, index) => (
            <TrackListRow
              testID={`track-row-${track.id}`}
              track={track}
              showArtwork={false}
              onOpen={() => router.push(`/library/track/${track.id}`)}
              onPlay={() => playFrom(ordered, index, track.albumTitle)}
              repository={repository}
            />
          )}
        />
      ) : null}
    </Screen>
  );
}

function AlbumHeader({
  album,
  onPlay,
  onRadio,
  downloads,
}: {
  album: Album;
  onPlay?: (() => void) | undefined;
  onRadio?: (() => void) | undefined;
  downloads?: { controller: DownloadsController; tracks: readonly Track[] };
}) {
  const uri = useCover({ kind: 'album', id: album.id, hasCover: album.hasCover });
  const meta = [
    album.albumArtistName,
    album.year === null ? null : `${album.year}`,
    t('library.counts.tracks', { count: formatCount(album.trackCount) }),
    formatDurationMs(album.durationMs),
  ]
    .filter((part): part is string => part !== null && part.length > 0)
    .join(' · ');

  return (
    <View style={styles.header}>
      <Cover
        uri={uri}
        seed={album.title}
        size={theme.size.artwork.detail}
        radius={theme.radius.md}
      />
      <BerryText variant="titleLg" center numberOfLines={2} style={styles.title}>
        {album.title}
      </BerryText>
      <BerryText variant="numericMd" tone="tertiary" center style={styles.meta}>
        {meta}
      </BerryText>
      {onPlay ? (
        <PlayButton label={t('library.playAlbum')} onPress={onPlay} style={styles.play} />
      ) : null}
      {onRadio ? (
        <Button
          label={t('recommendations.radio')}
          variant="secondary"
          onPress={onRadio}
          testID="album-radio"
          style={styles.radioButton}
        />
      ) : null}
      {downloads ? (
        <KeepOfflineAction
          albumId={album.id}
          tracks={downloads.tracks}
          controller={downloads.controller}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    alignItems: 'center',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[4],
  },
  play: { marginTop: theme.space[4], alignSelf: 'center' },
  radioButton: { marginTop: theme.space[3], alignSelf: 'center' },
  title: { marginTop: theme.space[3] },
  meta: { marginTop: theme.space.px },
});

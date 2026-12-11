import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { failureOf } from '@/core/errors/apiFailure';
import { type CapabilityGate } from '@/core/capabilities';
import { useFailureSurface } from '@/core/errors/failureSurface';
import { playFrom } from '@/features/player/presentation/playback';
import {
  AppBar,
  BerryText,
  Button,
  EmptyState,
  Screen,
  PlayButton,
  SectionHeader,
  SkeletonRows,
} from '@/design/components';
import { theme } from '@/design/theme';
import { t } from '@/i18n';
import { artistLine, type Artist, type Track } from '../domain/entities';
import { orderAlbumTracks } from '../domain/ordering';
import { trackQuery } from '../domain/queries';
import { libraryRepository, type LibraryRepository } from '../data/libraryApiRepository';
import { libraryKeys } from './queryKeys';
import { useEntityQuery } from './useEntityQuery';
import { usePagedQuery } from './usePagedQuery';
import { AlbumCard, AlbumRailSkeleton, albumCardHeight } from './widgets/albumCard';
import { artistSecondaryLine } from './widgets/copy';
import { DetailFailure, ListFailure } from './widgets/listFeedback';
import { PagedList } from './widgets/pagedList';
import { TrackListRow } from './widgets/rows';

const idOfTrack = (track: Track): string => track.id;
const idOfAlbum = (album: { id: string }): string => album.id;

export type ArtistDetailScreenProps = {
  artistId: string;
  repository?: LibraryRepository;
  /** The `recommendations` gate for the radio action; required and fail-closed, see `AlbumDetailScreen`. */
  radioCapability: CapabilityGate;
};

/** Artist detail: counted header, the artist's albums as a rail, then its tracks. */
export function ArtistDetailScreen({
  artistId,
  repository = libraryRepository,
  radioCapability,
}: ArtistDetailScreenProps) {
  const router = useRouter();
  const artist = useEntityQuery(libraryKeys.artist(artistId), () =>
    repository.artist(artistId),
  );
  const query = trackQuery.artist(artistId);
  const tracks = usePagedQuery(
    libraryKeys.tracks(query),
    (cursor) => repository.tracks(query, cursor),
    idOfTrack,
  );
  return (
    <Screen>
      <AppBar
        title={artist.data?.name ?? t('library.fallbackTitle.artist')}
        onBack={() => router.back()}
      />
      {artist.loading ? <SkeletonRows count={8} /> : null}
      {artist.failure ? (
        <DetailFailure
          failure={artist.failure}
          onRetry={artist.retry}
          onBack={() => router.back()}
        />
      ) : null}
      {artist.data ? (
        <PagedList
          testID="artist-tracks"
          page={tracks}
          keyOf={idOfTrack}
          header={
            <>
              <ArtistHeader
                artist={artist.data}
                onPlay={
                  tracks.items.length > 0
                    ? () => playFrom([...tracks.items], 0, artist.data?.name ?? '')
                    : undefined
                }
                onRadio={
                  !radioCapability.loading && radioCapability.available && artist.data
                    ? () =>
                        router.push(
                          `/recommendations/radio?seedType=artist&seedId=${artist.data?.id ?? ''}&title=${encodeURIComponent(artist.data?.name ?? '')}`,
                        )
                    : undefined
                }
              />
              <SectionHeader title={t('library.sections.albums')} />
              <ArtistAlbumsRail artistId={artistId} repository={repository} />
              <SectionHeader title={t('library.sections.tracks')} />
            </>
          }
          skeleton={<SkeletonRows count={8} />}
          empty={<EmptyState icon="music" title={t('library.empty.tracks')} />}
          renderRow={(track, index) => (
            <TrackListRow
              testID={`track-row-${track.id}`}
              track={track}
              onOpen={() => router.push(`/library/track/${track.id}`)}
              onPlay={() => playFrom([...tracks.items], index, artistLine(track))}
              repository={repository}
            />
          )}
        />
      ) : null}
    </Screen>
  );
}

function ArtistHeader({
  artist,
  onPlay,
  onRadio,
}: {
  artist: Artist;
  onPlay?: (() => void) | undefined;
  onRadio?: (() => void) | undefined;
}) {
  return (
    <View style={styles.header}>
      <BerryText variant="titleLg" numberOfLines={2}>
        {artist.name}
      </BerryText>
      <BerryText variant="numericMd" tone="tertiary" style={styles.meta}>
        {artistSecondaryLine(artist)}
      </BerryText>
      {onPlay ? (
        <PlayButton label={t('library.playArtist')} onPress={onPlay} style={styles.play} />
      ) : null}
      {onRadio ? (
        <Button
          label={t('recommendations.radio')}
          variant="secondary"
          onPress={onRadio}
          testID="artist-radio"
          style={styles.radioButton}
        />
      ) : null}
    </View>
  );
}

function ArtistAlbumsRail({
  artistId,
  repository,
}: {
  artistId: string;
  repository: LibraryRepository;
}) {
  const router = useRouter();
  const showFailure = useFailureSurface((state) => state.show);
  const page = usePagedQuery(
    libraryKeys.artistAlbums(artistId),
    (cursor) => repository.albumsByArtist(artistId, cursor),
    idOfAlbum,
  );

  if (page.loading) return <AlbumRailSkeleton count={2} />;
  if (page.failure) return <ListFailure failure={page.failure} onRetry={() => void page.refresh()} />;
  if (page.items.length === 0) {
    return (
      <View style={styles.railEmpty}>
        <EmptyState icon="disc" title={t('library.empty.artistAlbums')} />
      </View>
    );
  }

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.rail}
      style={styles.railWindow}
      testID="artist-albums"
    >
      {page.items.map((album) => (
        <AlbumCard
          key={album.id}
          testID={`album-card-${album.id}`}
          album={album}
          artworkSize={theme.size.artwork.card}
          titleLines={1}
          onOpen={() => router.push(`/library/album/${album.id}`)}
          onPlay={() =>
            void repository
              .tracks(trackQuery.album(album.id))
              .then((tracks) => {
                if (tracks.items.length > 0) {
                  playFrom(orderAlbumTracks(tracks.items), 0, album.title);
                }
              })
              .catch((error: unknown) => showFailure(failureOf(error)))
          }
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[4],
  },
  meta: { marginTop: theme.space.px },
  play: { marginTop: theme.space[4], alignSelf: 'center' },
  radioButton: { marginTop: theme.space[3], alignSelf: 'center' },
  railWindow: { height: albumCardHeight(theme.size.artwork.card, 1) },
  rail: {
    gap: theme.space[3],
    paddingHorizontal: theme.layout.mobile.screenGutter,
  },
  railEmpty: { padding: theme.layout.mobile.screenGutter },
});

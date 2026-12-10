import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { useFailureSurface } from '@/core/errors/failureSurface';
import { failureOf } from '@/core/errors/apiFailure';
import { playFrom } from '@/features/player/presentation/playback';
import {
  AppBar,
  Button,
  Chip,
  EmptyState,
  Screen,
  SkeletonRows,
  icons,
} from '@/design/components';
import { theme } from '@/design/theme';
import { t } from '@/i18n';
import type { Album, Track } from '../domain/entities';
import { orderAlbumTracks } from '../domain/ordering';
import { trackQuery } from '../domain/queries';
import { libraryRepository, type LibraryRepository } from '../data/libraryApiRepository';
import { ForYouSection } from '@/features/recommendations/presentation/ForYouSection';
import { libraryKeys } from './queryKeys';
import { usePagedQuery, type PagedQuery } from './usePagedQuery';
import { AlbumCard, AlbumGridSkeleton, albumCardWidth } from './widgets/albumCard';
import { LibraryBadge } from './widgets/LibraryBadge';
import { PagedList } from './widgets/pagedList';
import { ArtistListRow, GenreListRow, TrackListRow } from './widgets/rows';

const SECTIONS = [
  { key: 'tracks', label: () => t('library.sections.tracks') },
  { key: 'albums', label: () => t('library.sections.albums') },
  { key: 'artists', label: () => t('library.sections.artists') },
  { key: 'genres', label: () => t('library.sections.genres') },
  // M4: two labelled recommendation lists behind the same chip row, because they are track lists
  // like the others and the design forbids a separate "discover" hero (`DESIGN.md` §10.3).
  { key: 'forYou', label: () => t('library.sections.forYou') },
] as const;

type SectionKey = (typeof SECTIONS)[number]['key'];

const idOfTrack = (track: { id: string }): string => track.id;
const idOfAlbum = (album: Album): string => album.id;
const idOfArtist = (artist: { id: string }): string => artist.id;
const idOfGenre = (genre: { id: string }): string => genre.id;

export type LibraryScreenProps = {
  /** Injected by tests; the app passes the singleton wired to the API client. */
  repository?: LibraryRepository;
};

/**
 * Library tab: four chips over one list each. Screens 3–7 of the inventory.
 *
 * Upload is an app-bar action, not a FAB: the tab's primary action is browsing, and the upload
 * sheet is one tap away (DESIGN.md §5.4). The one exception is the empty library, where the empty
 * state carries the upload button because a brand-new install offers exactly one action
 * (DESIGN.md §2, R1) — so the app-bar action stands down while that button is on screen, and the
 * screen never renders two controls with the same accessible name.
 */
export function LibraryScreen({ repository = libraryRepository }: LibraryScreenProps) {
  const router = useRouter();
  const [section, setSection] = useState<SectionKey>('tracks');
  const openUpload = useCallback(() => router.push('/upload'), [router]);

  // Read here rather than inside `TracksSection`: only the page can say whether the empty state
  // is on screen, and the app bar has to know that. The section renders from the same page.
  const tracksQuery = trackQuery.all();
  const tracks = usePagedQuery(
    libraryKeys.tracks(tracksQuery),
    (cursor) => repository.tracks(tracksQuery, cursor),
    idOfTrack,
  );
  const tracksAreEmpty = !tracks.loading && !tracks.failure && tracks.items.length === 0;
  const showUploadAction = !(section === 'tracks' && tracksAreEmpty);

  return (
    <Screen>
      <AppBar
        title={t('library.title')}
        actions={
          showUploadAction
            ? [{ icon: icons.upload, label: t('library.upload'), onPress: openUpload }]
            : []
        }
      />
      <LibraryBadge />
      <View style={styles.chipRow}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipContent}
          testID="library-sections"
        >
          {SECTIONS.map((entry) => (
            <Chip
              key={entry.key}
              label={entry.label()}
              selected={entry.key === section}
              onPress={() => setSection(entry.key)}
              testID={`library-chip-${entry.key}`}
            />
          ))}
        </ScrollView>
      </View>
      {section === 'tracks' ? <TracksSection page={tracks} repository={repository} /> : null}
      {section === 'albums' ? <AlbumsSection repository={repository} /> : null}
      {section === 'artists' ? <ArtistsSection repository={repository} /> : null}
      {section === 'genres' ? <GenresSection repository={repository} /> : null}
      {section === 'forYou' ? (
        <ScrollView contentContainerStyle={styles.forYou} showsVerticalScrollIndicator={false}>
          <ForYouSection />
        </ScrollView>
      ) : null}
    </Screen>
  );
}

function TracksSection({
  page,
  repository,
}: {
  page: PagedQuery<Track>;
  repository: LibraryRepository;
}) {
  const router = useRouter();
  const items = page.items;
  return (
    <PagedList
      testID="library-tracks"
      page={page}
      keyOf={idOfTrack}
      skeleton={<SkeletonRows count={12} />}
      empty={
        <EmptyState
          icon="music"
          title={t('library.empty.library')}
          action={
            <Button label={t('library.upload')} onPress={() => router.push('/upload')} />
          }
        />
      }
      renderRow={(track, index) => (
        <TrackListRow
          testID={`track-row-${track.id}`}
          track={track}
          onOpen={() => router.push(`/library/track/${track.id}`)}
          onPlay={() => playFrom(items, index, t('library.playSource'))}
          repository={repository}
        />
      )}
    />
  );
}

function AlbumsSection({ repository }: { repository: LibraryRepository }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const showFailure = useFailureSurface((state) => state.show);
  const page = usePagedQuery(libraryKeys.albums(), () => repository.albums(), idOfAlbum);
  const cardWidth = albumCardWidth(width);

  const playAlbum = useCallback(
    (album: Album) => {
      void repository
        .tracks(trackQuery.album(album.id))
        .then((tracks) => {
          if (tracks.items.length === 0) return;
          playFrom(orderAlbumTracks(tracks.items), 0, album.title);
        })
        .catch((error: unknown) => showFailure(failureOf(error)));
    },
    [repository, showFailure],
  );

  return (
    <PagedList
      testID="library-albums"
      page={page}
      keyOf={idOfAlbum}
      numColumns={2}
      columnWrapperStyle={styles.gridRow}
      itemSeparator={<View style={styles.gridGap} />}
      skeleton={<AlbumGridSkeleton artworkSize={cardWidth} count={6} />}
      empty={<EmptyState icon="disc" title={t('library.empty.albums')} />}
      renderRow={(album) => (
        <AlbumCard
          testID={`album-card-${album.id}`}
          album={album}
          artworkSize={cardWidth}
          onOpen={() => router.push(`/library/album/${album.id}`)}
          onPlay={() => playAlbum(album)}
        />
      )}
    />
  );
}

function ArtistsSection({ repository }: { repository: LibraryRepository }) {
  const router = useRouter();
  const page = usePagedQuery(libraryKeys.artists(), () => repository.artists(), idOfArtist);
  return (
    <PagedList
      testID="library-artists"
      page={page}
      keyOf={idOfArtist}
      skeleton={<SkeletonRows count={12} />}
      empty={<EmptyState icon="user" title={t('library.empty.artists')} />}
      renderRow={(artist) => (
        <ArtistListRow
          testID={`artist-row-${artist.id}`}
          artist={artist}
          onOpen={() => router.push(`/library/artist/${artist.id}`)}
        />
      )}
    />
  );
}

function GenresSection({ repository }: { repository: LibraryRepository }) {
  const router = useRouter();
  const page = usePagedQuery(libraryKeys.genres(), () => repository.genres(), idOfGenre);
  return (
    <PagedList
      testID="library-genres"
      page={page}
      keyOf={idOfGenre}
      skeleton={<SkeletonRows count={12} />}
      empty={<EmptyState icon="tag" title={t('library.empty.genres')} />}
      renderRow={(genre) => (
        <GenreListRow
          testID={`genre-row-${genre.id}`}
          genre={genre}
          onOpen={() => router.push(`/library/genre/${genre.id}?name=${encodeURIComponent(genre.name)}`)}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  forYou: { paddingBottom: theme.space[8] },
  chipRow: {
    height: theme.size.touchTargetMin,
    justifyContent: 'center',
  },
  chipContent: {
    alignItems: 'center',
    gap: theme.space[2],
    paddingHorizontal: theme.layout.mobile.screenGutter,
  },
  gridRow: { gap: theme.space[4] },
  gridGap: { height: theme.space[6] },
});

export type { SectionKey };

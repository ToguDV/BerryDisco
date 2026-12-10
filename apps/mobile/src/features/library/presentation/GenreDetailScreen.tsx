import { useRouter } from 'expo-router';

import { playFrom } from '@/features/player/presentation/playback';
import { AppBar, EmptyState, Screen, SkeletonRows } from '@/design/components';
import { t } from '@/i18n';
import type { Track } from '../domain/entities';
import { trackQuery } from '../domain/queries';
import { libraryRepository, type LibraryRepository } from '../data/libraryApiRepository';
import { libraryKeys } from './queryKeys';
import { usePagedQuery } from './usePagedQuery';
import { PagedList } from './widgets/pagedList';
import { TrackListRow } from './widgets/rows';

const idOfTrack = (track: Track): string => track.id;

export type GenreDetailScreenProps = {
  genreId: string;
  /**
   * Passed through from the list for the title (`GET /genres/{id}` does not exist). Null on a
   * cold route: the screen still reads its tracks from the server and falls back to `Genre`.
   */
  genreName?: string | null;
  repository?: LibraryRepository;
};

/** Genre detail: the track filter for one canonical genre. */
export function GenreDetailScreen({
  genreId,
  genreName,
  repository = libraryRepository,
}: GenreDetailScreenProps) {
  const router = useRouter();
  const query = trackQuery.genre(genreId);
  const page = usePagedQuery(
    libraryKeys.tracks(query),
    (cursor) => repository.tracks(query, cursor),
    idOfTrack,
  );
  const items = page.items;

  return (
    <Screen>
      <AppBar
        title={genreName ?? t('library.fallbackTitle.genre')}
        onBack={() => router.back()}
      />
      <PagedList
        testID="genre-tracks"
        page={page}
        keyOf={idOfTrack}
        skeleton={<SkeletonRows count={12} />}
        empty={<EmptyState icon="music" title={t('library.empty.tracks')} />}
        renderRow={(track, index) => (
          <TrackListRow
            testID={`track-row-${track.id}`}
            track={track}
            onOpen={() => router.push(`/library/track/${track.id}`)}
            onPlay={() => playFrom(items, index, genreName ?? t('library.playSource'))}
            repository={repository}
          />
        )}
      />
    </Screen>
  );
}

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { failureOf } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';
import {
  AppBar,
  ArtworkMonogram,
  EmptyState,
  FailureBanner,
  Icon,
  ListRow,
  Screen,
  SkeletonRows,
} from '@/design/components';
import { theme, toneColor } from '@/design/theme';
import { libraryRepository, type LibraryRepository } from '@/features/library/data/libraryApiRepository';
import type { Track } from '@/features/library/domain/entities';
import { trackQuery } from '@/features/library/domain/queries';
import { PagedList } from '@/features/library/presentation/widgets/pagedList';
import { libraryKeys } from '@/features/library/presentation/queryKeys';
import { usePagedQuery } from '@/features/library/presentation/usePagedQuery';
import { t } from '@/i18n';

import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import { playlistsRepository } from '../data/playlistService';
import { playlistsKeys } from './queryKeys';
import { trackSecondary } from './widgets/copy';

const ALL_TRACKS = trackQuery.all();

export type AddTracksScreenProps = {
  playlistId: string;
  repository?: PlaylistsRepository;
  library?: LibraryRepository;
};

/**
 * Add tracks to a manual playlist: the library list, one tap per track.
 *
 * Additive and idempotent per tap: `POST /playlists/{id}/items` appends, so the screen keeps a set
 * of the ids it has already sent in this visit and marks them, instead of pretending the request
 * was instant. A refused add (a smart playlist answers 409) puts the glyph back, because a check
 * mark over an item that does not exist is a lie.
 */
export function AddTracksScreen({
  playlistId,
  repository = playlistsRepository,
  library = libraryRepository,
}: AddTracksScreenProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const showFailure = useFailureSurface((state) => state.show);
  const [added, setAdded] = useState<ReadonlySet<string>>(() => new Set());
  const page = usePagedQuery(
    libraryKeys.tracks(ALL_TRACKS),
    (cursor) => library.tracks(ALL_TRACKS, cursor),
    (track: Track) => track.id,
  );

  const add = useCallback(
    async (track: Track) => {
      if (added.has(track.id)) return;
      setAdded((current) => new Set(current).add(track.id));
      try {
        await repository.addTracks(playlistId, [track.id]);
        await queryClient.invalidateQueries({ queryKey: playlistsKeys.entries(playlistId) });
        void queryClient.invalidateQueries({ queryKey: playlistsKeys.detail(playlistId) });
        void queryClient.invalidateQueries({ queryKey: playlistsKeys.list() });
      } catch (error) {
        setAdded((current) => {
          const next = new Set(current);
          next.delete(track.id);
          return next;
        });
        showFailure(failureOf(error));
      }
    },
    [added, playlistId, queryClient, repository, showFailure],
  );

  return (
    <Screen>
      <FailureBanner />
      <AppBar title={t('playlists.actions.addTracks')} onBack={() => router.back()} />
      <PagedList
        testID="add-tracks-list"
        page={page}
        keyOf={(track) => track.id}
        skeleton={<SkeletonRows count={12} />}
        empty={<EmptyState icon="music" title={t('library.empty.library')} />}
        renderRow={(track) => {
          const isAdded = added.has(track.id);
          return (
            <ListRow
              testID={`add-track-${track.id}`}
              title={track.title}
              secondary={trackSecondary(track)}
              leading={
                <ArtworkMonogram
                  seed={track.albumTitle}
                  size={theme.size.artwork.row}
                  radius={theme.radius.sm}
                />
              }
              trailing={
                <Icon
                  name={isAdded ? 'check' : 'plus'}
                  size={theme.size.icon.md}
                  color={isAdded ? toneColor.success : toneColor.secondary}
                />
              }
              onPress={() => void add(track)}
            />
          );
        }}
      />
    </Screen>
  );
}

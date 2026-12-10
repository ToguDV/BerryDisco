import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';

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
import type { Track } from '@/features/library/domain/entities';
import { PagedList } from '@/features/library/presentation/widgets/pagedList';
import { usePagedQuery } from '@/features/library/presentation/usePagedQuery';
import { playFrom } from '@/features/player/presentation/playback';
import { t } from '@/i18n';

import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import { playlistsRepository } from '../data/playlistService';
import { playlistsKeys } from './queryKeys';
import { trackSecondary } from './widgets/copy';
import { SmartRulesSummary } from './widgets/smartRulesSummary';

export type CollectionDetailScreenProps = {
  /** The collection's id, or a built-in's stable slug. */
  collectionId: string;
  repository?: PlaylistsRepository;
};

/**
 * Collection detail: the rules that produced it, then the tracks the server evaluated.
 * Read-only — v1 exposes no collection mutation route.
 */
export function CollectionDetailScreen({
  collectionId,
  repository = playlistsRepository,
}: CollectionDetailScreenProps) {
  const router = useRouter();
  const collections = useQuery({
    queryKey: playlistsKeys.collections(),
    queryFn: () => repository.collections(),
  });
  const summary = (collections.data ?? []).find(
    (collection) => collection.id === collectionId || collection.slug === collectionId,
  );
  const label = summary?.name ?? t('playlists.collectionTitle');
  const page = usePagedQuery(
    playlistsKeys.collectionTracks(collectionId),
    (cursor) => repository.collectionTracks(collectionId, cursor),
    (track: Track) => track.id,
  );

  const play = (track: Track, index: number) => {
    playFrom(page.items, index, label);
  };

  return (
    <Screen>
      <FailureBanner />
      <AppBar title={label} onBack={() => router.back()} />
      <PagedList
        testID="collection-tracks"
        page={page}
        keyOf={(track) => track.id}
        skeleton={<SkeletonRows count={12} />}
        header={
          summary?.rules ? <SmartRulesSummary group={summary.rules} /> : undefined
        }
        empty={<EmptyState icon="sliders" title={t('playlists.empty.collection')} />}
        renderRow={(track, index) => (
          <ListRow
            testID={`collection-track-${track.id}`}
            title={track.title}
            secondary={trackSecondary(track)}
            leading={
              <ArtworkMonogram
                seed={track.albumTitle}
                size={theme.size.artwork.row}
                radius={theme.radius.sm}
              />
            }
            trailing={<Icon name="play" size={theme.size.icon.md} color={toneColor.secondary} />}
            onPress={() => play(track, index)}
          />
        )}
      />
    </Screen>
  );
}

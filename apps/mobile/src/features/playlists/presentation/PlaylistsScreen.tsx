import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';

import { failureOf } from '@/core/errors/apiFailure';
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
import type { CollectionSummary, PlaylistSummary } from '../domain/entities';
import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import { playlistsRepository } from '../data/playlistService';
import { PullToRefresh } from '@/features/library/presentation/widgets/pullToRefresh';
import { playlistsKeys } from './queryKeys';
import { CreatePlaylistFlow, type CreatePlaylistStage } from './widgets/createPlaylistFlow';
import { FailureView } from './widgets/failureView';
import { CollectionListRow, PlaylistListRow } from './widgets/rows';

type Section = 'playlists' | 'collections';

/** Resolved at the call, like the library's sections, so the table is read after it is loaded. */
const SECTIONS: readonly { key: Section; label: () => string }[] = [
  { key: 'playlists', label: () => t('playlists.title') },
  { key: 'collections', label: () => t('playlists.collections') },
];

export type PlaylistsScreenProps = {
  /** Injected by tests; the app passes the singleton wired to the API client. */
  repository?: PlaylistsRepository;
};

/**
 * Playlists tab: the owner's playlists and the server's smart collections.
 *
 * Two lists in one tab because they answer the same question — "what can I press play on" — and
 * because v1 exposes no collection mutation: the collections half is read-only and says so by
 * offering no actions.
 */
export function PlaylistsScreen({ repository = playlistsRepository }: PlaylistsScreenProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [section, setSection] = useState<Section>('playlists');
  const [stage, setStage] = useState<CreatePlaylistStage>('closed');

  const playlists = useQuery<PlaylistSummary[], Error>({
    queryKey: playlistsKeys.list(),
    queryFn: () => repository.playlists(),
  });
  const collections = useQuery<CollectionSummary[], Error>({
    queryKey: playlistsKeys.collections(),
    queryFn: () => repository.collections(),
  });

  const openCreate = useCallback(() => setStage('choose'), []);

  // The empty playlists state carries the same action as the app bar (DESIGN.md §2, R1: an empty
  // state offers exactly one action). Two controls with one accessible name are a defect and an
  // ambiguity — `getByLabelText('New playlist')` used to find either, depending on whether the
  // list had settled — so the app-bar action stands down while the empty state shows its button.
  const playlistsAreEmpty = playlists.isSuccess && playlists.data.length === 0;
  const showCreateAction = !(section === 'playlists' && playlistsAreEmpty);

  const onCreated = useCallback(
    (created: PlaylistSummary) => {
      setStage('closed');
      void queryClient.invalidateQueries({ queryKey: playlistsKeys.list() });
      router.push(`/playlists/${created.id}`);
    },
    [queryClient, router],
  );

  return (
    <Screen>
      <AppBar
        title={t('playlists.title')}
        actions={
          showCreateAction
            ? [{ icon: icons.plus, label: t('playlists.newPlaylist'), onPress: openCreate }]
            : []
        }
      />
      <View style={styles.chips}>
        {SECTIONS.map((entry) => (
          <Chip
            key={entry.key}
            label={entry.label()}
            selected={entry.key === section}
            onPress={() => setSection(entry.key)}
            testID={`playlists-chip-${entry.key}`}
          />
        ))}
      </View>
      {section === 'playlists' ? (
        <PlaylistsHalf
          query={playlists}
          onCreate={openCreate}
          onOpen={(playlist) => router.push(`/playlists/${playlist.id}`)}
        />
      ) : (
        <CollectionsHalf
          query={collections}
          onOpen={(collection) => router.push(`/collections/${collection.id}`)}
        />
      )}
      <CreatePlaylistFlow
        stage={stage}
        onStage={setStage}
        onSmart={() => {
          setStage('closed');
          router.push('/playlists/new');
        }}
        onCreated={onCreated}
        repository={repository}
      />
    </Screen>
  );
}

type HalfProps<T> = {
  query: UseQueryResult<T[], Error>;
  onOpen: (item: T) => void;
};

/** Shared skeleton, first-page failure and refresh control: the two halves differ only in rows. */
function useHalfState<T>(query: UseQueryResult<T[], Error>) {
  const [refreshing, setRefreshing] = useState(false);
  const refetch = query.refetch;
  const refresh = useCallback(() => {
    setRefreshing(true);
    void refetch().finally(() => setRefreshing(false));
  }, [refetch]);
  const failure = query.error ? failureOf(query.error) : null;
  return { refreshing, refresh, failure, retry: () => void refetch() };
}

function PlaylistsHalf({
  query,
  onCreate,
  onOpen,
}: HalfProps<PlaylistSummary> & { onCreate: () => void }) {
  const state = useHalfState(query);
  if (query.isPending) return <SkeletonRows count={12} />;
  if (state.failure && !query.data) return <FailureView failure={state.failure} onRetry={state.retry} />;
  const items = query.data ?? [];
  return (
    <FlatList
      testID="playlists-list"
      data={items}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <PlaylistListRow
          testID={`playlist-row-${item.id}`}
          playlist={item}
          onPress={() => onOpen(item)}
        />
      )}
      contentContainerStyle={styles.content}
      ListEmptyComponent={
        <EmptyState
          icon="list-music"
          title={t('playlists.empty.playlists')}
          action={
            <Button
              label={t('playlists.newPlaylist')}
              variant="secondary"
              onPress={onCreate}
            />
          }
        />
      }
      refreshControl={<PullToRefresh refreshing={state.refreshing} onRefresh={state.refresh} />}
      showsVerticalScrollIndicator={false}
    />
  );
}

function CollectionsHalf({ query, onOpen }: HalfProps<CollectionSummary>) {
  const state = useHalfState(query);
  if (query.isPending) return <SkeletonRows count={12} />;
  if (state.failure && !query.data) return <FailureView failure={state.failure} onRetry={state.retry} />;
  const items = query.data ?? [];
  return (
    <FlatList
      testID="collections-list"
      data={items}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <CollectionListRow
          testID={`collection-row-${item.id}`}
          collection={item}
          onPress={() => onOpen(item)}
        />
      )}
      contentContainerStyle={styles.content}
      ListEmptyComponent={<EmptyState icon="sliders" title={t('playlists.empty.collections')} />}
      refreshControl={<PullToRefresh refreshing={state.refreshing} onRefresh={state.refresh} />}
      showsVerticalScrollIndicator={false}
    />
  );
}

const styles = StyleSheet.create({
  chips: {
    height: theme.size.touchTargetMin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[2],
    paddingHorizontal: theme.layout.mobile.screenGutter,
  },
  content: { flexGrow: 1, paddingBottom: theme.space[2] },
});

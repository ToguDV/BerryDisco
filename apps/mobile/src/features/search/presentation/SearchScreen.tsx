/**
 * The Search tab (screen 20, M3).
 *
 * Three states, in this order, and nothing else on the screen:
 *
 * 1. **Gate.** The server must advertise `search` (`capabilities`), else the tab says
 *    `Search unavailable` in three words and opens no field — a field that cannot answer is the
 *    dead link `DESIGN.md` §4 forbids.
 * 2. **Query.** A 44 dp field with a visible label. Under two characters the screen shows one
 *    empty state and sends nothing (`domain/searchResults.ts`).
 * 3. **Results.** Grouped by entity, each group a section with the same rows the browse screens
 *    use, capped by the contract's `limit`. A server that answers no rows for any group is
 *    `No results`, not an error (AC-16).
 *
 * There is no helper text and no subtitle: the field's label is the only copy the screen adds
 * (R1–R5, copy budget §7).
 */

import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { CapabilityGate } from '@/core/capabilities';
import { failureMessage } from '@/core/errors/apiFailure';
import {
  EmptyState,
  ErrorBanner,
  Icon,
  ListRow,
  Screen,
  SectionHeader,
  SkeletonRows,
  TextField,
  theme,
  toneColor,
} from '@/design/components';
import { t } from '@/i18n';
import { formatDurationMs } from '@/features/library/domain/format';
import { artistLine, type Album, type Artist, type Track } from '@/features/library/domain/entities';
import type { SearchRepository } from '../data/searchRepository';
import { useSearchQuery } from './useSearchQuery';

export type SearchScreenProps = {
  /** Resolved by the route from `/server/info`; a prop so the screen test owns the value. */
  capability: CapabilityGate;
  repository?: SearchRepository;
};

export function SearchScreen({ capability, repository }: SearchScreenProps) {
  const router = useRouter();
  const [text, setText] = useState('');
  const search = useSearchQuery(text, { enabled: capability.available, repository });
  const results = search.results;

  const hasResults =
    results !== undefined &&
    results.tracks.length + results.albums.length + results.artists.length > 0;

  return (
    <Screen>
      {capability.available ? (
        <View style={styles.field}>
          <TextField
            label={t('search.field')}
            placeholder={t('search.placeholder')}
            value={text}
            onChangeText={setText}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel={t('search.field')}
            testID="search-field"
          />
        </View>
      ) : null}

      {capability.loading ? null : !capability.available ? (
        <EmptyState icon="search" title={t('search.unavailable')} />
      ) : !search.searchable ? (
        <EmptyState icon="search" title={t('search.idle')} />
      ) : search.loading ? (
        <SkeletonRows count={6} />
      ) : search.failure ? (
        <ErrorBanner message={failureMessage(search.failure)} onRetry={search.retry} />
      ) : !hasResults ? (
        <EmptyState icon="search" title={t('search.noResults')} />
      ) : (
        <ScrollView contentContainerStyle={styles.list} testID="search-results">
          {results && results.tracks.length > 0 ? (
            <>
              <SectionHeader title={t('library.sections.tracks')} />
              {results.tracks.map((track) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  onPress={() => router.push(`/library/track/${track.id}`)}
                />
              ))}
            </>
          ) : null}
          {results && results.albums.length > 0 ? (
            <>
              <SectionHeader title={t('library.sections.albums')} />
              {results.albums.map((album) => (
                <AlbumRow
                  key={album.id}
                  album={album}
                  onPress={() => router.push(`/library/album/${album.id}`)}
                />
              ))}
            </>
          ) : null}
          {results && results.artists.length > 0 ? (
            <>
              <SectionHeader title={t('library.sections.artists')} />
              {results.artists.map((artist) => (
                <ArtistRow
                  key={artist.id}
                  artist={artist}
                  onPress={() => router.push(`/library/artist/${artist.id}`)}
                />
              ))}
            </>
          ) : null}
        </ScrollView>
      )}
    </Screen>
  );
}

function TrackRow({ track, onPress }: { track: Track; onPress: () => void }) {
  return (
    <ListRow
      testID={`search-track-${track.id}`}
      title={track.title}
      secondary={t('library.row.trackLine', {
        artist: artistLine(track),
        duration: formatDurationMs(track.durationMs),
      })}
      leading={<Icon name="music" size={theme.size.icon.md} color={toneColor.tertiary} />}
      onPress={onPress}
    />
  );
}

function AlbumRow({ album, onPress }: { album: Album; onPress: () => void }) {
  return (
    <ListRow
      testID={`search-album-${album.id}`}
      title={album.title}
      secondary={album.albumArtistName}
      leading={<Icon name="disc" size={theme.size.icon.md} color={toneColor.tertiary} />}
      onPress={onPress}
    />
  );
}

function ArtistRow({ artist, onPress }: { artist: Artist; onPress: () => void }) {
  return (
    <ListRow
      testID={`search-artist-${artist.id}`}
      title={artist.name}
      secondary={t('library.counts.tracks', { count: artist.trackCount })}
      leading={<Icon name="user" size={theme.size.icon.md} color={toneColor.tertiary} />}
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  field: { paddingHorizontal: theme.layout.mobile.screenGutter, paddingVertical: theme.space[3] },
  list: { paddingBottom: theme.space[8] },
});

import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  ArtworkMonogram,
  Cover,
  Icon,
  IconButton,
  ListRow,
} from '@/design/components';
import { theme, toneColor } from '@/design/theme';
import { useCover } from '@/core/media/cover';
import { t } from '@/i18n';
import type { Artist, Genre, Track } from '../../domain/entities';
import type { LibraryRepository } from '../../data/libraryApiRepository';
import { TrackActionsSheet } from './trackActions';
import { artistSecondaryLine, genreSecondaryLine, trackSecondaryLine } from './copy';

function Chevron() {
  return <Icon name="chevron-right" size={theme.size.icon.md} color={toneColor.tertiary} />;
}

/** 56 dp artwork from the server's `hasCover`, else the album-title monogram. */
function TrackArtwork({ track }: { track: Track }) {
  const uri = useCover({ kind: 'track', id: track.id, hasCover: track.hasCover });
  return (
    <Cover
      uri={uri}
      seed={track.albumTitle}
      size={theme.size.artwork.row}
      radius={theme.radius.sm}
    />
  );
}

export type TrackListRowProps = {
  track: Track;
  onOpen: () => void;
  /** Plays this list from this row. Omitted on a row that is only a link. */
  onPlay?: () => void;
  /** Album detail repeats its own tracks without artwork: the header already shows it. */
  showArtwork?: boolean;
  testID?: string;
  /** Injected by tests; the app passes the singleton wired to the API client. */
  repository?: LibraryRepository;
  /** After a removal the row is gone from the cache; a list that owns navigation can leave. */
  onRemoved?: () => void;
};

/**
 * One track in a list. The whole 64 dp row opens the track; the trailing play is the one action
 * a track list needs everywhere it appears, and it does not swallow the row's tap.
 *
 * Long-press opens the actions sheet (`DESIGN.md` §6.2). The sheet is rendered by the row, so
 * every list that shows a track gets the same two actions without repeating them at four call
 * sites, and the row's own tap stays the primary action.
 */
export function TrackListRow({
  track,
  onOpen,
  onPlay,
  showArtwork = true,
  testID,
  repository,
  onRemoved,
}: TrackListRowProps) {
  const [actionsOpen, setActionsOpen] = useState(false);
  return (
    <>
      <ListRow
        testID={testID}
        title={track.title}
        secondary={trackSecondaryLine(track)}
        leading={showArtwork ? <TrackArtwork track={track} /> : undefined}
        trailing={
          <View style={styles.trailing}>
            {onPlay ? (
              <IconButton icon="play" label={t('common.play')} size="md" onPress={onPlay} />
            ) : (
              <Chevron />
            )}
          </View>
        }
        onPress={onOpen}
        onLongPress={() => setActionsOpen(true)}
        accessibilityLabel={track.title}
      />
      {actionsOpen ? (
        <TrackActionsSheet
          track={track}
          visible
          onDismiss={() => setActionsOpen(false)}
          onOpenDetails={() => {
            setActionsOpen(false);
            onOpen();
          }}
          onRemoved={onRemoved}
          repository={repository}
        />
      ) : null}
    </>
  );
}

export type ArtistListRowProps = { artist: Artist; onOpen: () => void; testID?: string };

/** Round monogram, name, two counts, chevron. */
export function ArtistListRow({ artist, onOpen, testID }: ArtistListRowProps) {
  return (
    <ListRow
      testID={testID}
      title={artist.name}
      secondary={artistSecondaryLine(artist)}
      leading={
        <ArtworkMonogram
          seed={artist.name}
          size={theme.size.artwork.row}
          radius={theme.radius.pill}
          round
        />
      }
      trailing={<Chevron />}
      onPress={onOpen}
    />
  );
}

export type GenreListRowProps = { genre: Genre; onOpen: () => void; testID?: string };

/** A genre has no artwork: a tag glyph holds the 56 dp slot so the rows stay aligned. */
export function GenreListRow({ genre, onOpen, testID }: GenreListRowProps) {
  return (
    <ListRow
      testID={testID}
      title={genre.name}
      secondary={genreSecondaryLine(genre)}
      leading={<Icon name="tag" size={theme.size.icon.lg} color={toneColor.tertiary} />}
      trailing={<Chevron />}
      onPress={onOpen}
    />
  );
}

const styles = StyleSheet.create({
  trailing: { flexDirection: 'row', alignItems: 'center', gap: theme.space[1] },
});

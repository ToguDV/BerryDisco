import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import {
  AppBar,
  BerryText,
  Screen,
  SkeletonRows,
} from '@/design/components';
import { theme } from '@/design/theme';
import { artistLine } from '../domain/entities';
import {
  formatBitrate,
  formatBytes,
  formatCount,
  formatDate,
  formatDurationMs,
  formatSampleRate,
} from '../domain/format';
import type { Track } from '../domain/entities';
import { libraryRepository, type LibraryRepository } from '../data/libraryApiRepository';
import { libraryKeys } from './queryKeys';
import { useEntityQuery } from './useEntityQuery';
import { DetailFailure } from './widgets/listFeedback';

export type TrackDetailScreenProps = {
  trackId: string;
  repository?: LibraryRepository;
};

type Fact = { label: string; value: string };

/**
 * Track detail: file-level facts, not a "quality: high" summary (DESIGN.md P1).
 *
 * A fact whose value is null is omitted rather than printed empty: there is no data to show and
 * a dash would be a second kind of value.
 */
export function TrackDetailScreen({
  trackId,
  repository = libraryRepository,
}: TrackDetailScreenProps) {
  const router = useRouter();
  const back = () => router.back();
  const track = useEntityQuery(libraryKeys.track(trackId), () => repository.track(trackId));

  return (
    <Screen>
      <AppBar title="Track" onBack={back} />
      {track.loading ? <SkeletonRows count={8} /> : null}
      {track.failure ? (
        <DetailFailure failure={track.failure} onRetry={track.retry} onBack={back} />
      ) : null}
      {track.data ? (
        <ScrollView
          testID="track-detail"
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <BerryText variant="titleLg" numberOfLines={2}>
              {track.data.title}
            </BerryText>
            <BerryText variant="numericMd" tone="tertiary" style={styles.subtitle}>
              {`${artistLine(track.data)} · ${formatDurationMs(track.data.durationMs)}`}
            </BerryText>
          </View>
          <View style={styles.facts}>
            {factsOf(track.data).map((fact) => (
              <View key={fact.label} style={styles.fact} testID={`fact-${fact.label}`}>
                <BerryText variant="bodySm" tone="tertiary" style={styles.factLabel}>
                  {fact.label}
                </BerryText>
                <BerryText variant="numericMd" style={styles.factValue}>
                  {fact.value}
                </BerryText>
              </View>
            ))}
          </View>
        </ScrollView>
      ) : null}
    </Screen>
  );
}

export function factsOf(track: Track): Fact[] {
  const facts: Fact[] = [
    { label: 'Album', value: track.albumTitle },
    { label: 'Album artist', value: track.albumArtistName },
  ];
  if (track.genreName) facts.push({ label: 'Genre', value: track.genreName });
  if (track.year !== null) facts.push({ label: 'Year', value: `${track.year}` });
  facts.push(
    { label: 'Codec', value: track.codec },
    { label: 'Container', value: track.container },
    {
      label: 'Bitrate',
      value: track.lossless ? 'Lossless' : formatBitrate(track.bitrateKbps),
    },
    { label: 'Sample rate', value: formatSampleRate(track.sampleRateHz) },
    { label: 'Channels', value: `${track.channels}` },
    { label: 'Size', value: formatBytes(track.fileSizeBytes) },
    { label: 'Plays', value: formatCount(track.playCount) },
  );
  if (track.lastPlayedAt) {
    facts.push({ label: 'Last played', value: formatDate(track.lastPlayedAt) });
  }
  facts.push({ label: 'Added', value: formatDate(track.addedAt) });
  return facts;
}

const styles = StyleSheet.create({
  content: { paddingVertical: theme.space[4], paddingBottom: theme.space[8] },
  header: {
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingBottom: theme.space[4],
  },
  subtitle: { marginTop: theme.space.px },
  facts: { paddingTop: theme.space[2] },
  fact: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[2],
    gap: theme.space[2],
  },
  factLabel: { width: theme.space[20] },
  factValue: { flex: 1, minWidth: 0 },
});

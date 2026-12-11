import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import {
  AppBar,
  BerryText,
  icons,
  Screen,
  SkeletonRows,
} from '@/design/components';
import { type CapabilityGate } from '@/core/capabilities';
import { theme } from '@/design/theme';
import { t } from '@/i18n';
import {
  formatBitrate,
  formatBytes,
  formatCount,
  formatDate,
  formatSampleRate,
} from '../domain/format';
import type { Track } from '../domain/entities';
import { libraryRepository, type LibraryRepository } from '../data/libraryApiRepository';
import { libraryKeys } from './queryKeys';
import { useEntityQuery } from './useEntityQuery';
import { trackSecondaryLine } from './widgets/copy';
import { DetailFailure } from './widgets/listFeedback';
import { RemoveTrackDialog } from './widgets/trackActions';

export type TrackDetailScreenProps = {
  trackId: string;
  repository?: LibraryRepository;
  /** The `recommendations` gate for the radio action; required and fail-closed, see `AlbumDetailScreen`. */
  radioCapability: CapabilityGate;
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
  radioCapability,
}: TrackDetailScreenProps) {
  const router = useRouter();
  const back = () => router.back();
  const track = useEntityQuery(libraryKeys.track(trackId), () => repository.track(trackId));
  const [removeOpen, setRemoveOpen] = useState(false);

  return (
    <Screen>
      <AppBar
        title={t('library.fallbackTitle.track')}
        onBack={back}
        actions={
          track.data
            ? [
                ...(radioCapability.available && !radioCapability.loading
                  ? [
                      {
                        // Radio is seeded from a track, an album or an artist detail
                        // (`GET /recommendations/radio?seedType=`); this screen seeds
                        // it from the track row on screen.
                        icon: icons.radio,
                        label: t('recommendations.radio'),
                        onPress: () =>
                          router.push(
                            `/recommendations/radio?seedType=track&seedId=${track.data?.id ?? ''}&title=${encodeURIComponent(track.data?.title ?? '')}`,
                          ),
                      },
                    ]
                  : []),
                {
                  icon: icons['trash-2'],
                  label: t('library.actions.remove'),
                  onPress: () => setRemoveOpen(true),
                },
              ]
            : []
        }
      />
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
              {trackSecondaryLine(track.data)}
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
      {track.data ? (
        <RemoveTrackDialog
          track={track.data}
          visible={removeOpen}
          repository={repository}
          onCancel={() => setRemoveOpen(false)}
          onRemoved={back}
        />
      ) : null}
    </Screen>
  );
}

export function factsOf(track: Track): Fact[] {
  const facts: Fact[] = [
    { label: t('library.facts.album'), value: track.albumTitle },
    { label: t('library.facts.albumArtist'), value: track.albumArtistName },
  ];
  if (track.genreName) facts.push({ label: t('library.facts.genre'), value: track.genreName });
  if (track.year !== null) facts.push({ label: t('library.facts.year'), value: `${track.year}` });
  facts.push(
    { label: t('library.facts.codec'), value: track.codec },
    { label: t('library.facts.container'), value: track.container },
    {
      label: t('library.facts.bitrate'),
      value: track.lossless ? t('library.facts.lossless') : formatBitrate(track.bitrateKbps),
    },
    { label: t('library.facts.sampleRate'), value: formatSampleRate(track.sampleRateHz) },
    { label: t('library.facts.channels'), value: `${track.channels}` },
    { label: t('library.facts.size'), value: formatBytes(track.fileSizeBytes) },
    { label: t('library.facts.plays'), value: formatCount(track.playCount) },
  );
  if (track.lastPlayedAt) {
    facts.push({ label: t('library.facts.lastPlayed'), value: formatDate(track.lastPlayedAt) });
  }
  facts.push({ label: t('library.facts.added'), value: formatDate(track.addedAt) });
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

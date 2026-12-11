/**
 * Stats (screen 19, M3): the three ranked lists the `stats.detail` endpoints answer.
 *
 * Each section is independent: its own skeleton, its own one-line failure with a retry, its own
 * empty state. Under `statsMinPlays` plays a section says `Not enough plays yet` instead of
 * ranking three tracks — the design's threshold, applied to the plays the section actually
 * reports.
 *
 * No charts. The contract returns numbers, and a sparkline drawn from twenty rows would be a
 * picture of the ranking, not of the listening (`DESIGN.md` R2: no decoration). A play count and
 * a duration are what the data supports.
 *
 * The year section shares the thirty-play floor with the three rankings: under it the
 * section says `Not enough plays yet` instead of ranking a handful of plays (DESIGN.md
 * screen 19). It covers the server's current calendar year only; no year selector is
 * shipped, so last year's review is not reachable from this screen.
 */

import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { CapabilityGate } from '@/core/capabilities';
import { failureMessage } from '@/core/errors/apiFailure';
import {
  AppBar,
  EmptyState,
  ErrorBanner,
  Icon,
  ListRow,
  Screen,
  SectionHeader,
  SkeletonRows,
  theme,
  toneColor,
} from '@/design/components';
import { t } from '@/i18n';
import { formatCount, formatDurationMs } from '@/features/library/domain/format';
import type { StatsRepository } from '../data/statsRepository';
import { hasEnoughPlays, type AlbumStat, type ArtistStat, type TrackStat } from '../domain/stats';
import { useStats, type YearSection } from './useStats';

export type StatsScreenProps = {
  /** Resolved by the route from `/server/info`; a prop so the screen test owns the value. */
  capability: CapabilityGate;
  repository?: StatsRepository;
};

export function StatsScreen({ capability, repository }: StatsScreenProps) {
  const router = useRouter();
  const stats = useStats(capability.available, {}, repository);

  return (
    <Screen>
      <AppBar title={t('stats.title')} onBack={() => router.back()} />
      {capability.loading ? null : !capability.available ? (
        <EmptyState icon="clock" title={t('stats.unavailable')} />
      ) : (
        <ScrollView contentContainerStyle={styles.list} testID="stats-screen">
          <YearInReviewSection section={stats.year} onOpenTrack={(id) => router.push(`/library/track/${id}`)} />
          <Section
            icon="music"
            title={t('stats.sections.tracks')}
            loading={stats.tracks.loading}
            failure={stats.tracks.failure}
            retry={stats.tracks.retry}
            enoughPlays={hasEnoughPlays(stats.tracks.items)}
            rows={stats.tracks.items.map((row) => ({
              key: row.trackId,
              title: row.title,
              secondary: t('stats.row.trackLine', {
                plays: formatCount(row.playCount),
                album: row.albumTitle,
              }),
              testID: `stats-track-${row.trackId}`,
              onPress: () => router.push(`/library/track/${row.trackId}`),
            }))}
          />
          <Section
            icon="disc"
            title={t('stats.sections.albums')}
            loading={stats.albums.loading}
            failure={stats.albums.failure}
            retry={stats.albums.retry}
            enoughPlays={hasEnoughPlays(stats.albums.items)}
            rows={stats.albums.items.map((row) => ({
              key: row.albumId,
              title: row.title,
              secondary: t('stats.row.albumLine', {
                plays: formatCount(row.playCount),
                artist: row.albumArtistName,
              }),
              testID: `stats-album-${row.albumId}`,
              onPress: () => router.push(`/library/album/${row.albumId}`),
            }))}
          />
          <Section
            icon="user"
            title={t('stats.sections.artists')}
            loading={stats.artists.loading}
            failure={stats.artists.failure}
            retry={stats.artists.retry}
            enoughPlays={hasEnoughPlays(stats.artists.items)}
            rows={stats.artists.items.map((row) => ({
              key: row.artistId,
              title: row.name,
              secondary: t('library.counts.tracks', { count: row.playedTrackCount }),
              testID: `stats-artist-${row.artistId}`,
              onPress: () => router.push(`/library/artist/${row.artistId}`),
            }))}
          />
        </ScrollView>
      )}
    </Screen>
  );
}

function YearInReviewSection({
  section,
  onOpenTrack,
}: {
  section: YearSection;
  onOpenTrack: (trackId: string) => void;
}) {
  const { data, loading, failure, retry } = section;
  if (!loading && !failure && !data) return null;
  const enoughPlays = data ? hasEnoughPlays([{ playCount: data.playCount }]) : false;
  const facts: { key: string; label: string; value: string }[] = data
    ? [
        { key: 'plays', label: t('stats.yearInReview.plays'), value: formatCount(data.playCount) },
        {
          key: 'completed',
          label: t('stats.yearInReview.completed'),
          value: formatCount(data.completedCount),
        },
        {
          key: 'timePlayed',
          label: t('stats.yearInReview.timePlayed'),
          value: formatDurationMs(data.totalMsPlayed),
        },
        { key: 'tracks', label: t('stats.yearInReview.tracks'), value: formatCount(data.uniqueTrackCount) },
        { key: 'albums', label: t('stats.yearInReview.albums'), value: formatCount(data.uniqueAlbumCount) },
        {
          key: 'artists',
          label: t('stats.yearInReview.artists'),
          value: formatCount(data.uniqueArtistCount),
        },
      ]
    : [];
  return (
    <View>
      <SectionHeader
        title={
          data
            ? t('stats.yearInReview.title') + ` · ${data.year}`
            : t('stats.yearInReview.title')
        }
      />
      {loading ? <SkeletonRows count={3} /> : null}
      {failure ? <ErrorBanner message={failureMessage(failure)} onRetry={retry} /> : null}
      {!loading && !failure && data && !enoughPlays ? (
        <EmptyState icon="clock" title={t('stats.notEnoughPlays')} />
      ) : null}
      {data && enoughPlays ? (
        <>
          {facts.map((fact) => (
            <ListRow
              key={fact.key}
              testID={`stats-year-fact-${fact.key}`}
              title={fact.label}
              secondary={fact.value}
            />
          ))}
          {/* Months with plays only, titled by month name: a bare `1`…`12` is neither a
              name nor a number with a unit, and zero rows decorate (DESIGN.md R1/R4). */}
          {data.byMonth.some((month) => month.playCount > 0) ? (
            <>
              <SectionHeader title={t('stats.yearInReview.byMonth')} />
              {data.byMonth
                .filter((month) => month.playCount > 0)
                .map((month) => (
                  <ListRow
                    key={month.month}
                    testID={`stats-year-month-${month.month}`}
                    title={t(`stats.yearInReview.months.${month.month}`)}
                    secondary={t('stats.yearInReview.monthLine', {
                      plays: formatCount(month.playCount),
                      time: formatDurationMs(month.totalMsPlayed),
                    })}
                  />
                ))}
            </>
          ) : null}
          <SectionHeader title={t('stats.yearInReview.topTracks')} />
          {data.topTracks.map((row) => (
            <ListRow
              key={row.trackId}
              testID={`stats-year-track-${row.trackId}`}
              title={row.title}
              secondary={t('stats.row.trackLine', {
                plays: formatCount(row.playCount),
                album: row.albumTitle,
              })}
              leading={<Icon name="music" size={theme.size.icon.md} color={toneColor.tertiary} />}
              onPress={() => onOpenTrack(row.trackId)}
            />
          ))}
        </>
      ) : null}
    </View>
  );
}

type SectionRow = {
  key: string;
  title: string;
  secondary: string;
  testID: string;
  onPress: () => void;
};

function Section(props: {
  title: string;
  icon: 'music' | 'disc' | 'user';
  loading: boolean;
  failure: ReturnType<typeof useStats>['tracks']['failure'];
  retry: () => void;
  enoughPlays: boolean;
  rows: readonly SectionRow[];
}) {
  const { title, icon, loading, failure, retry, enoughPlays, rows } = props;
  return (
    <View>
      <SectionHeader title={title} />
      {loading ? <SkeletonRows count={3} /> : null}
      {failure ? <ErrorBanner message={failureMessage(failure)} onRetry={retry} /> : null}
      {!loading && !failure && !enoughPlays ? (
        <EmptyState icon="clock" title={t('stats.notEnoughPlays')} />
      ) : null}
      {!loading && !failure && enoughPlays
        ? rows.map((row) => (
            <ListRow
              key={row.key}
              testID={row.testID}
              title={row.title}
              secondary={row.secondary}
              leading={<Icon name={icon} size={theme.size.icon.md} color={toneColor.tertiary} />}
              onPress={row.onPress}
            />
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingBottom: theme.space[8] },
});

/** Re-exported for the screen test's fixtures: the three row shapes the API answers. */
export type StatsRows = { track: TrackStat; album: AlbumStat; artist: ArtistStat };

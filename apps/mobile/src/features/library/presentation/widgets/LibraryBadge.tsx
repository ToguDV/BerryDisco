import { StyleSheet, View } from 'react-native';

import { useQuery } from '@tanstack/react-query';

import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import type { ApiFailure } from '@/core/errors/apiFailure';
import { api, useAuth } from '@/core/services';
import { BerryText } from '@/design/components';
import { theme } from '@/design/theme';
import { useServerInfo } from '@/features/settings/presentation/useServerInfo';
import { t } from '@/i18n';
import { formatCount } from '../../domain/format';

type WireServerStats = components['schemas']['ServerStats'];

/**
 * `GET /server/stats` for the one number the badge shows.
 *
 * `GET /tracks` deliberately carries no `total` (counting a filtered page is not cheap), so the
 * library-wide count comes from the stats route, as `docs/api/openapi.yaml` says. Cached for the
 * session with the same key shape as the other server reads; a failure just drops the count.
 */
function useTrackCount(origin: string | null, client: ApiClient = api): number | null {
  const query = useQuery<WireServerStats, ApiFailure>({
    queryKey: ['server-stats', origin],
    queryFn: () => client.request<WireServerStats>('/server/stats'),
    enabled: origin !== null,
  });
  return typeof query.data?.trackCount === 'number' ? query.data.trackCount : null;
}

/**
 * The library badge: `● pi5.lan · 9,214 tracks` (DESIGN.md §2, §4 screen 3).
 *
 * It is the only persistent identity element in the product, and the only place a screen says
 * *which* server it is showing. A failed `/server/info` read drops the line rather than showing
 * an error: the library itself still works, so the badge is information, not a health check.
 */
export function LibraryBadge() {
  const origin = useAuth((state) => state.server);
  const info = useServerInfo(origin);
  const trackCount = useTrackCount(origin);
  if (!info.data) return null;
  return (
    <View style={styles.row} testID="library-badge">
      <View style={styles.dot} />
      <BerryText variant="bodySm" tone="secondary" numberOfLines={1} style={styles.name}>
        {info.data.name}
      </BerryText>
      {trackCount !== null ? (
        <>
          <BerryText variant="bodySm" tone="tertiary">
            ·
          </BerryText>
          <BerryText variant="numericMd" tone="tertiary">
            {t('library.counts.tracks', { count: formatCount(trackCount) })}
          </BerryText>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[2],
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingBottom: theme.space[2],
  },
  dot: {
    width: theme.space[1] + 2,
    height: theme.space[1] + 2,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.color.status.online,
  },
  name: { flexShrink: 1 },
});

import { StatsScreen } from '@/features/stats/presentation/StatsScreen';
import { useCapability } from '@/features/settings/presentation/useCapability';

/** `/stats`: the `stats.detail` rankings, gated on the capability. */
export default function StatsRoute() {
  const capability = useCapability('stats.detail');
  return <StatsScreen capability={capability} />;
}

import { useLocalSearchParams } from 'expo-router';

import { TrackDetailScreen } from '@/features/library/presentation/TrackDetailScreen';
import { useCapability } from '@/features/settings/presentation/useCapability';
import { routeParam } from '@/features/library/presentation/params';

/** `/library/track/<id>` */
export default function TrackRoute() {
  const params = useLocalSearchParams();
  const trackId = routeParam(params.id);
  const radioCapability = useCapability('recommendations');
  if (!trackId) return null;
  return <TrackDetailScreen trackId={trackId} radioCapability={radioCapability} />;
}

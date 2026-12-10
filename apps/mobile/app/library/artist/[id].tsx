import { useLocalSearchParams } from 'expo-router';

import { ArtistDetailScreen } from '@/features/library/presentation/ArtistDetailScreen';
import { useCapability } from '@/features/settings/presentation/useCapability';
import { routeParam } from '@/features/library/presentation/params';

/** `/library/artist/<id>` */
export default function ArtistRoute() {
  const params = useLocalSearchParams();
  const artistId = routeParam(params.id);
  const radioCapability = useCapability('recommendations');
  if (!artistId) return null;
  return <ArtistDetailScreen artistId={artistId} radioCapability={radioCapability} />;
}

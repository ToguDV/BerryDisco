import { useLocalSearchParams } from 'expo-router';

import { ArtistDetailScreen } from '@/features/library/presentation/ArtistDetailScreen';
import { routeParam } from '@/features/library/presentation/params';

/** `/library/artist/<id>` */
export default function ArtistRoute() {
  const params = useLocalSearchParams();
  const artistId = routeParam(params.id);
  if (!artistId) return null;
  return <ArtistDetailScreen artistId={artistId} />;
}

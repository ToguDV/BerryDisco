import { useLocalSearchParams } from 'expo-router';

import { CollectionDetailScreen } from '@/features/playlists/presentation/CollectionDetailScreen';
import { routeParam } from '@/features/playlists/presentation/params';

/** `/collections/<id>` — a smart collection's rules and its evaluated tracks. */
export default function CollectionRoute() {
  const params = useLocalSearchParams();
  const collectionId = routeParam(params.id);
  if (!collectionId) return null;
  return <CollectionDetailScreen collectionId={collectionId} />;
}

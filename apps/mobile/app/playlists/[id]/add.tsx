import { useLocalSearchParams } from 'expo-router';

import { AddTracksScreen } from '@/features/playlists/presentation/AddTracksScreen';
import { routeParam } from '@/features/playlists/presentation/params';

/** `/playlists/<id>/add` — the library, one tap per track. */
export default function AddTracksRoute() {
  const params = useLocalSearchParams();
  const playlistId = routeParam(params.id);
  if (!playlistId) return null;
  return <AddTracksScreen playlistId={playlistId} />;
}

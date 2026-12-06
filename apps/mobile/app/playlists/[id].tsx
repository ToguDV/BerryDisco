import { useLocalSearchParams } from 'expo-router';

import { routeParam } from '@/features/playlists/presentation/params';
import { PlaylistDetailScreen } from '@/features/playlists/presentation/PlaylistDetailScreen';

/** `/playlists/<id>` — one playlist's items, or a smart playlist's rules. */
export default function PlaylistRoute() {
  const params = useLocalSearchParams();
  const playlistId = routeParam(params.id);
  if (!playlistId) return null;
  return <PlaylistDetailScreen playlistId={playlistId} />;
}

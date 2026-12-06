import { useLocalSearchParams } from 'expo-router';

import { routeParam } from '@/features/playlists/presentation/params';
import { SmartRulesScreen } from '@/features/playlists/presentation/SmartRulesScreen';

/** `/playlists/<id>/rules` — edit a smart playlist's rules; Save PATCHes the playlist. */
export default function PlaylistRulesRoute() {
  const params = useLocalSearchParams();
  const playlistId = routeParam(params.id);
  if (!playlistId) return null;
  return <SmartRulesScreen playlistId={playlistId} />;
}

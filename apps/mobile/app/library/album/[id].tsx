import { useLocalSearchParams } from 'expo-router';

import { downloadsController } from '@/features/downloads/presentation/downloadsRuntime';
import { AlbumDetailScreen } from '@/features/library/presentation/AlbumDetailScreen';
import { routeParam } from '@/features/library/presentation/params';

/** `/library/album/<id>` */
export default function AlbumRoute() {
  const params = useLocalSearchParams();
  const albumId = routeParam(params.id);
  if (!albumId) return null;
  return <AlbumDetailScreen albumId={albumId} downloads={downloadsController} />;
}

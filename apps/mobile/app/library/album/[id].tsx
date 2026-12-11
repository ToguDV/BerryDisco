import { useLocalSearchParams } from 'expo-router';

import { downloadsController } from '@/features/downloads/presentation/downloadsRuntime';
import { useCapability } from '@/features/settings/presentation/useCapability';
import { AlbumDetailScreen } from '@/features/library/presentation/AlbumDetailScreen';
import { routeParam } from '@/features/library/presentation/params';

/** `/library/album/<id>` */
export default function AlbumRoute() {
  const params = useLocalSearchParams();
  const albumId = routeParam(params.id);
  const radioCapability = useCapability('recommendations');
  if (!albumId) return null;
  return (
    <AlbumDetailScreen
      albumId={albumId}
      downloads={downloadsController}
      radioCapability={radioCapability}
    />
  );
}

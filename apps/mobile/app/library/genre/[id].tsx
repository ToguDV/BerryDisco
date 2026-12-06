import { useLocalSearchParams } from 'expo-router';

import { GenreDetailScreen } from '@/features/library/presentation/GenreDetailScreen';
import { routeParam } from '@/features/library/presentation/params';

/** `/library/genre/<id>?name=<display name>` */
export default function GenreRoute() {
  const params = useLocalSearchParams();
  const genreId = routeParam(params.id);
  if (!genreId) return null;
  return <GenreDetailScreen genreId={genreId} genreName={routeParam(params.name)} />;
}

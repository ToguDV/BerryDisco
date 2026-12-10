import { useLocalSearchParams, useRouter } from 'expo-router';

import { RadioScreen } from '@/features/recommendations/presentation/RadioScreen';
import { routeParam } from '@/features/library/presentation/params';

/**
 * `/recommendations/radio?seedType=track&seedId=<id>&title=<name>`
 *
 * The seed kind is part of the URL because the contract takes all three (`GET
 * /recommendations/radio?seedType=`); a seed the route cannot read renders nothing rather than a
 * guessed radio from the whole library.
 */
export default function RadioRoute() {
  const params = useLocalSearchParams();
  const router = useRouter();
  const seedId = routeParam(params.seedId);
  const seedType = routeParam(params.seedType);
  if (!seedId) return null;
  if (seedType !== 'track' && seedType !== 'album' && seedType !== 'artist') return null;
  return (
    <RadioScreen
      seed={{ type: seedType, id: seedId }}
      seedTitle={routeParam(params.title) ?? ''}
      onBack={() => router.back()}
    />
  );
}

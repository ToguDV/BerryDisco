import { SearchScreen } from '@/features/search/presentation/SearchScreen';
import { useCapability } from '@/features/settings/presentation/useCapability';

/**
 * `/search`: the real query when the server advertises `search`, a labelled placeholder when it
 * does not (`API.md` §9). The route resolves the gate so the screen renders from a prop.
 */
export default function SearchRoute() {
  const capability = useCapability('search');
  return <SearchScreen capability={capability} />;
}

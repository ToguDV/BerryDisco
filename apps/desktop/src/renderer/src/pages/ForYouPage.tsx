import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Disc3 } from 'lucide-react';
import type { RecommendationItem, RecommendationList, RecommendationReason } from '@berrydisco/contracts';
import { get, queryString } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { hasRecommendations } from '../lib/recommendations';
import { useSessionState } from '../lib/session';
import { TrackTable } from '../components/TrackTable';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

function reasonMap(items: RecommendationItem[]): ReadonlyMap<string, RecommendationReason> {
  return new Map(items.map((item) => [item.track.id, item.reason]));
}

function RecommendationSection({
  title,
  queryKey,
  path,
}: {
  title: string;
  queryKey: string;
  path: string;
}): ReactNode {
  const list = useQuery({
    queryKey: [queryKey],
    queryFn: () => get<RecommendationList>(`${path}${queryString({ limit: 50 })}`),
    staleTime: 60_000,
  });

  if (list.isPending) return <SkeletonRows count={6} />;
  if (list.error) {
    return (
      <ErrorBanner
        message={errorMessage(list.error instanceof Error ? list.error.message : null)}
        onRetry={() => void list.refetch()}
      />
    );
  }
  if (list.data.items.length === 0) return null;

  return (
    <section className="section">
      <h2 className="t-title-md">{title}</h2>
      <TrackTable
        tracks={list.data.items.map((item) => item.track)}
        contextLabel={title}
        label={`${title} tracks`}
        reasons={reasonMap(list.data.items)}
      />
    </section>
  );
}

/**
 * Recommendations (M4, DESIGN.md §4 #21): forgotten favourites and the discovery mix as
 * ordinary lists whose rows carry the server's `reason`. Gated on the `recommendations`
 * capability; a server without it hides the nav item and this page offers the library.
 * Radio lives on the track panel and on the album and artist pages, seeded by the
 * entity on screen.
 */
export function ForYouPage(): ReactNode {
  const session = useSessionState();
  const navigate = useNavigate();
  const capable = hasRecommendations(session?.serverInfo ?? undefined);

  if (!capable) {
    return (
      <div className="route">
        <PageHeader title="Recommendations" />
        <EmptyState
          icon={<Disc3 className="icon-xl" aria-hidden />}
          title="Nothing here"
          action={
            <Button variant="secondary" onClick={() => navigate('/tracks')}>
              Browse tracks
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="route">
      <PageHeader title="Recommendations" />
      <RecommendationSection title="Forgotten favourites" queryKey="rec-forgotten" path="/recommendations/forgotten" />
      <RecommendationSection title="Discovery" queryKey="rec-discovery" path="/recommendations/discovery" />
    </div>
  );
}

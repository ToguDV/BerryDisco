import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { FolderCheck } from 'lucide-react';
import type { OrganisePlan } from '@berrydisco/contracts';
import { get } from '../lib/api';
import { canOrganiseLibrary } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { formatCount, plural } from '../lib/format';
import { useSessionState } from '../lib/session';
import { OrganiseDialog } from '../components/OrganiseDialog';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

/**
 * Organise library (M3): the dry-run first, always. `GET /library/organise/plan`
 * reads the index only and moves nothing; the only call that can move a file is
 * the apply behind the typed confirmation in `OrganiseDialog`.
 */
export function OrganisePage(): ReactNode {
  const session = useSessionState();
  const [confirming, setConfirming] = useState(false);
  const enabled = canOrganiseLibrary(session?.serverInfo);

  const plan = useQuery({
    queryKey: ['organise-plan'],
    queryFn: () => get<OrganisePlan>('/library/organise/plan?limit=100'),
    enabled,
    staleTime: 0,
  });

  if (!enabled) return <Navigate to="/tracks" replace />;

  const data = plan.data;
  const moves = data?.summary.moves ?? 0;

  return (
    <div className="route">
      <PageHeader
        title="Organise library"
        facts={
          data ? (
            <>
              <span className="t-numeric-md">{plural(data.summary.moves, 'move')}</span>
              <span className="dim">·</span>
              <span className="t-numeric-md">{formatCount(data.summary.unchanged)} unchanged</span>
              {data.summary.collisions > 0 ? (
                <>
                  <span className="dim">·</span>
                  <span className="t-numeric-md">{plural(data.summary.collisions, 'collision')}</span>
                </>
              ) : null}
            </>
          ) : undefined
        }
        actions={
          moves > 0 ? (
            <Button variant="destructive" onClick={() => setConfirming(true)}>
              Organise {formatCount(moves)} {moves === 1 ? 'track' : 'tracks'}
            </Button>
          ) : undefined
        }
      />

      {plan.error ? (
        <ErrorBanner
          message={errorMessage(plan.error instanceof Error ? plan.error.message : null)}
          onRetry={() => void plan.refetch()}
        />
      ) : null}

      {plan.isPending ? <SkeletonRows count={6} /> : null}

      {data && moves === 0 ? (
        <EmptyState icon={<FolderCheck className="icon-xl" aria-hidden />} title="Library organised" />
      ) : null}

      {data && moves > 0 ? (
        <ul className="organise-list">
          {data.entries.map((entry) => (
            <li key={entry.trackId} className="organise-entry">
              <span className="t-numeric-md dim organise-path">{entry.from}</span>
              <span className="t-numeric-md organise-path">{entry.to}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {data?.truncated ? (
        <p className="t-numeric-md dim">{formatCount(data.entries.length)} shown</p>
      ) : null}

      {confirming && moves > 0 ? (
        <OrganiseDialog moves={moves} onClose={() => setConfirming(false)} />
      ) : null}
    </div>
  );
}

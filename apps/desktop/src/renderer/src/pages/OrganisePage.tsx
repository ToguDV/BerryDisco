import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { AlertTriangle, FolderCheck, FolderOpen, RefreshCw } from 'lucide-react';
import type { OrganisePlan } from '@berrydisco/contracts';
import { get } from '../lib/api';
import { canOrganiseLibrary } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { formatCount, plural } from '../lib/format';
import { useSessionState } from '../lib/session';
import { OrganiseDialog } from '../components/OrganiseDialog';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows, cx } from '../components/ui';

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
  const entries = data?.entries ?? [];

  return (
    <div className="route organise-page">
      <PageHeader
        title="Organise library"
        eyebrow={
          <>
            <span className="num">LIBRARY</span> · organise
          </>
        }
        facts={
          data ? (
            <>
              <span className="t-numeric-md">{plural(data.summary.moves, 'move')}</span>
              <span className="dim">·</span>
              <span className="t-numeric-md">{formatCount(data.summary.unchanged)} unchanged</span>
              {data.summary.collisions > 0 ? (
                <>
                  <span className="dim">·</span>
                  <span className="t-numeric-md">
                    {plural(data.summary.collisions, 'collision')}
                  </span>
                </>
              ) : null}
              {data.summary.blocked > 0 ? (
                <>
                  <span className="dim">·</span>
                  <span className="t-numeric-md">{plural(data.summary.blocked, 'blocked')}</span>
                </>
              ) : null}
              {data.truncated ? (
                <>
                  <span className="dim">·</span>
                  <span className="t-numeric-md">{formatCount(entries.length)} shown</span>
                </>
              ) : null}
            </>
          ) : undefined
        }
        actions={
          <>
            <Button
              variant="secondary"
              icon={<RefreshCw className="ic" aria-hidden />}
              loading={plan.isFetching}
              onClick={() => void plan.refetch()}
            >
              Run dry run again
            </Button>
            {moves > 0 ? (
              <Button
                variant="destructive"
                icon={<FolderOpen className="ic" aria-hidden />}
                onClick={() => setConfirming(true)}
              >
                Organise {formatCount(moves)} {moves === 1 ? 'track' : 'tracks'}
              </Button>
            ) : null}
          </>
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
        <div className="organise-grid">
          <section className="warn-panel" aria-labelledby="organise-warn-title">
            <h3 id="organise-warn-title">
              <AlertTriangle className="ic" aria-hidden /> Renames real files
            </h3>
            <p>
              Organise moves files into the canonical tree{' '}
              <code className="mono">Artist/Album/Track - Title.ext</code>. The dry run reads the
              index only; applying writes to disk on the server.
            </p>
            <div className="organise-facts">
              <span className="pill pill-accent">{plural(data.summary.moves, 'move')}</span>
              <span className="pill">{formatCount(data.summary.unchanged)} unchanged</span>
              {data.summary.collisions > 0 ? (
                <span className="pill pill-gold">
                  {plural(data.summary.collisions, 'collision')}
                </span>
              ) : null}
              {data.summary.blocked > 0 ? (
                <span className="pill b-danger-soft">
                  {plural(data.summary.blocked, 'blocked')}
                </span>
              ) : null}
              {data.truncated ? (
                <span className="pill">
                  {formatCount(entries.length)} of {formatCount(moves)} shown
                </span>
              ) : null}
            </div>
          </section>

          <section className="move-list" aria-label="Planned moves">
            <div className="move-head">
              <span>From → To</span>
              <span className="t-numeric-sm">{plural(entries.length, 'move')}</span>
            </div>
            <ul>
              {entries.map((entry) => (
                <li
                  key={entry.trackId}
                  className={cx('move-row', entry.collision !== null && 'has-collision')}
                >
                  <span className="move-old t-numeric-xs">{entry.from}</span>
                  <span className="move-new t-numeric-xs">{entry.to}</span>
                  {entry.collision ? (
                    <span className="move-collision">
                      <span className="pill pill-gold">Collision</span>
                      <span className="t-numeric-xs dim">{entry.collision.path}</span>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {data.truncated ? (
              <div className="move-head move-foot">
                <span>{formatCount(entries.length)} shown</span>
                <span className="t-numeric-sm">{formatCount(moves)} total</span>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {confirming && moves > 0 ? (
        <OrganiseDialog moves={moves} onClose={() => setConfirming(false)} />
      ) : null}
    </div>
  );
}

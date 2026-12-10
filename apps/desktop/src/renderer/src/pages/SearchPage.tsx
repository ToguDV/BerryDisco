import { useDeferredValue, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import { Disc3, Mic2, SearchX } from 'lucide-react';
import type { SearchResults } from '@berrydisco/contracts';
import { get, queryString } from '../lib/api';
import { canSearch } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { formatCount } from '../lib/format';
import { useSessionState } from '../lib/session';
import { TrackTable } from '../components/TrackTable';
import { EmptyState, ErrorBanner, Field, PageHeader, SkeletonRows } from '../components/ui';

/**
 * `GET /search` (M3), gated on the `search` capability: a server without it never
 * renders this surface (the route redirects to Tracks, the nav item is hidden).
 * Server state is TanStack Query only. `useDeferredValue` is a transition hint
 * that keeps the input responsive under load; it is not a debounce timer, so on
 * an idle renderer it settles on each keystroke and each settled value issues
 * one `GET /search` (bounded by the 120/min bucket in API.md §11). No effect
 * fetches anything; the query follows the deferred value.
 */
export function SearchPage(): ReactNode {
  const session = useSessionState();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query.trim());

  const results = useQuery({
    queryKey: ['search', deferred],
    queryFn: () =>
      get<SearchResults>(`/search${queryString({ q: deferred, limit: 10 })}`),
    enabled: canSearch(session?.serverInfo) && deferred.length > 0,
    staleTime: 30_000,
  });

  if (!canSearch(session?.serverInfo)) return <Navigate to="/tracks" replace />;

  const data = results.data;
  const empty =
    results.isSuccess &&
    data !== undefined &&
    data.tracks.length === 0 &&
    data.albums.length === 0 &&
    data.artists.length === 0;

  return (
    <div className="route">
      <PageHeader title="Search" />
      <Field label="Search">
        <input
          value={query}
          autoFocus
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search"
        />
      </Field>

      {results.error ? (
        <ErrorBanner
          message={errorMessage(results.error instanceof Error ? results.error.message : null)}
          onRetry={() => void results.refetch()}
        />
      ) : null}

      {results.isFetching && deferred ? <SkeletonRows count={6} /> : null}

      {empty ? (
        <EmptyState
          icon={<SearchX className="icon-xl" aria-hidden />}
          title={`No results for “${deferred}”`}
        />
      ) : null}

      {data && data.tracks.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <h2 className="t-title-sm">Tracks</h2>
            <span className="t-numeric-md dim">{formatCount(data.tracks.length)}</span>
          </div>
          <TrackTable tracks={data.tracks} contextLabel="Search" label="Search tracks" />
        </section>
      ) : null}

      {data && data.albums.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <h2 className="t-title-sm">Albums</h2>
            <span className="t-numeric-md dim">{formatCount(data.albums.length)}</span>
          </div>
          <ul className="result-list">
            {data.albums.map((album) => (
              <li key={album.id}>
                <Link className="result-row" to={`/albums/${album.id}`}>
                  <Disc3 className="icon" aria-hidden />
                  <span className="result-title t-body-md">{album.title}</span>
                  <span className="t-numeric-md dim">
                    {album.trackCount} {album.trackCount === 1 ? 'track' : 'tracks'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data && data.artists.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <h2 className="t-title-sm">Artists</h2>
            <span className="t-numeric-md dim">{formatCount(data.artists.length)}</span>
          </div>
          <ul className="result-list">
            {data.artists.map((artist) => (
              <li key={artist.id}>
                <Link className="result-row" to={`/artists/${artist.id}`}>
                  <Mic2 className="icon" aria-hidden />
                  <span className="result-title t-body-md">{artist.name}</span>
                  <span className="t-numeric-md dim">
                    {artist.trackCount} {artist.trackCount === 1 ? 'track' : 'tracks'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

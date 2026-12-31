import { useDeferredValue, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import {
  Command,
  Disc3,
  ListMusic,
  MicVocal,
  Music2,
  Search,
  SearchX,
  Tags,
} from 'lucide-react';
import type { SearchResults } from '@berrydisco/contracts';
import { get, queryString } from '../lib/api';
import { canSearch } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { formatCount, plural } from '../lib/format';
import { useSessionState } from '../lib/session';
import { useUi } from '../store/ui';
import { AlbumArtwork, ArtistArtwork } from '../components/Artwork';
import { TrackTable } from '../components/TrackTable';
import { EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

const QUICK_LINKS = [
  { to: '/tracks', label: 'Tracks', icon: ListMusic },
  { to: '/albums', label: 'Albums', icon: Disc3 },
  { to: '/artists', label: 'Artists', icon: MicVocal },
  { to: '/genres', label: 'Genres', icon: Tags },
] as const;

/**
 * `GET /search` (M3), gated on the `search` capability. `useDeferredValue` is a
 * transition hint that keeps the input responsive; each settled value issues one
 * `GET /search`, bounded by the server's read window. No effect fetches anything.
 */
export function SearchPage(): ReactNode {
  const session = useSessionState();
  const openPalette = useUi((state) => state.openPalette);
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query.trim());
  const capable = canSearch(session?.serverInfo);

  const results = useQuery({
    queryKey: ['search', deferred],
    queryFn: () => get<SearchResults>(`/search${queryString({ q: deferred, limit: 10 })}`),
    enabled: capable && deferred.length > 0,
    staleTime: 30_000,
  });

  if (!capable) return <Navigate to="/tracks" replace />;

  const data = results.data;
  const empty =
    results.isSuccess &&
    data !== undefined &&
    data.tracks.length === 0 &&
    data.albums.length === 0 &&
    data.artists.length === 0;
  const hasQuery = deferred.length > 0;

  return (
    <div className="route search-page">
      <PageHeader
        title="Search"
        eyebrow={
          <>
            <span className="num">SEARCH</span> · full text
          </>
        }
        actions={
          <button
            type="button"
            className="pill pill-button search-palette-hint"
            onClick={openPalette}
          >
            <span className="sr-only">Open command palette</span>{' '}
            <Command className="ic-xs" aria-hidden />
            <span className="kbd">⌘</span>
            <span className="kbd">K</span>
          </button>
        }
      />

      <div className="search-hero">
        <div className="search-big">
          <Search className="ic" aria-hidden />
          <input
            value={query}
            autoFocus
            aria-label="Search"
            data-search-input
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                setQuery('');
              }
            }}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search tracks, albums, artists…"
          />
          <span className="kbd" aria-hidden>
            Esc
          </span>
        </div>
      </div>

      {results.error ? (
        <ErrorBanner
          message={errorMessage(results.error instanceof Error ? results.error.message : null)}
          onRetry={() => void results.refetch()}
        />
      ) : null}

      {results.isFetching && hasQuery ? <SkeletonRows count={6} /> : null}

      {!hasQuery ? (
        <section className="search-quick-section" aria-labelledby="search-browse-title">
          <h2 id="search-browse-title" className="t-title-md">
            Browse
          </h2>
          <nav className="search-quick" aria-label="Browse library">
            {QUICK_LINKS.map((entry) => {
              const Icon = entry.icon;
              return (
                <Link key={entry.to} to={entry.to} className="search-quick-link">
                  <span className="search-quick-icon" aria-hidden>
                    <Icon className="ic" />
                  </span>
                  <span>{entry.label}</span>
                </Link>
              );
            })}
          </nav>
        </section>
      ) : null}

      {empty ? (
        <EmptyState
          icon={<SearchX className="icon-xl" aria-hidden />}
          title={`No results for “${deferred}”`}
        />
      ) : null}

      {data && data.tracks.length > 0 ? (
        <section className="section">
          <div className="search-group-head">
            <h2 className="t-title-sm">
              <Music2 className="ic-sm" aria-hidden /> Tracks
            </h2>
            <span className="pill">{formatCount(data.tracks.length)}</span>
          </div>
          <TrackTable tracks={data.tracks} contextLabel="Search" label="Search tracks" />
        </section>
      ) : null}

      {data && data.albums.length > 0 ? (
        <section className="section">
          <div className="search-group-head">
            <h2 className="t-title-sm">
              <Disc3 className="ic-sm" aria-hidden /> Albums
            </h2>
            <span className="pill">{formatCount(data.albums.length)}</span>
          </div>
          <div className="search-albums">
            {data.albums.map((album) => (
              <Link key={album.id} className="sr-album" to={`/albums/${album.id}`}>
                <AlbumArtwork album={album} size="thumb" />
                <span className="sr-album-text">
                  <b>{album.title}</b>
                  <span>
                    {album.albumArtistName}
                    {album.year ? ` · ${album.year}` : ''}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {data && data.artists.length > 0 ? (
        <section className="section">
          <div className="search-group-head">
            <h2 className="t-title-sm">
              <MicVocal className="ic-sm" aria-hidden /> Artists
            </h2>
            <span className="pill">{formatCount(data.artists.length)}</span>
          </div>
          <ul className="search-artists">
            {data.artists.map((artist) => (
              <li key={artist.id}>
                <Link className="sr-artist" to={`/artists/${artist.id}`}>
                  <ArtistArtwork
                    name={artist.name}
                    seed={artist.id}
                    artistId={artist.id}
                    hasImage={artist.hasImage}
                    size="sm"
                  />
                  <span className="sr-artist-text">
                    <b>{artist.name}</b>
                    <span>{plural(artist.trackCount, 'track')}</span>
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

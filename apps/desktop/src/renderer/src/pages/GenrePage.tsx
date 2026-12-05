import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, ListPlus, Play, Tags } from 'lucide-react';
import type { Genre } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { plural } from '../lib/format';
import { usePlayer } from '../store/player';
import { useTrackFeed, flattenTracks } from '../hooks/useTracks';
import { TrackTable } from '../components/TrackTable';
import { Button, ErrorBanner, SkeletonRows } from '../components/ui';

export function GenrePage(): ReactNode {
  const { genreId = '' } = useParams();
  const navigate = useNavigate();
  const playQueue = usePlayer((state) => state.playQueue);
  const addToQueue = usePlayer((state) => state.addToQueue);

  const genres = useQuery({
    queryKey: ['genres', 'lookup'],
    queryFn: () => get<Page<Genre>>(`/genres${queryString({ limit: 200, sort: 'title' })}`),
    staleTime: 5 * 60_000,
  });
  const genre = genres.data?.items.find((item) => item.id === genreId);
  const tracks = useTrackFeed({ genreId, limit: 100 }, Boolean(genreId));
  const items = flattenTracks(tracks.data);

  if (genres.isPending) return <SkeletonRows count={8} />;
  if (genres.error || !genre) {
    return (
      <div className="route">
        <ErrorBanner message={errorMessage(genres.error instanceof Error ? genres.error.message : 'not_found')} />
        <Button variant="secondary" icon={<ChevronLeft className="icon" aria-hidden />} onClick={() => navigate(-1)}>
          Back
        </Button>
      </div>
    );
  }

  return (
    <div className="route">
      <header className="artist-head">
        <span className="artist-glyph" aria-hidden>
          <Tags className="icon-xl" />
        </span>
        <div className="album-meta-block">
          <span className="t-label-xs dim">Genre · {genre.slug}</span>
          <h1 className="t-display-md">{genre.name}</h1>
          <div className="facts">
            <span className="t-numeric-md">{plural(genre.trackCount, 'track')}</span>
          </div>
          <div className="head-actions">
            <Button
              variant="primary"
              icon={<Play className="icon" aria-hidden />}
              disabled={items.length === 0}
              onClick={() => playQueue(items, 0, genre.name)}
            >
              Play genre
            </Button>
            <Button
              variant="secondary"
              icon={<ListPlus className="icon" aria-hidden />}
              disabled={items.length === 0}
              onClick={() => {
                for (const track of items) addToQueue(track);
              }}
            >
              Add to queue
            </Button>
          </div>
        </div>
      </header>

      {tracks.error ? (
        <ErrorBanner
          message={errorMessage(tracks.error instanceof Error ? tracks.error.message : null)}
          onRetry={() => void tracks.refetch()}
        />
      ) : null}
      {tracks.isPending ? <SkeletonRows count={10} /> : null}
      {items.length > 0 ? (
        <TrackTable tracks={items} contextLabel={genre.name} label={`${genre.name} tracks`} />
      ) : null}
      {tracks.hasNextPage ? (
        <div className="load-more">
          <Button loading={tracks.isFetchingNextPage} onClick={() => void tracks.fetchNextPage()}>
            Load more
          </Button>
        </div>
      ) : null}
    </div>
  );
}

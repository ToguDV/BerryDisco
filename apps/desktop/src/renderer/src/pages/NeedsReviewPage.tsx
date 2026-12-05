import type { ReactNode } from 'react';
import { Diamond } from 'lucide-react';
import { errorMessage } from '../lib/errors';
import { formatCount } from '../lib/format';
import { useTrackFeed, flattenTracks } from '../hooks/useTracks';
import { TrackTable } from '../components/TrackTable';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

export function NeedsReviewPage(): ReactNode {
  const feed = useTrackFeed({ metadataConfidence: 'low', limit: 100 });
  const tracks = flattenTracks(feed.data);

  return (
    <div className="route">
      <PageHeader
        title="Needs review"
        facts={<span className="t-numeric-md">{formatCount(tracks.length)} tracks</span>}
      />
      {feed.error ? (
        <ErrorBanner
          message={errorMessage(feed.error instanceof Error ? feed.error.message : null)}
          onRetry={() => void feed.refetch()}
        />
      ) : null}
      {feed.isPending ? <SkeletonRows count={10} /> : null}
      {feed.isSuccess && tracks.length === 0 ? (
        <EmptyState icon={<Diamond className="icon-xl" aria-hidden />} title="Nothing to review" />
      ) : null}
      {tracks.length > 0 ? (
        <TrackTable tracks={tracks} contextLabel="Needs review" label="Needs review" />
      ) : null}
      {feed.hasNextPage ? (
        <div className="load-more">
          <Button loading={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
            Load more
          </Button>
        </div>
      ) : null}
    </div>
  );
}

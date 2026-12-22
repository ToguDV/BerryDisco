import type { ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, ListPlus, Play, Radio } from 'lucide-react';
import type { Album, Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatBytes, formatCount, formatDuration, formatSampleRate, plural } from '../lib/format';
import { usePlayer } from '../store/player';
import { hasRecommendations } from '../lib/recommendations';
import { canEnrichMetadata } from '../lib/capabilities';
import { useSessionState } from '../lib/session';
import { useRadio } from '../hooks/useRadio';
import { useEnrichmentPoll } from '../hooks/useEnrichmentPoll';
import { Artwork } from '../components/Artwork';
import { EnrichmentPanel } from '../components/EnrichmentPanel';
import { TrackTable } from '../components/TrackTable';
import { Button, ErrorBanner, SkeletonRows } from '../components/ui';

export function AlbumPage(): ReactNode {
  const { albumId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const playQueue = usePlayer((state) => state.playQueue);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const session = useSessionState();
  const showRadio = hasRecommendations(session?.serverInfo ?? undefined);
  const showEnrichment = canEnrichMetadata(session?.serverInfo);
  const enrichmentPoll = useEnrichmentPoll(showEnrichment, albumId);

  const album = useQuery({
    queryKey: ['album', albumId],
    queryFn: () => get<Album>(`/albums/${albumId}`),
    enabled: Boolean(albumId),
    retry: false,
    refetchInterval: (query) => enrichmentPoll(query.state.data?.enrichment != null),
  });

  const tracksQuery = useQuery({
    queryKey: ['album-tracks', albumId],
    queryFn: () => get<Page<Track>>(`/tracks${queryString({ albumId, limit: 200, sort: 'title' })}`),
    enabled: Boolean(albumId),
  });

  const tracks = [...(tracksQuery.data?.items ?? [])].sort((left, right) => {
    if (left.discNo !== right.discNo) return left.discNo - right.discNo;
    if (left.trackNo !== right.trackNo) return left.trackNo - right.trackNo;
    return left.title.localeCompare(right.title);
  });

  const radio = useRadio({ type: 'album', id: albumId }, album.data?.title ?? 'Radio');

  if (album.isPending || tracksQuery.isPending) return <SkeletonRows count={10} />;

  if (album.error || !album.data) {
    return (
      <div className="route">
        <ErrorBanner message={errorMessage(album.error instanceof Error ? album.error.message : 'not_found')} />
        <Button variant="secondary" icon={<ChevronLeft className="icon" aria-hidden />} onClick={() => navigate(-1)}>
          Back
        </Button>
      </div>
    );
  }

  const value = album.data;
  const lead = tracks[0];
  const totalSize = tracks.reduce((sum, track) => sum + track.fileSizeBytes, 0);
  const formats = [...new Set(tracks.map((track) => `${track.codec.toUpperCase()} ${formatSampleRate(track.sampleRateHz)}`))];

  return (
    <div className="route">
      <header className="album-head">
        {lead ? (
          <Artwork
            title={value.title}
            seed={value.id}
            trackId={lead.id}
            hasCover={lead.hasCover}
            albumCoverId={value.id}
            hasAlbumCover={!lead.hasCover && Boolean(value.enrichment?.cover)}
            size="detail"
          />
        ) : (
          <Artwork
            title={value.title}
            seed={value.id}
            albumCoverId={value.id}
            hasAlbumCover={Boolean(value.enrichment?.cover)}
            size="detail"
          />
        )}
        <div className="album-meta-block">
          <span className="t-label-xs dim">Album{value.year ? ` · ${value.year}` : ''}</span>
          <h1 className="t-display-md">{value.title}</h1>
          <Link to={`/artists/${value.albumArtistId}`} className="album-artist-link">
            {value.albumArtistName}
          </Link>
          <div className="facts">
            <span className="t-numeric-md">{plural(value.trackCount, 'track')}</span>
            <span className="dim">·</span>
            <span className="t-numeric-md">{formatDuration(value.durationMs)}</span>
            <span className="dim">·</span>
            <span className="t-numeric-md">{formatBytes(totalSize)}</span>
            {formats[0] ? (
              <>
                <span className="dim">·</span>
                <span className="t-numeric-md">{formats.join(' / ')}</span>
              </>
            ) : null}
          </div>
          <div className="head-actions">
            <Button
              variant="primary"
              icon={<Play className="icon" aria-hidden />}
              disabled={tracks.length === 0}
              onClick={() => playQueue(tracks, 0, value.title)}
            >
              Play
            </Button>
            {showRadio ? (
              <Button
                variant="secondary"
                icon={<Radio className="icon" aria-hidden />}
                loading={radio.isPending}
                onClick={() => radio.mutate()}
              >
                Play radio
              </Button>
            ) : null}
            <Button
              variant="secondary"
              icon={<ListPlus className="icon" aria-hidden />}
              disabled={tracks.length === 0}
              onClick={() => {
                for (const track of tracks) addToQueue(track);
              }}
            >
              Add to queue
            </Button>
          </div>
        </div>
      </header>

      {radio.error ? (
        <ErrorBanner
          message={errorMessage(radio.error instanceof Error ? radio.error.message : null)}
          onRetry={() => radio.mutate()}
        />
      ) : null}
      {tracksQuery.error ? (
        <ErrorBanner
          message={errorMessage(tracksQuery.error instanceof Error ? tracksQuery.error.message : null)}
          onRetry={() => void tracksQuery.refetch()}
        />
      ) : null}

      {showEnrichment ? (
        <EnrichmentPanel
          key={albumId}
          entityType="album"
          entityId={albumId}
          enrichment={value.enrichment ?? null}
          onEnriched={() => {
            void queryClient.invalidateQueries({ queryKey: ['album', albumId] });
          }}
        />
      ) : null}

      {tracks.length === 0 ? (
        <p className="t-body-md dim">{formatCount(0)} tracks</p>
      ) : (
        <TrackTable tracks={tracks} contextLabel={value.title} label={value.title} showAlbum={false} />
      )}
    </div>
  );
}

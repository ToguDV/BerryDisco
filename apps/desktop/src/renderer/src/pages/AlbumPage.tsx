import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, ListPlus, Play } from 'lucide-react';
import type { Album, Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatBytes, formatCount, formatDuration, formatSampleRate, plural } from '../lib/format';
import { usePlayer } from '../store/player';
import { Artwork } from '../components/Artwork';
import { TrackTable } from '../components/TrackTable';
import { Button, ErrorBanner, SkeletonRows } from '../components/ui';

export function AlbumPage(): ReactNode {
  const { albumId = '' } = useParams();
  const navigate = useNavigate();
  const playQueue = usePlayer((state) => state.playQueue);
  const addToQueue = usePlayer((state) => state.addToQueue);

  const album = useQuery({
    queryKey: ['album', albumId],
    queryFn: () => get<Album>(`/albums/${albumId}`),
    enabled: Boolean(albumId),
    retry: false,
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
            size="detail"
          />
        ) : (
          <Artwork title={value.title} seed={value.id} size="detail" />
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

      {tracksQuery.error ? (
        <ErrorBanner
          message={errorMessage(tracksQuery.error instanceof Error ? tracksQuery.error.message : null)}
          onRetry={() => void tracksQuery.refetch()}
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

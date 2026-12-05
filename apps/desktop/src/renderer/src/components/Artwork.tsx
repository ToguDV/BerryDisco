import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Album, Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { artworkIndex, coverUrl, monogram } from '../lib/media';
import { useMediaBaseUrl } from '../lib/session';
import { cx } from './ui';

type ArtworkSize = 'thumb' | 'row' | 'card' | 'detail';

interface ArtworkProps {
  title: string;
  seed: string;
  trackId?: string | null;
  hasCover?: boolean;
  size: ArtworkSize;
  className?: string;
}

export function Artwork({
  title,
  seed,
  trackId,
  hasCover = false,
  size,
  className,
}: ArtworkProps): ReactNode {
  const mediaBaseUrl = useMediaBaseUrl();
  const [failed, setFailed] = useState(false);
  const src = hasCover && trackId ? coverUrl(mediaBaseUrl, trackId) : null;
  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImage = Boolean(src) && !failed;

  return (
    <div
      className={cx('art', `art-${size}`, `artwork-${artworkIndex(seed)}`, className)}
      aria-hidden
    >
      {showImage && src ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(true)} />
      ) : (
        <span className="art-monogram">{monogram(title)}</span>
      )}
    </div>
  );
}

export function AlbumArtwork({
  album,
  size,
  className,
}: {
  album: Album;
  size: ArtworkSize;
  className?: string;
}): ReactNode {
  const mediaBaseUrl = useMediaBaseUrl();
  const query = useQuery({
    queryKey: ['album-cover', album.id],
    queryFn: () =>
      get<Page<Track>>(
        `/tracks${queryString({ albumId: album.id, limit: 1, sort: 'title' })}`,
      ),
    enabled: album.hasCover && Boolean(mediaBaseUrl),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const track = query.data?.items[0];
  return (
    <Artwork
      title={album.title}
      seed={album.id}
      size={size}
      trackId={track?.id}
      hasCover={album.hasCover}
      className={className}
    />
  );
}

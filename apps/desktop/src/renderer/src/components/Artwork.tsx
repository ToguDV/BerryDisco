import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Album } from '@berrydisco/contracts';
import {
  albumRepresentativeTrackKey,
  fetchAlbumRepresentativeTrack,
} from '../lib/album-cover';
import { albumCoverUrl, artistImageUrl, artworkIndex, coverUrl, monogram } from '../lib/media';
import { useMediaBaseUrl } from '../lib/session';
import { cx } from './ui';

type ArtworkSize = 'thumb' | 'row' | 'card' | 'detail' | 'fill';

interface ArtworkProps {
  title: string;
  seed: string;
  trackId?: string | null;
  hasCover?: boolean;
  albumCoverId?: string | null;
  hasAlbumCover?: boolean;
  size: ArtworkSize;
  className?: string;
  /** Optional style hook for artwork-derived custom properties (values come from tokens). */
  style?: React.CSSProperties;
}

/**
 * Album/track cover with a deterministic generative fallback. Real cover bytes travel through
 * the authenticated loopback media proxy; the fallback is token-coloured so no literal value
 * enters the component.
 */
export function Artwork({
  title,
  seed,
  trackId,
  hasCover = false,
  albumCoverId,
  hasAlbumCover = false,
  size,
  className,
  style,
}: ArtworkProps): ReactNode {
  const mediaBaseUrl = useMediaBaseUrl();
  const [failed, setFailed] = useState(false);
  const src =
    hasCover && trackId
      ? coverUrl(mediaBaseUrl, trackId)
      : hasAlbumCover && albumCoverId
        ? albumCoverUrl(mediaBaseUrl, albumCoverId)
        : null;
  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImage = Boolean(src) && !failed;

  return (
    <div
      className={cx('art', 'cover', `art-${size}`, `artwork-${artworkIndex(seed)}`, className)}
      aria-hidden
      style={style}
    >
      {showImage && src ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(true)} />
      ) : (
        <span className="art-monogram">{monogram(title)}</span>
      )}
    </div>
  );
}

export function ArtistArtwork({
  name,
  seed,
  artistId,
  hasImage = false,
  className,
  size = 'row',
}: {
  name: string;
  seed: string;
  artistId: string;
  hasImage?: boolean;
  className?: string;
  size?: 'sm' | 'row' | 'lg' | 'fill';
}): ReactNode {
  const mediaBaseUrl = useMediaBaseUrl();
  const [failed, setFailed] = useState(false);
  const src = hasImage ? artistImageUrl(mediaBaseUrl, artistId) : null;
  useEffect(() => {
    setFailed(false);
  }, [src]);
  const showImage = Boolean(src) && !failed;
  return (
    <div
      className={cx(
        'av',
        'artist-glyph',
        `artwork-${artworkIndex(seed)}`,
        `av-${size}`,
        className,
      )}
      aria-hidden
    >
      {showImage && src ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(true)} />
      ) : (
        <span className="art-monogram">{monogram(name)}</span>
      )}
    </div>
  );
}

export function AlbumArtwork({
  album,
  size,
  className,
}: {
  /** Minimal album shape so stats/list rows can reuse the component without a full `Album`. */
  album: Pick<Album, 'id' | 'title' | 'hasCover'> & { enrichment?: Album['enrichment'] };
  size: ArtworkSize;
  className?: string;
}): ReactNode {
  const mediaBaseUrl = useMediaBaseUrl();
  // `Album.hasCover` is the embedded-cover flag (`albums.cover_sha256`), while the album-cover
  // route only serves cached external enrichment covers. Embedded covers are reached through
  // a representative track's `/tracks/{id}/cover` (ADR-0029) instead of a guaranteed 404.
  const representative = useQuery({
    queryKey: albumRepresentativeTrackKey(album.id),
    queryFn: () => fetchAlbumRepresentativeTrack(album.id),
    enabled: Boolean(album.hasCover && mediaBaseUrl),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const embeddedTrackId = album.hasCover ? (representative.data?.id ?? null) : null;
  const hasEmbeddedCover = Boolean(album.hasCover && embeddedTrackId);
  const hasExternalCover = Boolean(!album.hasCover && album.enrichment?.cover);
  return (
    <Artwork
      title={album.title}
      seed={album.id}
      size={size}
      trackId={embeddedTrackId}
      hasCover={hasEmbeddedCover}
      albumCoverId={album.id}
      hasAlbumCover={hasExternalCover}
      className={className}
    />
  );
}

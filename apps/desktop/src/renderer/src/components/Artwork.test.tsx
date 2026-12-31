// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Album, Track } from '@berrydisco/contracts';
import { AlbumArtwork, Artwork, ArtistArtwork, TrackArtwork } from './Artwork';

const media = vi.hoisted(() => ({ baseUrl: 'http://127.0.0.1:4321/secret' as string | null }));
const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return { ...actual, get: api.get };
});

vi.mock('../lib/session', () => ({
  useMediaBaseUrl: () => media.baseUrl,
}));

function albumFixture(extra: Partial<Album> = {}): Album {
  return {
    id: 'album-1',
    title: 'Selected Album',
    albumArtistId: 'artist-1',
    albumArtistName: 'Aphex Twin',
    year: 1992,
    trackCount: 1,
    durationMs: 180_000,
    addedAt: '2026-12-10T00:00:00Z',
    hasCover: false,
    hasExternalCover: false,
    ...extra,
  };
}

function trackFixture(extra: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    title: 'Xtal',
    albumId: 'album-1',
    albumTitle: 'Selected Album',
    albumArtistId: 'artist-1',
    albumArtistName: 'Aphex Twin',
    artists: [{ id: 'artist-1', name: 'Aphex Twin' }],
    genreId: null,
    genreSlug: null,
    genreName: null,
    trackNo: 1,
    discNo: 1,
    year: 1992,
    durationMs: 293_000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 900,
    bitrateMode: 'lossless',
    sampleRateHz: 44_100,
    channels: 2,
    fileSizeBytes: 30_000_000,
    sha256: 'b'.repeat(64),
    metadataConfidence: 'high',
    tagWriteStatus: 'none',
    tagWriteError: null,
    playCount: 0,
    lastPlayedAt: null,
    addedAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T00:00:00Z',
    hasCover: false,
    hasExternalCover: false,
    ...extra,
  };
}

function renderAlbumArtwork(album: Album): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <AlbumArtwork album={album} size="fill" />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  api.get.mockReset();
  media.baseUrl = 'http://127.0.0.1:4321/secret';
});

describe('ArtistArtwork', () => {
  it('loads the cached artist image through the authenticated media proxy when available', () => {
    render(
      <ArtistArtwork name="Aphex Twin" seed="artist-1" artistId="artist-1" hasImage />,
    );
    const image = document.querySelector('img');
    expect(image?.getAttribute('src')).toBe('http://127.0.0.1:4321/secret/artist-image/artist-1');
    expect(document.querySelector('.art-monogram')).toBeNull();
  });

  it('falls back to the monogram when the image is absent or fails to load', () => {
    const { rerender } = render(
      <ArtistArtwork name="Aphex Twin" seed="artist-1" artistId="artist-1" />,
    );
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('A')).toBeTruthy();

    rerender(<ArtistArtwork name="Aphex Twin" seed="artist-1" artistId="artist-1" hasImage />);
    const image = document.querySelector('img');
    expect(image).toBeTruthy();
    fireEvent.error(image!);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('A')).toBeTruthy();
  });

  it('falls back to the monogram when there is no media base URL', () => {
    media.baseUrl = null;
    render(
      <ArtistArtwork name="Aphex Twin" seed="artist-1" artistId="artist-1" hasImage />,
    );
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('A')).toBeTruthy();
  });
});

describe('album cover artwork', () => {
  it('uses the cached external cover when there is no embedded cover', () => {
    render(
      <Artwork
        title="Selected Album"
        seed="album-1"
        albumCoverId="album-1"
        hasAlbumCover
        size="detail"
      />,
    );
    expect(document.querySelector('img')?.getAttribute('src')).toBe(
      'http://127.0.0.1:4321/secret/album-cover/album-1',
    );
  });
});

describe('AlbumArtwork embedded covers', () => {
  it('resolves an embedded cover through its representative track, never the enrichment route', async () => {
    api.get.mockResolvedValueOnce({
      items: [{ id: 'track-1', title: 'Xtal', hasCover: true }],
      nextCursor: null,
      total: 1,
    });
    renderAlbumArtwork(albumFixture({ hasCover: true }));

    await waitFor(() =>
      expect(document.querySelector('img')?.getAttribute('src')).toBe(
        'http://127.0.0.1:4321/secret/cover/track-1',
      ),
    );
    expect(api.get).toHaveBeenCalledWith('/tracks?albumId=album-1&limit=1&sort=title');
    expect(document.querySelector('img')?.getAttribute('src')).not.toContain('/album-cover/');
  });

  it('uses the cached external cover only when the album has no embedded cover', async () => {
    renderAlbumArtwork(albumFixture({ hasCover: false, hasExternalCover: true }));

    expect(document.querySelector('img')?.getAttribute('src')).toBe(
      'http://127.0.0.1:4321/secret/album-cover/album-1',
    );
    expect(api.get).not.toHaveBeenCalled();
  });
});

describe('TrackArtwork', () => {
  it('uses the embedded cover when the track has one', () => {
    render(<TrackArtwork track={trackFixture({ hasCover: true })} size="thumb" />);
    expect(document.querySelector('img')?.getAttribute('src')).toBe(
      'http://127.0.0.1:4321/secret/cover/track-1',
    );
  });

  it('falls back to the album external cover when the track has no embedded art', () => {
    render(
      <TrackArtwork
        track={trackFixture({ hasCover: false, hasExternalCover: true })}
        size="thumb"
      />,
    );
    expect(document.querySelector('img')?.getAttribute('src')).toBe(
      'http://127.0.0.1:4321/secret/album-cover/album-1',
    );
    expect(document.querySelector('.art-monogram')).toBeNull();
  });

  it('shows the monogram when neither the track nor its album has art', () => {
    render(<TrackArtwork track={trackFixture()} size="thumb" />);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('X')).toBeTruthy();
  });
});

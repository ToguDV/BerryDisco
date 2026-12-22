// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Artwork, ArtistArtwork } from './Artwork';

const media = vi.hoisted(() => ({ baseUrl: 'http://127.0.0.1:4321/secret' as string | null }));

vi.mock('../lib/session', () => ({
  useMediaBaseUrl: () => media.baseUrl,
}));

afterEach(() => {
  cleanup();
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

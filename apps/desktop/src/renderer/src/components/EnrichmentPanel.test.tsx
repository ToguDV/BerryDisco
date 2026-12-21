// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AlbumEnrichment,
  ArtistEnrichment,
  TrackEnrichment,
} from '@berrydisco/contracts';
import { EnrichmentPanel } from './EnrichmentPanel';

const api = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock('../lib/api', () => ({
  request: api.request,
}));

const artistEnrichment: ArtistEnrichment = {
  source: 'musicbrainz',
  musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
  name: 'Aphex Twin',
  sortName: 'Aphex Twin',
  type: 'Person',
  area: 'Cornwall',
  beginDate: '1971-08-18',
  endDate: null,
  disambiguation: null,
  tags: ['ambient', 'electronic', 'idm'],
  fetchedAt: '2026-12-14T10:15:00Z',
};

const albumEnrichment: AlbumEnrichment = {
  source: 'musicbrainz',
  musicbrainzId: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
  title: 'Selected Ambient Works 85-92',
  artistCredit: 'Aphex Twin',
  firstReleaseDate: '1992-02-12',
  primaryType: 'Album',
  secondaryTypes: ['Compilation'],
  tags: ['ambient', 'electronic'],
  fetchedAt: '2026-12-14T10:16:00Z',
};

const trackEnrichment: TrackEnrichment = {
  source: 'musicbrainz',
  musicbrainzId: '5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d',
  title: 'Xtal',
  artistCredit: 'Aphex Twin',
  lengthMs: 293_000,
  firstReleaseDate: '1992-02-12',
  isrcs: ['GBBPJ9200001'],
  tags: ['ambient', 'electronic'],
  fetchedAt: '2026-12-14T10:17:00Z',
};

beforeEach(() => {
  api.request.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('EnrichmentPanel', () => {
  it('renders artist facts only, skipping null facts, with no external links', () => {
    render(
      <EnrichmentPanel
        entityType="artist"
        entityId="artist-1"
        enrichment={artistEnrichment}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Metadata' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh from MusicBrainz' })).toBeTruthy();
    expect(screen.getByText('Type')).toBeTruthy();
    expect(screen.getByText('Person')).toBeTruthy();
    expect(screen.getByText('Area')).toBeTruthy();
    expect(screen.getByText('Cornwall')).toBeTruthy();
    expect(screen.getByText('Begin')).toBeTruthy();
    expect(screen.getByText('1971-08-18')).toBeTruthy();
    expect(screen.getByText('Tags')).toBeTruthy();
    expect(screen.getByText('ambient, electronic, idm')).toBeTruthy();
    expect(screen.queryByText('End')).toBeNull();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('renders album facts', () => {
    render(
      <EnrichmentPanel entityType="album" entityId="album-1" enrichment={albumEnrichment} />,
    );

    expect(screen.getByText('First release')).toBeTruthy();
    expect(screen.getByText('1992-02-12')).toBeTruthy();
    expect(screen.getByText('Type')).toBeTruthy();
    expect(screen.getByText('Album')).toBeTruthy();
    expect(screen.getByText('Secondary types')).toBeTruthy();
    expect(screen.getByText('Compilation')).toBeTruthy();
    expect(screen.getByText('Tags')).toBeTruthy();
    expect(screen.getByText('ambient, electronic')).toBeTruthy();
    expect(screen.getByText('Artist credit')).toBeTruthy();
    expect(screen.getByText('Aphex Twin')).toBeTruthy();
  });

  it('renders track facts with formatted length and ISRCs', () => {
    render(
      <EnrichmentPanel entityType="track" entityId="track-1" enrichment={trackEnrichment} />,
    );

    expect(screen.getByText('First release')).toBeTruthy();
    expect(screen.getByText('1992-02-12')).toBeTruthy();
    expect(screen.getByText('Length')).toBeTruthy();
    expect(screen.getByText('4:53')).toBeTruthy();
    expect(screen.getByText('ISRCs')).toBeTruthy();
    expect(screen.getByText('GBBPJ9200001')).toBeTruthy();
    expect(screen.getByText('Tags')).toBeTruthy();
    expect(screen.getByText('ambient, electronic')).toBeTruthy();
    expect(screen.getByText('Artist credit')).toBeTruthy();
    expect(screen.getByText('Aphex Twin')).toBeTruthy();
  });

  it('posts to the entity enrich route, shows loading, then updates facts and label', async () => {
    let resolveRequest: (value: ArtistEnrichment) => void = () => undefined;
    api.request.mockReturnValue(
      new Promise<ArtistEnrichment>((resolve) => {
        resolveRequest = resolve;
      }),
    );
    const onEnriched = vi.fn();
    render(
      <EnrichmentPanel
        entityType="artist"
        entityId="artist-1"
        enrichment={null}
        onEnriched={onEnriched}
      />,
    );

    const button = screen.getByRole('button', { name: 'Fetch from MusicBrainz' });
    expect(screen.queryByText('Type')).toBeNull();
    fireEvent.click(button);

    expect(api.request).toHaveBeenCalledWith('POST', '/artists/artist-1/enrich');
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));

    resolveRequest(artistEnrichment);
    expect(await screen.findByRole('button', { name: 'Refresh from MusicBrainz' })).toBeTruthy();
    expect(screen.getByText('Cornwall')).toBeTruthy();
    expect(onEnriched).toHaveBeenCalledWith(artistEnrichment);
  });

  it.each([
    ['album', '/albums/album-1/enrich'],
    ['track', '/tracks/track-1/enrich'],
  ] as const)('posts to the %s enrich route on success', async (entityType, path) => {
    const payload = entityType === 'album' ? albumEnrichment : trackEnrichment;
    api.request.mockResolvedValue(payload);
    render(
      <EnrichmentPanel entityType={entityType} entityId={`${entityType}-1`} enrichment={null} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fetch from MusicBrainz' }));

    await waitFor(() => expect(api.request).toHaveBeenCalledWith('POST', path));
    expect(await screen.findByText(entityType === 'album' ? 'Compilation' : 'GBBPJ9200001')).toBeTruthy();
  });

  it('maps not_found to a single no-match line', async () => {
    api.request.mockRejectedValue(new Error('not_found'));
    render(
      <EnrichmentPanel entityType="artist" entityId="artist-1" enrichment={null} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fetch from MusicBrainz' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(await screen.findByText('No MusicBrainz match was found.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fetch from MusicBrainz' })).toBeTruthy();
  });

  it('maps service_unavailable to MusicBrainz did not answer', async () => {
    api.request.mockRejectedValue(new Error('service_unavailable'));
    render(
      <EnrichmentPanel entityType="album" entityId="album-1" enrichment={null} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fetch from MusicBrainz' }));

    expect(await screen.findByText('MusicBrainz did not answer.')).toBeTruthy();
  });

  it('falls back to the shared error copy for other failures', async () => {
    api.request.mockRejectedValue(new Error('internal_error'));
    render(
      <EnrichmentPanel entityType="track" entityId="track-1" enrichment={null} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fetch from MusicBrainz' }));

    expect(await screen.findByText('The server could not complete that.')).toBeTruthy();
  });

  it('resets facts and errors when the entity changes', async () => {
    api.request.mockRejectedValueOnce(new Error('not_found'));
    const { rerender } = render(
      <EnrichmentPanel entityType="artist" entityId="artist-1" enrichment={artistEnrichment} />,
    );

    expect(screen.getByText('Cornwall')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh from MusicBrainz' }));
    expect(await screen.findByText('No MusicBrainz match was found.')).toBeTruthy();

    rerender(
      <EnrichmentPanel entityType="album" entityId="album-2" enrichment={albumEnrichment} />,
    );

    expect(screen.queryByText('Cornwall')).toBeNull();
    expect(screen.queryByText('No MusicBrainz match was found.')).toBeNull();
    expect(screen.getByText('Compilation')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh from MusicBrainz' })).toBeTruthy();

    rerender(<EnrichmentPanel entityType="album" entityId="album-3" enrichment={null} />);
    expect(screen.queryByText('Compilation')).toBeNull();
    expect(screen.getByRole('button', { name: 'Fetch from MusicBrainz' })).toBeTruthy();
  });

  it('ignores an in-flight response from the previous entity after entityId changes', async () => {
    let resolveFirst: (value: ArtistEnrichment) => void = () => undefined;
    api.request.mockImplementationOnce(
      () =>
        new Promise<ArtistEnrichment>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const onFirstEnriched = vi.fn();
    const onSecondEnriched = vi.fn();
    const { rerender } = render(
      <EnrichmentPanel
        entityType="artist"
        entityId="artist-1"
        enrichment={null}
        onEnriched={onFirstEnriched}
      />,
    );

    const button = screen.getByRole('button', { name: 'Fetch from MusicBrainz' });
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));
    expect(api.request).toHaveBeenCalledWith('POST', '/artists/artist-1/enrich');

    rerender(
      <EnrichmentPanel
        entityType="album"
        entityId="album-2"
        enrichment={null}
        onEnriched={onSecondEnriched}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Fetch from MusicBrainz' }).getAttribute('aria-busy'),
    ).toBeNull();

    await act(async () => {
      resolveFirst(artistEnrichment);
    });

    expect(onFirstEnriched).not.toHaveBeenCalled();
    expect(onSecondEnriched).not.toHaveBeenCalled();
    expect(screen.queryByText('Cornwall')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Fetch from MusicBrainz' })).toBeTruthy();
  });

  it('ignores an in-flight error from the previous entity after entityId changes', async () => {
    let rejectFirst: (error: Error) => void = () => undefined;
    api.request.mockImplementationOnce(
      () =>
        new Promise<ArtistEnrichment>((_resolve, reject) => {
          rejectFirst = reject;
        }),
    );
    const { rerender } = render(
      <EnrichmentPanel entityType="artist" entityId="artist-1" enrichment={null} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fetch from MusicBrainz' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Fetch from MusicBrainz' }).getAttribute('aria-busy'),
      ).toBe('true'),
    );

    rerender(
      <EnrichmentPanel entityType="artist" entityId="artist-2" enrichment={null} />,
    );

    await act(async () => {
      rejectFirst(new Error('not_found'));
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('No MusicBrainz match was found.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Fetch from MusicBrainz' }).getAttribute('aria-busy')).toBeNull();
  });
});

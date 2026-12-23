// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

function fact(label: string): HTMLElement {
  const container = screen.getByText(label).closest('.metadata-fact');
  if (!(container instanceof HTMLElement)) throw new Error(`Missing metadata fact: ${label}`);
  return container;
}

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
    expect(screen.getByRole('button', { name: 'Refresh metadata' })).toBeTruthy();
    expect(screen.getByText('Type')).toBeTruthy();
    expect(screen.getByText('Person')).toBeTruthy();
    expect(screen.getByText('Area')).toBeTruthy();
    expect(screen.getByText('Cornwall')).toBeTruthy();
    expect(screen.getByText('Begin')).toBeTruthy();
    expect(screen.getByText('1971-08-18')).toBeTruthy();
    expect(screen.getByText('Tags')).toBeTruthy();
    expect(within(fact('Tags')).getByText('ambient')).toBeTruthy();
    expect(within(fact('Tags')).getByText('electronic')).toBeTruthy();
    expect(within(fact('Tags')).getByText('idm')).toBeTruthy();
    expect(screen.queryByText('End')).toBeNull();
    expect(screen.queryByText('Description')).toBeNull();
    expect(screen.queryByText('Aliases')).toBeNull();
    expect(screen.queryByText('Genres')).toBeNull();
    expect(screen.queryByText('Members')).toBeNull();
    expect(screen.queryByText('Links')).toBeNull();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    const text = screen.getByRole('heading', { name: 'Metadata' }).closest('section')?.textContent ?? '';
    expect(text).not.toMatch(/automatic|background|will be|click/i);
  });

  it('renders artist biography, aliases, genres, members and safe external links', () => {
    render(
      <EnrichmentPanel
        entityType="artist"
        entityId="artist-1"
        enrichment={{
          ...artistEnrichment,
          description: 'Richard David James is an English electronic musician.',
          wikipediaUrl: 'https://en.wikipedia.org/wiki/Aphex_Twin',
          aliases: ['AFX', 'Richard D. James'],
          genres: ['ambient', 'idm'],
          members: ['Richard D. James'],
          links: [
            { type: 'wikipedia', url: 'https://en.wikipedia.org/wiki/Aphex_Twin' },
            { type: 'spotify', url: 'https://open.spotify.com/artist/1234' },
            { type: 'homepage', url: 'https://www.aphextwin.com/' },
            { type: 'discogs', url: 'https://www.discogs.com/artist/1234' },
            { type: 'bad', url: 'javascript:alert(1)' },
            { type: 'credentialed', url: 'https://user:pass@example.com/x' },
          ],
          image: { contentType: 'image/jpeg', sha256: 'a'.repeat(64) },
        }}
      />,
    );

    expect(
      screen.getByText('Richard David James is an English electronic musician.'),
    ).toBeTruthy();
    expect(within(fact('Aliases')).getByText('AFX')).toBeTruthy();
    expect(within(fact('Aliases')).getByText('Richard D. James')).toBeTruthy();
    expect(within(fact('Genres')).getByText('ambient')).toBeTruthy();
    expect(within(fact('Genres')).getByText('idm')).toBeTruthy();
    expect(within(fact('Members')).getByText('Richard D. James')).toBeTruthy();
    expect(screen.getByText('Links')).toBeTruthy();
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://en.wikipedia.org/wiki/Aphex_Twin',
      'https://open.spotify.com/artist/1234',
      'https://www.discogs.com/artist/1234',
    ]);
    expect(screen.getByRole('link', { name: 'wikipedia' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'discogs' })).toBeTruthy();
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
    expect(within(fact('Tags')).getByText('ambient')).toBeTruthy();
    expect(within(fact('Tags')).getByText('electronic')).toBeTruthy();
    expect(screen.getByText('Artist credit')).toBeTruthy();
    expect(screen.getByText('Aphex Twin')).toBeTruthy();
  });

  it('renders album genres and release-group links', () => {
    render(
      <EnrichmentPanel
        entityType="album"
        entityId="album-1"
        enrichment={{
          ...albumEnrichment,
          genres: ['ambient', 'idm'],
          links: [{ type: 'discogs', url: 'https://www.discogs.com/master/1' }],
        }}
      />,
    );
    expect(screen.getByText('Genres')).toBeTruthy();
    expect(within(fact('Genres')).getByText('ambient')).toBeTruthy();
    expect(within(fact('Genres')).getByText('idm')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'discogs' }).getAttribute('href')).toBe(
      'https://www.discogs.com/master/1',
    );
  });

  it('renders track genres', () => {
    render(
      <EnrichmentPanel
        entityType="track"
        entityId="track-1"
        enrichment={{ ...trackEnrichment, genres: ['ambient', 'idm'] }}
      />,
    );
    expect(screen.getByText('Genres')).toBeTruthy();
    expect(within(fact('Genres')).getByText('ambient')).toBeTruthy();
    expect(within(fact('Genres')).getByText('idm')).toBeTruthy();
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
    expect(within(fact('Tags')).getByText('ambient')).toBeTruthy();
    expect(within(fact('Tags')).getByText('electronic')).toBeTruthy();
    expect(screen.getByText('Artist credit')).toBeTruthy();
    expect(screen.getByText('Aphex Twin')).toBeTruthy();
  });

  it('shows a compact empty state with no action while enrichment is missing', () => {
    render(<EnrichmentPanel entityType="artist" entityId="artist-1" enrichment={null} />);

    expect(screen.getByRole('heading', { name: 'Metadata' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Refresh metadata/ })).toBeNull();
    expect(document.querySelector('.skeleton-row')).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'Metadata' }).closest('section')?.textContent?.trim(),
    ).toBe('Metadata');
  });

  it('refreshes through the entity enrich route, shows loading, then updates facts', async () => {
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
        enrichment={artistEnrichment}
        onEnriched={onEnriched}
      />,
    );

    const button = screen.getByRole('button', { name: 'Refresh metadata' });
    fireEvent.click(button);

    expect(api.request).toHaveBeenCalledWith('POST', '/artists/artist-1/enrich');
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));

    resolveRequest(artistEnrichment);
    expect(await screen.findByText('Cornwall')).toBeTruthy();
    expect(onEnriched).toHaveBeenCalledWith(artistEnrichment);
    expect(button.getAttribute('aria-busy')).toBeNull();
  });

  it.each([
    ['album', '/albums/album-1/enrich', albumEnrichment],
    ['track', '/tracks/track-1/enrich', trackEnrichment],
  ] as const)('refreshes the %s enrich route', async (entityType, path, payload) => {
    api.request.mockResolvedValue(payload);
    render(
      <EnrichmentPanel
        entityType={entityType}
        entityId={`${entityType}-1`}
        enrichment={payload}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Refresh metadata' }));

    await waitFor(() => expect(api.request).toHaveBeenCalledWith('POST', path));
  });

  it('maps not_found to a single no-match line', async () => {
    api.request.mockRejectedValue(new Error('not_found'));
    render(
      <EnrichmentPanel entityType="artist" entityId="artist-1" enrichment={artistEnrichment} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Refresh metadata' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(await screen.findByText('No metadata match was found.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh metadata' })).toBeTruthy();
  });

  it('maps service_unavailable to Metadata provider did not answer', async () => {
    api.request.mockRejectedValue(new Error('service_unavailable'));
    render(
      <EnrichmentPanel entityType="album" entityId="album-1" enrichment={albumEnrichment} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Refresh metadata' }));

    expect(await screen.findByText('Metadata provider did not answer.')).toBeTruthy();
  });

  it('falls back to the shared error copy for other failures', async () => {
    api.request.mockRejectedValue(new Error('internal_error'));
    render(
      <EnrichmentPanel entityType="track" entityId="track-1" enrichment={trackEnrichment} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Refresh metadata' }));

    expect(await screen.findByText('The server could not complete that.')).toBeTruthy();
  });

  it('resets facts and errors when the entity changes', async () => {
    api.request.mockRejectedValueOnce(new Error('not_found'));
    const { rerender } = render(
      <EnrichmentPanel entityType="artist" entityId="artist-1" enrichment={artistEnrichment} />,
    );

    expect(screen.getByText('Cornwall')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh metadata' }));
    expect(await screen.findByText('No metadata match was found.')).toBeTruthy();

    rerender(
      <EnrichmentPanel entityType="album" entityId="album-2" enrichment={albumEnrichment} />,
    );

    expect(screen.queryByText('Cornwall')).toBeNull();
    expect(screen.queryByText('No metadata match was found.')).toBeNull();
    expect(screen.getByText('Compilation')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh metadata' })).toBeTruthy();

    rerender(<EnrichmentPanel entityType="album" entityId="album-3" enrichment={null} />);
    expect(screen.queryByText('Compilation')).toBeNull();
    expect(screen.queryByRole('button', { name: /Refresh metadata/ })).toBeNull();
    expect(document.querySelector('.skeleton-row')).toBeTruthy();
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
        enrichment={artistEnrichment}
        onEnriched={onFirstEnriched}
      />,
    );

    const button = screen.getByRole('button', { name: 'Refresh metadata' });
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));
    expect(api.request).toHaveBeenCalledWith('POST', '/artists/artist-1/enrich');

    rerender(
      <EnrichmentPanel
        entityType="album"
        entityId="album-2"
        enrichment={albumEnrichment}
        onEnriched={onSecondEnriched}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Refresh metadata' }).getAttribute('aria-busy'),
    ).toBeNull();

    await act(async () => {
      resolveFirst(artistEnrichment);
    });

    expect(onFirstEnriched).not.toHaveBeenCalled();
    expect(onSecondEnriched).not.toHaveBeenCalled();
    expect(screen.queryByText('Cornwall')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Compilation')).toBeTruthy();
  });

  it('ignores non-contract field shapes from a corrupt cached payload without crashing', () => {
    render(
      <EnrichmentPanel
        entityType="artist"
        entityId="artist-1"
        enrichment={
          {
            ...artistEnrichment,
            description: 123,
            tags: { bad: true },
            aliases: { bad: true },
            links: 'not-an-array',
            wikipediaUrl: 'javascript:alert(1)',
            image: 'not-an-object',
          } as unknown as ArtistEnrichment
        }
      />,
    );

    expect(screen.getByRole('heading', { name: 'Metadata' })).toBeTruthy();
    expect(screen.getByText('Person')).toBeTruthy();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryByText('Tags')).toBeNull();
    expect(screen.queryByText('Aliases')).toBeNull();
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
      <EnrichmentPanel entityType="artist" entityId="artist-1" enrichment={artistEnrichment} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Refresh metadata' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh metadata' }).getAttribute('aria-busy'),
      ).toBe('true'),
    );

    rerender(<EnrichmentPanel entityType="artist" entityId="artist-2" enrichment={null} />);

    await act(async () => {
      rejectFirst(new Error('not_found'));
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('No metadata match was found.')).toBeNull();
    expect(screen.queryByRole('button', { name: /Refresh metadata/ })).toBeNull();
  });

  it('shows Deezer popularity counters when present and keeps fallback rows readable', () => {
    render(
      <EnrichmentPanel
        entityType="artist"
        entityId="artist-1"
        enrichment={{
          ...artistEnrichment,
          source: 'deezer',
          musicbrainzId: null,
          deezerId: 580,
          popularity: { fans: 593452, albums: 43, source: 'deezer' },
          description: 'Biography from Wikipedia.',
          descriptionSource: 'wikipedia',
        }}
      />,
    );
    expect(screen.getByText('Fans')).toBeTruthy();
    expect(screen.getByText('593,452')).toBeTruthy();
    expect(screen.getByText('43')).toBeTruthy();
    expect(screen.getByText('Biography from Wikipedia.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh metadata' })).toBeTruthy();
  });

});

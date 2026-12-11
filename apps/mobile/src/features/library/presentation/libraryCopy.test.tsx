/**
 * The library half of the i18n gate, the regression for the pass that moved this feature's copy
 * into `en.json` (`ARCHITECTURE.md` §10, `DESIGN_SYSTEM.md` §11 item 10).
 *
 * `src/i18n/i18n.test.ts` scans only the folders that pass owns; a feature that adds copy after
 * its own pass would otherwise be caught by nothing until the next sweep. Four things are
 * checked: the namespace exists and has no empty leaf, every `t` key the folder calls resolves,
 * no presentation file carries a literal in a copy-bearing position (a copy prop, a bare text
 * node, a track-detail fact label), and the track-detail facts really come from the table.
 *
 * The literal checks fail on the source as it was before the pass (`title="Library empty"`,
 * `{ label: 'Album', value: … }`), and fail again if a new screen grows a hard-coded string.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';

import { capabilityAbsent, capabilityLoading, capabilityPresent, type CapabilityGate } from '@/core/capabilities';
import { en, t } from '@/i18n';

import type { LibraryRepository } from '../data/libraryApiRepository';
import { makeTrack } from '../data/testFixtures';
import { TrackDetailScreen } from './TrackDetailScreen';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

// `lucide-react-native` ships ESM behind its `react-native` export condition and jest does not
// transform node_modules, so the icon table is stubbed wherever a design component renders one.
jest.mock('lucide-react-native', () => {
  const Glyph = () => null;
  const target: Record<string, unknown> = { __esModule: true };
  return new Proxy(target, {
    get: (source, property) =>
      property in source ? source[property as string] : Glyph,
  });
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const appRoot = join(__dirname, '..', '..', '..', '..');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith('.ts') || full.endsWith('.tsx')) out.push(full);
  }
  return out;
}

const sources = walk(join(appRoot, 'src', 'features', 'library', 'presentation')).filter(
  (file) => !file.includes('.test.'),
);

/** Props that render their value to the user, so their value is copy. */
const copyAttribute = () =>
  /\b(?:label|title|placeholder|body|cancelLabel|confirmLabel|accessibilityLabel|secondary)\s*=\s*(?:"[^"]*[A-Za-z][^"]*"|'[^']*[A-Za-z][^']*')/g;

/**
 * A bare text node: `>` … a capitalised word … `<`, with no `{expression}` in between. The
 * character class stops at punctuation a type annotation uses (`ReactElement;`) and at the
 * `{`, `}` and `<` a JSX expression would start with, so a `.tsx` file's types are not copy.
 */
const bareTextNode = () => />\s*\n?\s*([A-Z][A-Za-z0-9 ,'·&%-]*?)\s*\n?\s*</g;

/** A fact row whose label is a literal instead of a table lookup (`{ label: 'Album', … }`). */
const literalFactLabel = () => /\blabel:\s*'[A-Za-z][^']*'/g;

const keyCall = () => /\bt\(\s*'([^']+)'\s*[),]/g;

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

function lookUp(key: string): unknown {
  let node: unknown = en;
  for (const segment of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

const cases = sources.map((file) => [relative(appRoot, file), file] as const);

describe('the library namespace', () => {
  it('exists and every leaf is a non-empty string', () => {
    const library = en.library;
    expect(library).toBeDefined();

    const offenders: string[] = [];
    const walkLeaves = (node: unknown, path: string): void => {
      if (typeof node === 'string') {
        if (node.trim() === '') offenders.push(path);
        return;
      }
      if (typeof node === 'object' && node !== null) {
        for (const [key, value] of Object.entries(node)) walkLeaves(value, `${path}.${key}`);
        return;
      }
      offenders.push(path);
    };
    walkLeaves(library, 'library');

    expect(offenders).toEqual([]);
  });

  it('keeps the copy the screens show', () => {
    expect(t('library.title')).toBe('Library');
    expect(t('library.empty.library')).toBe('Library empty');
    expect(t('library.empty.artistAlbums')).toBe('No albums under this artist');
    expect(t('library.counts.tracks', { count: '9,214' })).toBe('9,214 tracks');
    expect(t('library.counts.artistLine', { albums: '6', tracks: '9,214' })).toBe(
      '6 albums · 9,214 tracks',
    );
    expect(t('library.row.trackLine', { artist: 'Aphex Twin', duration: '4:53' })).toBe(
      'Aphex Twin · 4:53',
    );
    expect(t('library.row.albumLine', { artist: 'Aphex Twin', year: 1992 })).toBe(
      'Aphex Twin · 1992',
    );
  });
});

describe('library presentation copy (ARCHITECTURE.md §10)', () => {
  it('scans the library presentation folder', () => {
    expect(sources.length).toBeGreaterThanOrEqual(10);
  });

  it.each(cases)('%s carries no literal copy', (_name, file) => {
    const source = readFileSync(file, 'utf8');
    const offenders: string[] = [];

    for (const match of source.matchAll(copyAttribute())) {
      offenders.push(`${lineOf(source, match.index)}: literal copy prop — ${match[0]}`);
    }
    if (file.endsWith('.tsx')) {
      for (const match of source.matchAll(bareTextNode())) {
        offenders.push(`${lineOf(source, match.index)}: bare text node — ${match[0].trim()}`);
      }
    }
    for (const match of source.matchAll(literalFactLabel())) {
      offenders.push(`${lineOf(source, match.index)}: literal fact label — ${match[0]}`);
    }

    expect(offenders).toEqual([]);
  });

  it.each(cases)('%s calls only keys that exist', (_name, file) => {
    const missing = [...readFileSync(file, 'utf8').matchAll(keyCall())]
      .map((match) => match[1] as string)
      .filter((key) => typeof lookUp(key) !== 'string');

    expect(missing).toEqual([]);
  });
});

describe('TrackDetailScreen copy', () => {
  function repositoryWith(track = makeTrack()): LibraryRepository {
    const page = async () => ({ items: [], nextCursor: null });
    return {
      tracks: page,
      track: async () => track,
      deleteTracks: async (ids) => ({ deleted: [...ids], missing: [] }),
      albums: async () => ({ items: [], nextCursor: null, total: 0 }),
      albumsByArtist: async () => ({ items: [], nextCursor: null, total: 0 }),
      album: async () => {
        throw new Error('not used');
      },
      artists: async () => ({ items: [], nextCursor: null, total: 0 }),
      artist: async () => {
        throw new Error('not used');
      },
      genres: page,
    };
  }

  async function renderTrack(track = makeTrack(), radioCapability: CapabilityGate = capabilityPresent) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    return render(
      <QueryClientProvider client={client}>
        <TrackDetailScreen trackId={track.id} repository={repositoryWith(track)} radioCapability={radioCapability} />
      </QueryClientProvider>,
    );
  }

  it('renders the fact labels and the lossless value from the table', async () => {
    const view = await renderTrack();

    expect(await view.findByText('Album artist')).toBeTruthy();
    expect(view.getByTestId('fact-Album artist')).toBeTruthy();
    expect(view.getByText('Sample rate')).toBeTruthy();
    expect(view.getByText('Lossless')).toBeTruthy();
    expect(view.getByText('Last played')).toBeTruthy();
    expect(view.getByText('Aphex Twin · 4:53')).toBeTruthy();
  });

  it('shows the radio action only when the recommendations capability is present', async () => {
    const view = await renderTrack();
    await view.findByText('Album artist');
    expect(view.getByLabelText('Start radio')).toBeTruthy();
  });

  it('hides the radio action without the recommendations capability', async () => {
    const view = await renderTrack(makeTrack(), capabilityAbsent);
    await view.findByText('Album artist');
    expect(view.queryByLabelText('Start radio')).toBeNull();
  });

  it('hides the radio action while the recommendations capability is loading', async () => {
    const view = await renderTrack(makeTrack(), capabilityLoading);
    await view.findByText('Album artist');
    expect(view.queryByLabelText('Start radio')).toBeNull();
  });

  it('drops the year and last-played rows when the data is absent', async () => {
    const view = await renderTrack(makeTrack({ year: null, lastPlayedAt: null }));

    await view.findByText('Album artist');
    expect(view.queryByTestId('fact-Year')).toBeNull();
    expect(view.queryByTestId('fact-Last played')).toBeNull();
    expect(view.getByTestId('fact-Added')).toBeTruthy();
  });
});

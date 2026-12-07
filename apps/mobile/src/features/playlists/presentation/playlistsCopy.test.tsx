/**
 * The playlists half of the i18n gate, the regression for the pass that moved this feature's copy
 * into `en.json` (`ARCHITECTURE.md` §10, `DESIGN_SYSTEM.md` §11 item 10).
 *
 * `src/i18n/i18n.test.ts` scans only the folders that pass owns; a feature that adds copy after
 * its own pass would otherwise be caught by nothing until the next sweep. Four things are
 * checked: the namespace exists and has no empty leaf, every `t` key the folder calls resolves,
 * no presentation file carries a literal in a copy-bearing position (a copy prop, a bare text
 * node, a `label:`/`title:` property or a returned word), and the copy the screens show comes out
 * of the table unchanged.
 *
 * The literal checks fail on the source as it was before the pass (`title="No playlists yet"`,
 * `label: 'Playlists'`, `return 'Match all'`), and fail again if a new screen grows a hard-coded
 * string or a typo'd key.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { en, t } from '@/i18n';

import { matchModeLabel, opSymbol } from './widgets/smartRuleCopy';
import { collectionCountRun, countRun, countUnit, entryTitle } from './widgets/copy';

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

const sources = walk(join(appRoot, 'src', 'features', 'playlists', 'presentation')).filter(
  (file) => !file.includes('.test.'),
);

/** Props that render their value to the user, so their value is copy. */
const copyAttribute = () =>
  /\b(?:label|title|placeholder|body|cancelLabel|confirmLabel|accessibilityLabel|secondary)\s*=\s*(?:"[^"]*[A-Za-z][^"]*"|'[^']*[A-Za-z][^']*')/g;

/**
 * A bare text node: `>` … a capitalised word … `<`, with no `{expression}` in between. The
 * character class stops at punctuation a type annotation uses (`ReactElement;`) and at the
 * `{`, `}` and `<` a JSX expression would start with, and the lookbehind skips the `=>` of a
 * function type (`=> Promise<void>`), so a `.tsx` file's types are not read as copy.
 */
const bareTextNode = () => /(?<!=)>\s*\n?\s*([A-Z][A-Za-z0-9 ,'·&%-]*?)\s*\n?\s*</g;

/**
 * A copy-bearing property with a literal value: `{ key: 'playlists', label: 'Playlists' }`. A
 * table call (`label: () => t(…)`) and a type annotation (`title: string`) both start with
 * something other than a quote, so neither is flagged.
 */
const literalCopyProperty = () =>
  /\b(?:label|title|body|secondary|placeholder)\s*:\s*(?:"[^"]*[A-Za-z][^"]*"|'[^']*[A-Za-z][^']*')/g;

/** A word handed back to a screen instead of read from the table: `return 'within';`. */
const literalCopyReturn = () =>
  /\breturn\s+(?:"[^"]*[A-Za-z][^"]*"|'[^']*[A-Za-z][^']*')\s*;/g;

/**
 * A capitalised fallback after `??`: `entry.track?.title ?? 'Missing track'`. An enum or a
 * route segment (`?? 'new'`, `?? 'all'`) is lower case and is not copy.
 */
const literalCopyFallback = () => /\?\?\s*(?:"[A-Z][^"]*"|'[A-Z][^']*')/g;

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

describe('the playlists namespace', () => {
  it('exists and every leaf is a non-empty string', () => {
    expect(en.playlists).toBeDefined();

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
    walkLeaves(en.playlists, 'playlists');

    expect(offenders).toEqual([]);
  });

  it('keeps the copy the screens show', () => {
    expect(t('playlists.title')).toBe('Playlists');
    expect(t('playlists.collections')).toBe('Collections');
    expect(t('playlists.newPlaylist')).toBe('New playlist');
    expect(t('playlists.empty.playlists')).toBe('No playlists yet');
    expect(t('playlists.empty.collections')).toBe('No collections');
    expect(t('playlists.empty.detail')).toBe('Playlist empty');
    expect(t('playlists.empty.collection')).toBe('Nothing matches');
    expect(t('playlists.actions.addTracks')).toBe('Add tracks');
    expect(t('playlists.actions.editRules')).toBe('Edit rules');
    expect(t('playlists.dialogs.deleteTitle', { name: 'Late night' })).toBe(
      'Delete Late night?',
    );
    expect(t('playlists.dialogs.deleteBody', { count: '4' })).toBe(
      'This removes 4 items from the playlist.',
    );
    expect(t('playlists.entry.reorder', { title: 'Track a' })).toBe('Reorder Track a');
    expect(t('playlists.rules.matchAll')).toBe('Match all');
    expect(t('playlists.rules.matchCount', { count: '7' })).toBe('7 tracks');
    expect(t('playlists.rules.errorName')).toBe('Enter a name.');
  });
});

describe('playlists presentation copy (ARCHITECTURE.md §10)', () => {
  it('scans the playlists presentation folder', () => {
    expect(sources.length).toBeGreaterThanOrEqual(14);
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
    for (const match of source.matchAll(literalCopyProperty())) {
      offenders.push(`${lineOf(source, match.index)}: literal copy property — ${match[0]}`);
    }
    for (const match of source.matchAll(literalCopyReturn())) {
      offenders.push(`${lineOf(source, match.index)}: literal copy return — ${match[0]}`);
    }
    for (const match of source.matchAll(literalCopyFallback())) {
      offenders.push(`${lineOf(source, match.index)}: literal copy fallback — ${match[0]}`);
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

describe('the copy builders read the table', () => {
  it('pluralises the unit a count is followed by', () => {
    expect(countUnit(1)).toBe('track');
    expect(countUnit(4)).toBe('tracks');
    expect(t('playlists.counts.track')).toBe('track');
    expect(t('playlists.counts.tracks')).toBe('tracks');
  });

  it('composes the middle run of a row with its separators', () => {
    expect(countRun(1)).toBe(' track · ');
    expect(countRun(4)).toBe(' tracks · ');
    expect(collectionCountRun(1)).toBe(' track');
    expect(collectionCountRun(41)).toBe(' tracks');
  });

  it('gives an unhydrated entry the one fact it has', () => {
    expect(entryTitle({ itemId: 'i1', trackId: 't1', position: 0, track: null })).toBe(
      'Missing track',
    );
  });

  it('spells the match modes and the word operators from the table', () => {
    expect(matchModeLabel('all')).toBe('Match all');
    expect(matchModeLabel('any')).toBe('Match any');
    expect(opSymbol('withinDays')).toBe('within');
    expect(opSymbol('contains')).toBe('contains');
    expect(opSymbol('in')).toBe('in');
    // Symbols are not words: they are the same in every locale.
    expect(opSymbol('gte')).toBe('≥');
  });
});

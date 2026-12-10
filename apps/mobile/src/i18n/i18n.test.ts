/**
 * The i18n gate: `ARCHITECTURE.md` §10 ("no hard-coded user-facing strings in components —
 * `en.json` from day one") and `DESIGN_SYSTEM.md` §11 item 10, which makes it a
 * definition-of-done item rather than a preference.
 *
 * Three things are checked here, in this order:
 *  1. `t` resolves, substitutes, and refuses to return a miss silently while developing;
 *  2. the table is shaped the way the callers assume (the five namespaces, no empty leaf);
 *  3. the presentation files this pass owns hold no copy of their own — no literal in a
 *     copy-bearing prop and no bare text node — and every key they call exists.
 *
 * The third one is the regression: it fails on the literal `label="Connect"` the screen used to
 * carry, and it fails again if a translated screen grows a new bare string or a typo'd key.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { en, t } from './index';

/**
 * The real table, plus a namespace with a placeholder and a two-level path so the resolver is
 * exercised on shapes the copy does not need yet (a count line is the next one a screen will
 * want). Everything else is the shipped file, so the key check below is genuine.
 */
jest.mock('./en.json', () => {
  const actual = jest.requireActual<Record<string, unknown>>('./en.json');
  return { ...actual, testOnly: { greeting: 'Hello {name}', deep: { value: 'Deep' } } };
});

describe('t', () => {
  it('resolves one dotted key', () => {
    expect(t('connect.submit')).toBe('Connect');
  });

  it('resolves a second-level key', () => {
    expect(t('settings.signOutDeviceTitle')).toBe('Sign out of this device');
  });

  it('substitutes every {placeholder} from the params', () => {
    expect(t('testOnly.greeting', { name: 'Sam' })).toBe('Hello Sam');
    expect(t('testOnly.greeting', { name: 4 })).toBe('Hello 4');
  });

  it('leaves a placeholder it was given no value for, rather than blanking it', () => {
    expect(t('testOnly.greeting')).toBe('Hello {name}');
  });

  it('throws on a missing key while developing', () => {
    expect(() => t('connect.address')).toThrow(/connect\.address/);
  });

  it('throws when a key names a namespace instead of a string', () => {
    expect(() => t('common')).toThrow(/common/);
  });
});

describe('en.json', () => {
  it.each(['common', 'connect', 'login', 'settings', 'player'])('carries the %s namespace', (name) => {
    expect(Object.keys(en)).toContain(name);
  });

  it('has no empty leaf and no non-string leaf', () => {
    const empty: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (typeof node === 'string') {
        if (node.trim() === '') empty.push(path);
        return;
      }
      if (typeof node === 'object' && node !== null) {
        for (const [key, value] of Object.entries(node)) walk(value, `${path}.${key}`);
        return;
      }
      empty.push(path);
    };
    walk(en, 'en');
    expect(empty).toEqual([]);
  });
});

/**
 * The presentation folders this pass owns. The library, playlists, upload and `app/` folders are
 * translated by a separate pass, so they are not scanned from here — a test that fails on someone
 * else's in-flight work is worse than no test.
 */
const FEATURES = [
  'auth',
  'settings',
  'player',
  'library',
  'playlists',
  'upload',
  'recommendations',
  'search',
  'stats',
  'downloads',
];

const appRoot = join(__dirname, '..', '..');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith('.ts') || full.endsWith('.tsx')) out.push(full);
  }
  return out;
}

const sources = FEATURES.flatMap((feature) =>
  walk(join(appRoot, 'src', 'features', feature, 'presentation')),
).filter((file) => !file.includes('.test.'));

/** Props that render their value to the user, so their value is copy. */
const copyAttribute = () =>
  /\b(?:label|title|placeholder|body|cancelLabel|confirmLabel|accessibilityLabel|secondary)\s*=\s*(?:"[^"]*[A-Za-z][^"]*"|'[^']*[A-Za-z][^']*')/g;

/**
 * A bare text node: `>` … a capitalised word … `<`, with no `{expression}` in between.
 * Type annotations are not copy: `=> Promise<void>` looks like a text node to a looser pattern,
 * so `;`, `:`, `(`, `)` and `=` end the candidate.
 */
const bareTextNode = () => /(?<![=)-])>\s*\n?\s*([A-Z][^<>{};:()=]*?)\s*\n?\s*</g;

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

describe('presentation copy (ARCHITECTURE.md §10)', () => {
  it('scans the presentation folders of every extracted feature', () => {
    expect(sources.length).toBeGreaterThanOrEqual(7);
  });

  it.each(sources.map((file) => [relative(appRoot, file), file] as const))(
    '%s keeps its copy in en.json',
    (_name, file) => {
      const source = readFileSync(file, 'utf8');
      const offenders: string[] = [];

      for (const match of source.matchAll(copyAttribute())) {
        offenders.push(`${lineOf(source, match.index)}: literal copy prop — ${match[0]}`);
      }
      // Only JSX has text nodes; a generic in a `.ts` file is not copy.
      if (file.endsWith('.tsx')) {
        for (const match of source.matchAll(bareTextNode())) {
          offenders.push(`${lineOf(source, match.index)}: bare text node — ${match[0].trim()}`);
        }
      }

      expect(offenders).toEqual([]);
    },
  );

  it.each(sources.map((file) => [relative(appRoot, file), file] as const))(
    '%s calls only keys that exist',
    (_name, file) => {
      const missing = [...readFileSync(file, 'utf8').matchAll(keyCall())]
        .map((match) => match[1] as string)
        .filter((key) => typeof lookUp(key) !== 'string');

      expect(missing).toEqual([]);
    },
  );
});

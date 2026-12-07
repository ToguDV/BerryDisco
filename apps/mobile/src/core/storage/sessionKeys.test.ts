import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { sessionKeys } from './sessionKeys';

/**
 * The keystore holds three secrets and nothing else.
 *
 * The rule this file enforces is SECURITY.md §4.2 M6 and ADR-0004: the refresh token is the
 * only token at rest, so a fourth key (or an "access" anything) means a second source of
 * identity was invented. `sessionKeys.ts` says this test fails if one appears; this is it.
 */

const keys = Object.entries(sessionKeys);

const root = join(__dirname, '..', '..', '..');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith('.ts') || full.endsWith('.tsx')) out.push(full);
  }
  return out;
}

const ALLOWED = new Set([join(root, 'src', 'core', 'storage', 'sessionKeys.ts')]);
const sources = [...walk(join(root, 'src')), ...walk(join(root, 'app'))].filter(
  (file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx') && !ALLOWED.has(file),
);

describe('sessionKeys', () => {
  it('persists exactly three secrets', () => {
    expect(Object.keys(sessionKeys).sort()).toEqual(['deviceId', 'refreshToken', 'serverOrigin']);
    expect(keys).toHaveLength(3);
  });

  it('never names an access token: it lives in memory only', () => {
    for (const [name, value] of keys) {
      expect(name.toLowerCase()).not.toContain('access');
      expect(value.toLowerCase()).not.toContain('access');
    }
  });

  it('namespaces every key and keeps them distinct', () => {
    const values = keys.map(([, value]) => value);
    for (const value of values) expect(value.startsWith('berrydisco.')).toBe(true);
    expect(new Set(values).size).toBe(values.length);
  });

  it('is the only module that spells a persisted key out', () => {
    // A literal `berrydisco.` outside `sessionKeys.ts` is a second source of truth for a secret
    // name: renaming one side would leave the other reading nothing and the token reappearing.
    expect(sources.length).toBeGreaterThan(10);
    const offenders = sources.filter((file) => /['"`]berrydisco\./.test(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => relative(root, file))).toEqual([]);
  });
});

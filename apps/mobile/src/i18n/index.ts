/**
 * The string table and the one function that reads it.
 *
 * `ARCHITECTURE.md` §10: English at MVP, but no hard-coded user-facing string in a component, so a
 * second locale is a file rather than a refactor. `DESIGN_SYSTEM.md` §11 item 10 makes it a
 * definition-of-done item. This is the table, not a line composer: `copy.ts` and
 * `smartRuleCopy.ts` assemble secondary lines out of data, and the words inside them come from here.
 *
 * No library, no provider, no hook: `import { t } from '@/i18n'` and call it. A provider would
 * imply a locale that can change while the app runs, and there is one locale at MVP.
 */

import table from './en.json';

/** The shape of the table: nested namespaces whose leaves are the strings a screen shows. */
export type Locale = typeof table;

/** Values substituted into a `{placeholder}`; numbers are formatted by the caller, not here. */
export type TranslateParams = Record<string, string | number>;

/** The table itself, for the tests that prove a key exists. Components call `t`. */
export const en: Locale = table;

/**
 * React Native polyfills `process.env.NODE_ENV` from `__DEV__` (`Libraries/Core/setUpGlobals`),
 * and Metro inlines it in a release bundle, so this is the one development flag that exists
 * without a new global. Read at the call, not at import: a miss is reported when it happens.
 */
function isDevelopment(): boolean {
  return process.env.NODE_ENV !== 'production';
}

/**
 * One dotted key in, one string out: `t('settings.signOutDeviceTitle')`.
 *
 * A miss throws while developing — a key that is not in the file is a bug in the caller, not a
 * condition to handle — and returns the key in a release build, where a crash would be worse than
 * a visible label.
 */
export function t(key: string, params?: TranslateParams): string {
  const value = resolve(key);
  if (typeof value !== 'string') {
    if (isDevelopment()) throw new Error(`i18n: no string for "${key}" in en.json`);
    return key;
  }
  return substitute(value, params);
}

function resolve(key: string): unknown {
  let node: unknown = table;
  for (const segment of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

/**
 * `{name}` in, value out. An unknown placeholder is left as written rather than blanked: a
 * half-substituted sentence that still shows which value is missing is easier to diagnose than
 * one with a hole in it.
 */
function substitute(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    const value = params[name];
    return value === undefined ? placeholder : String(value);
  });
}

/**
 * The upload half of the i18n gate, the regression for the pass that moved this feature's copy
 * into `en.json` (`ARCHITECTURE.md` §10, `DESIGN_SYSTEM.md` §11 item 10).
 *
 * Three things are checked: the namespace exists and has no empty leaf, the count lines the sheet
 * shows come out of the table with the same words as before the pass, and no presentation file
 * carries a literal in a copy-bearing position (a copy prop, a bare text node, a `label:` property
 * or a returned word).
 *
 * The literal checks fail on the source as it was before the pass (`label="Choose files"`,
 * `return 'Queued'`), and fail again if a new row or stage grows a hard-coded string.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { en, t } from '@/i18n';

import type { UploadStage, UploadTask } from '../domain/uploadTask';
import { skippedCopy, stageCopy, stopCopy, stoppedCopy } from './UploadSheet';

// The sheet renders a design component that draws a `lucide-react-native` glyph, and that
// package ships ESM behind its `react-native` export condition while jest transforms no file in
// `node_modules`. The table is stubbed here for the same reason as in `upload_sheet.test.tsx`.
jest.mock('lucide-react-native', () => {
  const Glyph = () => null;
  const target: Record<string, unknown> = { __esModule: true };
  return new Proxy(target, {
    get: (source, property) => (property in source ? source[property as string] : Glyph),
  });
});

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

const sources = walk(join(appRoot, 'src', 'features', 'upload', 'presentation')).filter(
  (file) => !file.includes('.test.'),
);

/** Props that render their value to the user, so their value is copy. */
const copyAttribute = () =>
  /\b(?:label|title|placeholder|body|cancelLabel|confirmLabel|accessibilityLabel)\s*=\s*(?:"[^"]*[A-Za-z][^"]*"|'[^']*[A-Za-z][^']*')/g;

/** A bare text node: `>` … a capitalised word … `<`, with no `{expression}` in between. */
const bareTextNode = () => />\s*\n?\s*([A-Z][A-Za-z0-9 ,'·&%-]*?)\s*\n?\s*</g;

/** A copy-bearing property with a literal value, e.g. `{ key: 'playlists', label: 'Playlists' }`. */
const literalCopyProperty = () =>
  /\b(?:label|title|body|placeholder)\s*:\s*(?:"[^"]*[A-Za-z][^"]*"|'[^']*[A-Za-z][^']*')/g;

/** A word handed back to the sheet instead of read from the table: `return 'Queued';`. */
const literalCopyReturn = () =>
  /\breturn\s+(?:"[^"]*[A-Za-z][^"]*"|'[^']*[A-Za-z][^']*')\s*;/g;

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

function task(stage: UploadStage, acknowledged = 0): UploadTask {
  return {
    localId: 1,
    filePath: '/tmp/Xtal.flac',
    filename: 'Xtal.flac',
    sizeBytes: 30_015_488,
    openKey: 'open-1',
    stage,
    createdAt: Date.UTC(2026, 11, 5, 12),
    updatedAt: Date.UTC(2026, 11, 5, 12),
    sha256: null,
    contentType: null,
    uploadId: null,
    chunkSizeBytes: null,
    chunkCount: null,
    receivedChunks: [],
    bytesAcknowledged: acknowledged,
    importId: null,
    trackId: null,
    errorCode: null,
  };
}

const cases = sources.map((file) => [relative(appRoot, file), file] as const);

describe('the upload namespace', () => {
  it('exists and every leaf is a non-empty string', () => {
    expect(en.upload).toBeDefined();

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
    walkLeaves(en.upload, 'upload');

    expect(offenders).toEqual([]);
  });

  it('keeps the copy the sheet shows', () => {
    expect(t('upload.title')).toBe('Uploads');
    expect(t('upload.chooseFiles')).toBe('Choose files');
    expect(t('upload.choosing')).toBe('Choosing…');
    expect(t('upload.empty')).toBe('No uploads');
    expect(t('upload.progressLabel', { filename: 'Xtal.flac' })).toBe('Xtal.flac progress');
  });

  it('reads every stage line out of the table', () => {
    expect(stageCopy(task('queued'))).toBe('Queued');
    expect(stageCopy(task('hashing'))).toBe('Checking');
    expect(stageCopy(task('uploading', 12_582_912))).toBe('Uploading 42 %');
    expect(stageCopy(task('importing'))).toBe('Importing');
    expect(stageCopy(task('done'))).toBe('Added');
    expect(stageCopy(task('duplicate'))).toBe('Already in library');
  });

  it('agrees with the table on every count line', () => {
    expect(skippedCopy(1)).toBe('1 file skipped');
    expect(skippedCopy(3)).toBe('3 files skipped');
    expect(stopCopy(1)).toBe('Stop 1 upload');
    expect(stopCopy(2)).toBe('Stop 2 uploads');
    expect(stoppedCopy(1)).toBe('Stopped 1 upload');
    expect(stoppedCopy(2)).toBe('Stopped 2 uploads');
  });
});

describe('upload presentation copy (ARCHITECTURE.md §10)', () => {
  it('scans the upload presentation folder', () => {
    expect(sources.length).toBeGreaterThanOrEqual(4);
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

    expect(offenders).toEqual([]);
  });

  it.each(cases)('%s calls only keys that exist', (_name, file) => {
    const missing = [...readFileSync(file, 'utf8').matchAll(keyCall())]
      .map((match) => match[1] as string)
      .filter((key) => typeof lookUp(key) !== 'string');

    expect(missing).toEqual([]);
  });
});

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { UploadRow } from '@berrydisco/contracts';
import { DEFAULT_ALLOWED_CODECS } from '../shared/codecs.js';
import { collectAudioFiles, enqueueSelection } from './selection.js';

const allowed = new Set(['flac', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'aiff']);

let roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

async function scratch(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'berrydisco-selection-'));
  roots.push(root);
  return root;
}

async function file(path: string, contents = 'x'): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, contents);
}

describe('collectAudioFiles', () => {
  it('walks a folder recursively and keeps only the extensions the server allows', async () => {
    const root = await scratch();
    await file(join(root, 'Xtal.flac'));
    await file(join(root, '1992', 'Ageispolis.MP3'));
    await file(join(root, '1992', 'deep', 'Heliosphan.m4a'));
    await file(join(root, 'cover.jpg'));
    await file(join(root, 'album.cue'));
    await file(join(root, 'notes.txt'));
    await file(join(root, 'Ptolemy.flac.part'));

    const selection = await collectAudioFiles([root], allowed);

    expect(selection.files.map((path) => path.slice(root.length + 1)).sort()).toEqual([
      '1992/Ageispolis.MP3',
      '1992/deep/Heliosphan.m4a',
      'Xtal.flac',
    ]);
    // Cover art and sidecars are not audio: they are ignored, not announced.
    expect(selection.skipped).toBe(0);
  });

  it('counts audio the server refuses once, and never queues it', async () => {
    const root = await scratch();
    await file(join(root, 'a.flac'));
    await file(join(root, 'b.wma'));
    await file(join(root, 'c.ape'));
    await file(join(root, 'd.dsf'));

    const selection = await collectAudioFiles([root], allowed);

    expect(selection.files).toHaveLength(1);
    expect(selection.skipped).toBe(3);
  });

  it('skips dot-entries and dot-directories', async () => {
    const root = await scratch();
    await file(join(root, '.hidden.flac'));
    await file(join(root, '.git', 'object.flac'));
    await file(join(root, 'kept.flac'));

    const selection = await collectAudioFiles([root], allowed);

    expect(selection.files.map((path) => path.slice(root.length + 1))).toEqual(['kept.flac']);
    expect(selection.skipped).toBe(0);
  });

  it('never follows a symlink, to a file or to a directory', async () => {
    const outside = await scratch();
    await file(join(outside, 'secret.flac'));
    const root = await scratch();
    await file(join(root, 'kept.flac'));
    await symlink(join(outside, 'secret.flac'), join(root, 'linked.flac'));
    await symlink(outside, join(root, 'linked-dir'));

    const selection = await collectAudioFiles([root], allowed);

    expect(selection.files.map((path) => path.slice(root.length + 1))).toEqual(['kept.flac']);
  });

  it('accepts a single file the user picked, and refuses a path that no longer exists', async () => {
    const root = await scratch();
    await file(join(root, 'single.flac'));
    const selection = await collectAudioFiles([join(root, 'single.flac'), join(root, 'gone.flac')], allowed);
    expect(selection.files).toHaveLength(1);
    expect(selection.skipped).toBe(0);
  });
});

describe('enqueueSelection', () => {
  it('reports one count for the whole selection and queues only the supported files', async () => {
    const root = await scratch();
    await file(join(root, 'a.flac'));
    await file(join(root, 'b.mp3'));
    await file(join(root, 'c.wma'));
    await file(join(root, 'd.ape'));
    await file(join(root, 'e.dsf'));
    await file(join(root, 'cover.jpg'));

    const queued: string[][] = [];
    const reported: number[] = [];
    const rows = await enqueueSelection([root], {
      allowedCodecs: DEFAULT_ALLOWED_CODECS,
      addPaths: async (paths) => {
        queued.push(paths);
        return paths.map((path) => ({ path })) as unknown as UploadRow[];
      },
      reportSkipped: (skipped) => reported.push(skipped),
    });

    expect(queued).toHaveLength(1);
    expect(queued[0]?.map((path) => path.slice(root.length + 1)).sort()).toEqual(['a.flac', 'b.mp3']);
    // One toast, three files: the drawer never shows a failed row for these.
    expect(reported).toEqual([3]);
    expect(rows).toHaveLength(2);
  });

  it('does not open a single upload session when nothing is supported', async () => {
    const root = await scratch();
    await file(join(root, 'b.wma'));

    let adds = 0;
    const reported: number[] = [];
    const rows = await enqueueSelection([root], {
      allowedCodecs: DEFAULT_ALLOWED_CODECS,
      addPaths: async () => {
        adds += 1;
        return [];
      },
      reportSkipped: (skipped) => reported.push(skipped),
    });

    expect(adds).toBe(0);
    expect(reported).toEqual([1]);
    expect(rows).toEqual([]);
  });

  it('says nothing when the selection had nothing to skip', async () => {
    const root = await scratch();
    await file(join(root, 'a.flac'));

    const reported: number[] = [];
    await enqueueSelection([root], {
      allowedCodecs: DEFAULT_ALLOWED_CODECS,
      addPaths: async (paths) => paths.map((path) => ({ path })) as unknown as UploadRow[],
      reportSkipped: (skipped) => reported.push(skipped),
    });

    expect(reported).toEqual([]);
  });
});

import { lstat, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { UploadRow } from '@berrydisco/contracts';
import {
  audioExtensions,
  isKnownAudioFile,
  isSupportedAudioFile,
  type PathSelection,
} from '../shared/codecs.js';

/** The engine's own ceiling for one add (`upload-engine.ts`), applied before the walk. */
const MAX_FILES_PER_ADD = 2000;
const MAX_DEPTH = 16;

/**
 * Walks a selection and returns the files worth queueing plus a count of the audio the server
 * would refuse.
 *
 * The rules are the scanner's ([`docs/SECURITY.md`](../../../../docs/SECURITY.md) §5 threat 23):
 * `lstat` and never follow a symlink, skip dot-entries, cap the depth. A folder is scanned
 * recursively because a music folder is a tree; a picked file is taken at its word by extension
 * and the server still checks its bytes.
 */
export async function collectAudioFiles(
  paths: readonly string[],
  allowed: ReadonlySet<string>,
): Promise<PathSelection> {
  const found = new Set<string>();
  let skipped = 0;

  const walk = async (path: string, depth: number): Promise<void> => {
    if (found.size >= MAX_FILES_PER_ADD || depth > MAX_DEPTH) return;
    const info = await lstat(path).catch(() => null);
    // A symlink is skipped, never followed: it can point outside the folder the user picked.
    if (!info || info.isSymbolicLink()) return;
    if (info.isDirectory()) {
      const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
      entries.sort((left, right) => left.name.localeCompare(right.name));
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        await walk(join(path, entry.name), depth + 1);
        if (found.size >= MAX_FILES_PER_ADD) return;
      }
      return;
    }
    if (!info.isFile()) return;
    const name = basename(path);
    if (isSupportedAudioFile(name, allowed)) {
      found.add(resolve(path));
    } else if (isKnownAudioFile(name)) {
      skipped += 1;
    }
  };

  for (const path of paths) {
    await walk(resolve(path), 0);
    if (found.size >= MAX_FILES_PER_ADD) break;
  }

  return { files: [...found], skipped };
}

export interface SelectionDeps {
  /** `limits.allowedCodecs` from `/server/info`, or the reference set before it answered. */
  allowedCodecs: readonly string[];
  addPaths: (paths: string[]) => Promise<UploadRow[]>;
  /** Called once per selection, never once per file. */
  reportSkipped: (skipped: number) => void;
}

/**
 * The one entry point every desktop path into the queue goes through (dialog, drag and drop,
 * IPC `upload:add`). Unsupported files never reach the engine, so they never become failed rows
 * and `POST /uploads` is never called for them: no red row per file, no half-created session.
 */
export async function enqueueSelection(
  paths: readonly string[],
  deps: SelectionDeps,
): Promise<UploadRow[]> {
  const allowed = new Set(audioExtensions(deps.allowedCodecs));
  const selection = await collectAudioFiles(paths, allowed);
  const rows = selection.files.length > 0 ? await deps.addPaths(selection.files) : [];
  if (selection.skipped > 0) deps.reportSkipped(selection.skipped);
  return rows;
}

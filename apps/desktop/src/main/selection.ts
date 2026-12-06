import { lstat, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { UploadRow } from '@berrydisco/contracts';
import {
  audioExtensions,
  isKnownAudioFile,
  isSupportedAudioFile,
} from '../shared/codecs.js';
import type { PathWithSize } from './upload-engine.js';

const MAX_DEPTH = 16;
/**
 * Filesystem calls in flight during a walk.
 *
 * A music folder is a tree of 2,000 small files; walking it one `await` at a time
 * made `upload:add` block for the whole traversal. The walk is parallel; the order
 * it produces is the sorted pre-order, not the order the filesystem answered in:
 * each directory's entries are visited in code-unit order and the results are
 * concatenated in that order, so the drawer appends rows in the same sequence on
 * every run (`design/DESIGN.md` §5.3 step 2).
 */
const WALK_CONCURRENCY = 12;

export interface AudioSelection {
  /** Supported files, in deterministic selection order, with the size the walk already read. */
  files: PathWithSize[];
  /** Audio files the server would refuse; reported once, as a count. */
  skipped: number;
}

/** A bounded pool for the walk's `lstat`/`readdir` calls; the slot is handed over, never doubled. */
function createLimiter(max: number): <T>(job: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: Array<() => void> = [];
  const release = (): void => {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  };
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (active < max) active += 1;
    else await new Promise<void>((done) => waiting.push(done));
    try {
      return await job();
    } finally {
      release();
    }
  };
}

/** Code-unit order: deterministic, locale-independent, and cheap on a 5,000-entry folder. */
function byName(left: { name: string }, right: { name: string }): number {
  if (left.name < right.name) return -1;
  if (left.name > right.name) return 1;
  return 0;
}

/**
 * Walks a selection and returns the files worth queueing plus a count of the audio the server
 * would refuse.
 *
 * The rules are the scanner's ([`docs/SECURITY.md`](../../../../docs/SECURITY.md) §5 threat 23):
 * `lstat` and never follow a symlink, skip dot-entries, cap the depth. Each path is stat'd exactly
 * once, and the size comes out of that same `lstat`, so the engine never stats these files again.
 * A folder is scanned recursively because a music folder is a tree; a picked file is taken at its
 * word by extension and the server still checks its bytes.
 *
 * Nothing is truncated here: `MAX_FILES_PER_ADD` is applied once, by the engine, over this list.
 */
export async function collectAudioFiles(
  paths: readonly string[],
  allowed: ReadonlySet<string>,
): Promise<AudioSelection> {
  const limit = createLimiter(WALK_CONCURRENCY);
  let skipped = 0;

  const walk = async (path: string, depth: number): Promise<PathWithSize[]> => {
    const info = await limit(() => lstat(path).catch(() => null));
    // A symlink is skipped, never followed: it can point outside the folder the user picked.
    if (!info || info.isSymbolicLink()) return [];
    if (info.isDirectory()) {
      if (depth > MAX_DEPTH) return [];
      const entries = await limit(() => readdir(path, { withFileTypes: true }).catch(() => []));
      entries.sort(byName);
      const branches = await Promise.all(
        entries
          .filter((entry) => !entry.name.startsWith('.'))
          .map((entry) => walk(join(path, entry.name), depth + 1)),
      );
      return branches.flat();
    }
    if (!info.isFile()) return [];
    const name = basename(path);
    if (isSupportedAudioFile(name, allowed)) {
      return [{ path: resolve(path), sizeBytes: info.size }];
    }
    if (isKnownAudioFile(name)) skipped += 1;
    return [];
  };

  // Top-level paths are visited in parallel but concatenated in the order the
  // user selected them; a path reached twice (a file and its folder both picked)
  // is queued once.
  const branches = await Promise.all(paths.map((path) => walk(resolve(path), 0)));
  const seen = new Set<string>();
  const files: PathWithSize[] = [];
  for (const file of branches.flat()) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    files.push(file);
  }
  return { files, skipped };
}

export interface SelectionDeps {
  /** `limits.allowedCodecs` from `/server/info`, or the reference set before it answered. */
  allowedCodecs: readonly string[];
  addPaths: (files: PathWithSize[]) => Promise<UploadRow[]>;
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

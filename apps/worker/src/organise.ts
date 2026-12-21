import { open, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { LogEvent } from '@berrydisco/contracts';
import { listOrganiseTrackRows, setTrackFilePath, type OrganiseTrackRow } from '@berrydisco/db';
import {
  ensureLibraryDirectory,
  libraryExtension,
  planOrganise,
  resolveLibraryPath,
  type OrganisePlan,
  type OrganiseTrack,
} from '@berrydisco/fs';
import type { WorkerContext } from './import.js';

/**
 * `organise library`, apply half. The API only enqueues; this runs in the
 * worker so a 20k-file rename never sits on a request and never blocks browse
 * or stream queries (M3 exit criterion 5).
 *
 * Two planning passes: the first against the index, the second after reading
 * the destination directories, so a file the index does not know about still
 * makes the planner take the next ` (n)` suffix instead of being overwritten.
 * The destination is then reserved with `open(…, 'wx')` before the rename, which
 * detects a case-insensitive collision atomically: on such a volume `wx` fails
 * when a differently-cased sibling exists.
 *
 * Crash window: a rename that succeeds followed by a failed `UPDATE` leaves the
 * index pointing at the old path. The worker reports the entry as failed and
 * the recovery is the documented one — `pnpm cli rescan`, because the database
 * is a rebuildable index (ADR-0005). No file is lost.
 *
 * A second, narrower window: dying between `open(target, 'wx')` and `rename()`
 * leaves a zero-byte reservation behind. The next apply cannot tell it apart
 * from a real file in `readdir`, so it suffixes around it and never reclaims it;
 * the residue costs one ` (2)` and one empty file, and is removed by hand. It is
 * not swept automatically because a zero-byte file is also a plausible truncated
 * import the user may want to see. The window is one syscall wide, and the
 * alternative — renaming onto an unreserved name — overwrites a sibling the
 * index does not know about, which loses audio.
 */

export interface OrganiseOutcome {
  tracks: number;
  planned: number;
  moved: number;
  unchanged: number;
  collisions: number;
  blocked: number;
  failed: number;
  durationMs: number;
}

function toOrganiseTrack(row: OrganiseTrackRow): OrganiseTrack {
  return {
    id: row.id,
    filePath: row.file_path,
    albumArtist: row.album_artist_name,
    album: row.album_title,
    title: row.title,
    trackNo: row.track_no,
    discNo: row.disc_no,
    // The extension on disk decides, not the container: `aac` files are stored
    // as `.aac`, `mp4` as `.m4a`; the container is only a fallback.
    extension: libraryExtension(row.file_path, row.container),
  };
}

async function readDestinationNames(
  ctx: WorkerContext,
  plan: OrganisePlan,
): Promise<string[]> {
  const directories = new Set<string>();
  for (const entry of plan.entries) {
    const slash = entry.to.lastIndexOf('/');
    directories.add(slash === -1 ? '' : entry.to.slice(0, slash));
  }
  const names: string[] = [];
  for (const directory of directories) {
    try {
      const entries = await readdir(join(ctx.libraryRoot, directory));
      for (const name of entries) names.push(directory ? `${directory}/${name}` : name);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') continue;
      throw error;
    }
  }
  return names;
}

/**
 * Reserves the destination with `O_CREAT | O_EXCL`, then renames over the empty
 * placeholder this call owns. Without the reservation `rename()` overwrites a
 * sibling silently on POSIX.
 */
async function moveIntoPlace(source: string, target: string): Promise<void> {
  const placeholder = await open(target, 'wx', 0o640);
  await placeholder.close();
  try {
    await rename(source, target);
  } catch (error) {
    await rm(target, { force: true });
    throw error;
  }
}

export async function organiseLibrary(ctx: WorkerContext): Promise<OrganiseOutcome> {
  const started = performance.now();
  const rows = await listOrganiseTrackRows(ctx.sql);
  const tracks = rows.map(toOrganiseTrack);

  const occupied = new Set<string>(rows.map((row) => row.file_path));
  const firstPass = planOrganise(tracks, occupied);
  for (const name of await readDestinationNames(ctx, firstPass)) occupied.add(name);
  const plan = planOrganise(tracks, occupied);

  let moved = 0;
  let failed = 0;
  for (const entry of plan.entries) {
    try {
      const source = await resolveLibraryPath(ctx.libraryRoot, entry.from);
      // One level at a time, so a symlinked component is rejected before anything is created
      // through it; `resolveLibraryPath(entry.to)` alone can only run once the parent exists.
      await ensureLibraryDirectory(ctx.libraryRoot, dirname(entry.to));
      const target = await resolveLibraryPath(ctx.libraryRoot, entry.to);
      await moveIntoPlace(source, target);
      await setTrackFilePath(ctx.sql, entry.trackId, entry.to);
      moved += 1;
    } catch (error) {
      failed += 1;
      ctx.logger.warn(
        { err: error, trackId: entry.trackId, from: entry.from, to: entry.to },
        'library.organise move failed',
      );
    }
  }

  const outcome: OrganiseOutcome = {
    tracks: tracks.length,
    planned: plan.entries.length,
    moved,
    unchanged: plan.unchanged,
    collisions: plan.collisions,
    blocked: plan.blocked,
    failed,
    durationMs: Math.round(performance.now() - started),
  };
  ctx.logger.info(
    { event: 'library.organise.done' satisfies LogEvent, ...outcome },
    'library.organise.done',
  );
  return outcome;
}

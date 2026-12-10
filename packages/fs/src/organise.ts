import { extensionOf } from './detect.js';
import { sanitizeSegment } from './sanitize.js';

/**
 * The canonical library tree (`docs/ARCHITECTURE.md` §5.1, ADR-0005):
 * `library/{AlbumArtist}/{Album}/{disc-}{NN} {Title}.{ext}`.
 *
 * `organise library` is the only operation allowed to move a user's files, and
 * it is explicit: the plan below is computed without touching the filesystem,
 * and `apply` re-runs the same function before any `rename()`. Import and
 * organise therefore share one definition of "canonical", so the two cannot
 * drift (an import that produces a path organise would immediately rewrite is a
 * bug in one of them).
 */

export const UNKNOWN_ALBUM_ARTIST = 'Unknown Artist';
export const UNKNOWN_ALBUM = 'Unknown Album';
export const UNKNOWN_TITLE = 'Untitled';
export const UNKNOWN_EXTENSION = 'bin';

/**
 * The highest ` (n)` suffix this planner will emit: ` (2)` .. ` (50)`, which is
 * exactly the range `OrganiseCollision.suffix` declares in `docs/api/openapi.yaml`
 * (`minimum: 2`, `maximum: 50`). A track that still collides at ` (50)` is
 * reported as `blocked` instead of being moved. 50 identical canonical names in
 * one directory is a broken tag set, not a naming problem — and 51 is not a
 * legal value in the contract.
 */
export const MAX_ORGANISE_SUFFIX = 50;

export interface OrganiseTrack {
  id: string;
  /** Current `tracks.file_path`, relative to `data/library`, forward slashes. */
  filePath: string;
  albumArtist: string;
  album: string;
  title: string;
  trackNo: number | null;
  discNo: number | null;
  /** Container extension without the dot, e.g. `flac`. */
  extension: string;
}

/**
 * Why a destination was not the first candidate. Case-insensitive volumes
 * (SMB, NTFS, APFS default) make `Song.flac` and `song.flac` the same file, so
 * the collision key folds the whole path; a name that only differs by case is a
 * collision, not a new slot — that is the policy the M3 exit criterion asks for.
 */
export interface OrganiseCollision {
  kind: 'case_insensitive';
  /** The path that was already taken, in its original spelling. */
  path: string;
  /** The suffix appended: 2 for ` (2)`, 3 for ` (3)`. */
  suffix: number;
}

export interface OrganiseEntry {
  trackId: string;
  from: string;
  to: string;
  /** `null` when the canonical name was free. */
  collision: OrganiseCollision | null;
}

export interface OrganisePlan {
  /** Moves only: already-canonical tracks are counted in `unchanged`. */
  entries: OrganiseEntry[];
  unchanged: number;
  /** Entries that needed a suffix. */
  collisions: number;
  /** Entries that could not be placed within `MAX_ORGANISE_SUFFIX`. */
  blocked: number;
}

/** Case- and normalisation-insensitive key for a library-relative path. */
export function foldLibraryPath(path: string): string {
  return path.normalize('NFC').toLocaleLowerCase('en-US');
}

/**
 * The extension a canonical destination should carry: what the file on disk
 * already has, else the stored container, else `bin`. Kept next to the planner
 * so the API's dry-run and the worker's apply cannot pick different names for
 * the same row.
 */
export function libraryExtension(filePath: string, container: string): string {
  const fromPath = extensionOf(filePath);
  if (fromPath) return fromPath;
  return container && container !== 'unknown' ? container : UNKNOWN_EXTENSION;
}

export interface CanonicalTrackName {
  albumArtist: string;
  album: string;
  title: string;
  trackNo: number | null;
  discNo: number | null;
  extension: string;
}

export function canonicalRelativePath(track: CanonicalTrackName): string {
  const albumArtist = sanitizeSegment(track.albumArtist, UNKNOWN_ALBUM_ARTIST);
  const album = sanitizeSegment(track.album, UNKNOWN_ALBUM);
  const title = sanitizeSegment(track.title, UNKNOWN_TITLE);
  const trackNo = String(track.trackNo || 0).padStart(2, '0');
  const discPrefix = (track.discNo ?? 0) > 1 ? `${track.discNo}-` : '';
  const extension = sanitizeSegment(track.extension, UNKNOWN_EXTENSION).toLowerCase();
  return `${albumArtist}/${album}/${discPrefix}${trackNo} ${title}.${extension}`;
}

/** `base.flac` + 2 → `base (2).flac`, matching the import path's policy. */
export function withSuffix(base: string, suffix: number): string {
  const dot = base.lastIndexOf('.');
  const slash = base.lastIndexOf('/');
  if (dot <= slash) return `${base} (${suffix})`;
  return `${base.slice(0, dot)} (${suffix})${base.slice(dot)}`;
}

interface Reservation {
  /** `null` for a path the index lists but does not own as a live track. */
  trackId: string | null;
  /** Original spelling, for the collision report. */
  path: string;
}

/**
 * Pure planning step. `occupiedPaths` is every path the library index already
 * owns (all `tracks.file_path` values); the worker adds the names it reads from
 * the destination directories before its second call.
 *
 * Order is by track id, so two runs against the same state produce the same
 * plan and the same suffixes; a client showing the dry-run diff and a worker
 * applying it agree without transmitting the entries.
 *
 * Paths owned by other tracks count as occupied even when those tracks are also
 * moving out: apply walks the entries in plan order, and allowing a chain would
 * make the result depend on that order. The conservative rule costs a ` (2)`
 * occasionally and never overwrites a file.
 */
export function planOrganise(
  tracks: readonly OrganiseTrack[],
  occupiedPaths: Iterable<string>,
): OrganisePlan {
  const reserved = new Map<string, Reservation>();
  for (const path of occupiedPaths) {
    reserved.set(foldLibraryPath(path), { trackId: null, path });
  }

  const ordered = [...tracks].sort((a, b) => a.id.localeCompare(b.id));
  // A track's own current path belongs to it alone: otherwise every track
  // collides with itself and every plan is ` (2)`.
  for (const track of ordered) {
    reserved.set(foldLibraryPath(track.filePath), { trackId: track.id, path: track.filePath });
  }

  const claimed = new Set<string>();
  const entries: OrganiseEntry[] = [];
  let unchanged = 0;
  let collisions = 0;
  let blocked = 0;

  for (const track of ordered) {
    const base = canonicalRelativePath(track);
    const current = foldLibraryPath(track.filePath);
    const baseFold = foldLibraryPath(base);

    // A case-only difference is not a move: on a case-insensitive volume it is
    // the same entry, and renaming it would be a no-op that risks a name clash
    // on the volume that is not.
    if (baseFold === current) {
      unchanged += 1;
      claimed.add(baseFold);
      continue;
    }

    let chosen: string | null = null;
    let collidedWith: Reservation | null = null;
    let suffix = 0;
    // `attempt` 0 is the bare canonical name; attempts 1..MAX_ORGANISE_SUFFIX-1
    // carry ` (2)` .. ` (50)`. The bound is exclusive on purpose: the highest
    // suffix emitted is `MAX_ORGANISE_SUFFIX`, never `MAX_ORGANISE_SUFFIX + 1`
    // (an inclusive bound here produced ` (51)`, which the contract's
    // `suffix: maximum 50` rejects).
    for (let attempt = 0; attempt < MAX_ORGANISE_SUFFIX; attempt += 1) {
      const candidate = attempt === 0 ? base : withSuffix(base, attempt + 1);
      const folded = foldLibraryPath(candidate);
      if (claimed.has(folded)) {
        collidedWith ??= { trackId: null, path: candidate };
        continue;
      }
      const owner = reserved.get(folded);
      // The track's own current path is about to be vacated by the rename, so
      // it is free for this track and nobody else.
      if (owner && owner.trackId !== track.id) {
        collidedWith ??= owner;
        continue;
      }
      chosen = candidate;
      suffix = attempt === 0 ? 0 : attempt + 1;
      break;
    }

    if (chosen === null) {
      blocked += 1;
      continue;
    }

    // A re-run sees the file it already placed: the chosen suffix folds to the
    // current path, so no rename is planned (a self-move would fail the
    // exclusive-create reservation and be reported as a failure forever).
    if (foldLibraryPath(chosen) === current) {
      unchanged += 1;
      claimed.add(current);
      continue;
    }

    claimed.add(foldLibraryPath(chosen));
    if (suffix > 0) {
      collisions += 1;
      entries.push({
        trackId: track.id,
        from: track.filePath,
        to: chosen,
        collision: {
          kind: 'case_insensitive',
          path: collidedWith?.path ?? base,
          suffix,
        },
      });
      continue;
    }
    entries.push({ trackId: track.id, from: track.filePath, to: chosen, collision: null });
  }

  return { entries, unchanged, collisions, blocked };
}

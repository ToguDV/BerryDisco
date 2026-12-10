/* eslint-disable no-control-regex */
import { constants } from 'node:fs';
import { mkdir, open, realpath, statfs } from 'node:fs/promises';
import { basename, isAbsolute, join, normalize, sep } from 'node:path';

export class PathRejected extends Error {
  constructor(
    readonly step: number,
    readonly reason: string,
    readonly inputHash: string,
  ) {
    super(`path rejected at step ${step}: ${reason}`);
    this.name = 'PathRejected';
  }
}

const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/u;
const RESERVED_WINDOWS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * SECURITY §6.1. The only way from a stored relative path to an absolute one.
 * Returns an absolute path that is guaranteed to be inside `root`.
 */
export async function resolveLibraryPath(root: string, relative: string): Promise<string> {
  // Step 1 has to run before anything touches the value: hashing a Buffer,
  // number, object or null throws a TypeError, which callers cannot tell apart
  // from a real server fault. A non-string is a rejected path, not a crash.
  if (typeof relative !== 'string') {
    const sentinel = await sha256Hex(Buffer.from(`non-string:${typeof relative}`, 'utf8'));
    throw new PathRejected(1, 'invalid input', sentinel);
  }

  const input = relative;
  const hash = await sha256Hex(Buffer.from(input, 'utf8'));

  if (relative.length === 0 || Buffer.byteLength(relative) > 1024) {
    throw new PathRejected(1, 'invalid input', hash);
  }
  if (CONTROL_RE.test(relative)) throw new PathRejected(2, 'control character', hash);
  if (
    isAbsolute(relative) ||
    /^[A-Za-z]:/.test(relative) ||
    relative.startsWith('\\\\') ||
    relative.startsWith('~')
  ) {
    throw new PathRejected(3, 'absolute or drive path', hash);
  }

  const segments = relative.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new PathRejected(4, 'empty or traversal segment', hash);
    }
    if (Buffer.byteLength(segment) > 240) throw new PathRejected(4, 'segment too long', hash);
  }

  const normalised = segments.map((segment) => segment.normalize('NFC'));
  for (const segment of normalised) {
    if (/^\s+$/.test(segment) || /^\.+$/.test(segment)) {
      throw new PathRejected(5, 'whitespace or dots segment', hash);
    }
    if (RESERVED_WINDOWS.test(segment)) {
      throw new PathRejected(6, 'reserved Windows device name', hash);
    }
  }

  const rootReal = await realpath(root);
  const candidate = join(rootReal, ...normalised);
  const normalisedCandidate = normalize(candidate);
  if (normalisedCandidate !== rootReal && !normalisedCandidate.startsWith(rootReal + sep)) {
    throw new PathRejected(7, 'escaped root', hash);
  }

  // The target may not exist yet (writes). The parent must resolve inside root.
  const parent = normalize(join(normalisedCandidate, '..'));
  const parentReal = await realpath(parent);
  if (parentReal !== rootReal && !parentReal.startsWith(rootReal + sep)) {
    throw new PathRejected(8, 'symlink escaped root', hash);
  }

  return normalisedCandidate;
}

/** Opens a library file without following a final-component symlink. */
export async function openLibraryFileReadOnly(path: string): Promise<Awaited<ReturnType<typeof open>>> {
  return open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
}

/**
 * SECURITY §6.1: creates `relativeDir` under `root` one segment at a time, so a component that
 * is a symlink out of `root` is rejected *before* anything is created through it.
 *
 * `resolveLibraryPath` validates the parent of a target, which means it can only run once that
 * parent exists: a new album directory has no parent to `realpath` yet. Creating the directory
 * first and resolving afterwards (what the organise worker used to do) let a symlink planted in
 * the library (`Artist → /elsewhere`) carry `mkdir -p` outside the root; the target resolve then
 * failed, but the directory had already been created. Walking top-down keeps both properties:
 * each prefix validates its parent, and the child is created only after that.
 */
export async function ensureLibraryDirectory(root: string, relativeDir: string): Promise<string> {
  const segments = relativeDir.split('/').filter((segment) => segment !== '');
  let current = '';
  for (const segment of segments) {
    current = current === '' ? segment : `${current}/${segment}`;
    const resolved = await resolveLibraryPath(root, current);
    await mkdir(resolved).catch((error: NodeJS.ErrnoException) => {
      // An existing entry (directory, file or symlink) is not this function's business; the
      // resolve of the next prefix rejects a symlink that leaves the root, and a file component
      // fails the following mkdir with ENOTDIR, which the caller reports as one failed entry.
      if (error.code !== 'EEXIST') throw error;
    });
  }
  if (current === '') return realpath(root);
  return resolveLibraryPath(root, current);
}

export async function freeBytes(path: string): Promise<number> {
  const stats = await statfs(path);
  return Number(stats.bavail) * Number(stats.bsize);
}

export function safeBasename(path: string): string {
  return basename(path);
}

async function sha256Hex(data: Buffer): Promise<string> {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(data).digest('hex');
}

export interface DiskSpace {
  freeBytes: number;
  totalBytes: number;
}

export async function diskSpace(path: string): Promise<DiskSpace> {
  const stats = await statfs(path);
  return {
    freeBytes: Number(stats.bavail) * Number(stats.bsize),
    totalBytes: Number(stats.blocks) * Number(stats.bsize),
  };
}

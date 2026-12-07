import { Platform } from 'react-native';
import { useEffect, useState } from 'react';

import { apiConfig } from '@/core/config/apiConfig';
import { api } from '@/core/services';

/** A cover reference is a server id, never a path. */
export type CoverRef = { kind: 'track' | 'album'; id: string; hasCover: boolean };

export type CoverEntry = { uri: string | null; at: number };

/**
 * How many covers the process keeps in memory. Each entry is a base64 data URI, so an
 * unbounded map is a leak that grows with every album the user scrolls past; 32 is enough for
 * a screen's worth of art and small enough that the process never holds a library's worth.
 */
export const coverMemoryLimit = 32;

const memory = new Map<string, CoverEntry>();
const albumTracks = new Map<string, string | null>();
const inFlight = new Map<string, Promise<string | null>>();

/**
 * Inserts into a bounded LRU. A `Map` iterates in insertion order, so the first key is the
 * least recently used one: re-inserting an existing key moves it to the back, and the oldest
 * keys are dropped until the map fits. Pure, so `cover.test.ts` proves eviction without the
 * network or the filesystem.
 */
export function rememberCover(
  cache: Map<string, CoverEntry>,
  key: string,
  entry: CoverEntry,
  limit: number = coverMemoryLimit,
): void {
  cache.delete(key);
  cache.set(key, entry);
  while (cache.size > Math.max(0, limit)) {
    const oldest = cache.keys().next();
    if (oldest.done) return;
    cache.delete(oldest.value);
  }
}

function keyOf(ref: CoverRef): string {
  return `${ref.kind}_${ref.id}`;
}

/**
 * Cover art, read-through cached.
 *
 * Why this is not an `<Image source={{uri}}>`: the cover route needs the bearer header, and the
 * repository is the only place that may touch the token gate. Bytes become a data URI, which
 * renders identically on native and web and cannot be re-requested by the platform's image
 * pipeline with a stale token.
 *
 * Rules: a 404 / empty body is an answer (`no_cover`) — cached, never retried; a failure serves
 * stale disk bytes rather than throwing; `forgetCovers()` on sign-out drops every key, because
 * they are server ids (ADR-0007). The memory half is a bounded LRU (`coverMemoryLimit`), so a
 * long session cannot accumulate one data URI per cover it has ever painted.
 */
export async function loadCover(ref: CoverRef): Promise<string | null> {
  if (!ref.hasCover) return null;
  const key = keyOf(ref);
  const cached = memory.get(key);
  if (cached && Date.now() - cached.at < apiConfig.coverCacheMaxAgeMs) {
    rememberCover(memory, key, cached);
    return cached.uri;
  }
  const running = inFlight.get(key);
  if (running) return running;

  const task = fetchCover(ref, key, cached).finally(() => inFlight.delete(key));
  inFlight.set(key, task);
  return task;
}

async function fetchCover(
  ref: CoverRef,
  key: string,
  stale: CoverEntry | undefined,
): Promise<string | null> {
  const disk = await readDisk(key);
  if (disk && Date.now() - disk.at < apiConfig.coverCacheMaxAgeMs) {
    rememberCover(memory, key, disk);
    return disk.uri;
  }
  try {
    const trackId = ref.kind === 'album' ? await resolveAlbumTrack(ref.id) : ref.id;
    if (!trackId) {
      await absent(key);
      return null;
    }
    const answer = await api.bytes(`/tracks/${trackId}/cover`);
    if (!answer || answer.bytes.length === 0) {
      await absent(key);
      return null;
    }
    const uri = toDataUri(answer.bytes, answer.contentType);
    const entry = { uri, at: Date.now() };
    rememberCover(memory, key, entry);
    await writeDisk(key, entry);
    return uri;
  } catch {
    // Offline (or a rejected request): stale bytes are better than a monogram, and a failure is
    // never memoised, so the next read tries again.
    const fallback = stale ?? disk;
    if (fallback) {
      rememberCover(memory, key, fallback);
      return fallback.uri;
    }
    return null;
  }
}

/** The cover route is per track; an album cover is reached through a track that reports one. */
async function resolveAlbumTrack(albumId: string): Promise<string | null> {
  if (albumTracks.has(albumId)) return albumTracks.get(albumId) ?? null;
  const page = await api.request<{ items?: { id: string; hasCover?: boolean }[] }>('/tracks', {
    query: { albumId, limit: 50 },
  });
  const track = page.items?.find((item) => item.hasCover);
  const id = track?.id ?? null;
  albumTracks.set(albumId, id);
  return id;
}

async function absent(key: string): Promise<void> {
  rememberCover(memory, key, { uri: null, at: Date.now() });
  await deleteDisk(key);
}

export function forgetCovers(): void {
  memory.clear();
  albumTracks.clear();
  inFlight.clear();
}

/**
 * Clears every cached cover, memory and disk. Called by `clearSessionState()` at a session
 * boundary: the keys are server ids, so the next server must not inherit them (ADR-0007).
 * The disk half is best effort; the memory half is what renders.
 */
export async function clearCoverCache(): Promise<void> {
  forgetCovers();
  const fs = await files();
  if (fs) {
    const dir = new fs.Directory(fs.Paths.cache, 'covers');
    if (dir.exists) dir.delete();
  }
}

// --- disk (native only) ------------------------------------------------------
// Web is a screenshot harness, not a shipped target; a memory cache is enough there.

type FsModule = typeof import('expo-file-system');

let fsModule: Promise<FsModule | null> | null = null;

function files(): Promise<FsModule | null> {
  if (Platform.OS === 'web') return Promise.resolve(null);
  fsModule ??= import('expo-file-system').catch(() => null);
  return fsModule;
}

async function coverDir(mod: FsModule): Promise<InstanceType<FsModule['Directory']>> {
  const dir = new mod.Directory(mod.Paths.cache, 'covers');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

async function readDisk(key: string): Promise<CoverEntry | undefined> {
  const mod = await files();
  if (!mod) return undefined;
  try {
    const dir = await coverDir(mod);
    const data = new mod.File(dir, `${key}.bin`);
    const meta = new mod.File(dir, `${key}.json`);
    if (!data.exists || !meta.exists) return undefined;
    const parsed = JSON.parse(meta.textSync()) as { at?: number; contentType?: string };
    const uri = toDataUri(data.bytesSync(), parsed.contentType ?? 'image/jpeg');
    return { uri, at: typeof parsed.at === 'number' ? parsed.at : 0 };
  } catch {
    return undefined;
  }
}

async function writeDisk(key: string, entry: CoverEntry): Promise<void> {
  const mod = await files();
  if (!mod || !entry.uri) return;
  try {
    const dir = await coverDir(mod);
    const separator = entry.uri.indexOf(',');
    const contentType = entry.uri.slice(5, entry.uri.indexOf(';'));
    const bytes = fromBase64(entry.uri.slice(separator + 1));
    new mod.File(dir, `${key}.bin`).writeSync(bytes);
    new mod.File(dir, `${key}.json`).writeSync(JSON.stringify({ at: entry.at, contentType }));
  } catch {
    // A cache that cannot be written is not an error the user should see.
  }
}

async function deleteDisk(key: string): Promise<void> {
  const mod = await files();
  if (!mod) return;
  try {
    const dir = await coverDir(mod);
    for (const suffix of ['.bin', '.json']) {
      const file = new mod.File(dir, `${key}${suffix}`);
      if (file.exists) file.delete();
    }
  } catch {
    // ignored, as above
  }
}

// --- base64 ------------------------------------------------------------------

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1] ?? 0;
    const c = bytes[index + 2] ?? 0;
    const triple = (a << 16) | (b << 8) | c;
    out += ALPHABET[(triple >> 18) & 63] ?? '';
    out += ALPHABET[(triple >> 12) & 63] ?? '';
    out += index + 1 < bytes.length ? (ALPHABET[(triple >> 6) & 63] ?? '') : '=';
    out += index + 2 < bytes.length ? (ALPHABET[triple & 63] ?? '') : '=';
  }
  return out;
}

export function fromBase64(value: string): Uint8Array {
  const clean = value.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let cursor = 0;
  for (let index = 0; index < clean.length; index += 4) {
    const a = ALPHABET.indexOf(clean[index] ?? 'A');
    const b = ALPHABET.indexOf(clean[index + 1] ?? 'A');
    const c = ALPHABET.indexOf(clean[index + 2] ?? 'A');
    const d = ALPHABET.indexOf(clean[index + 3] ?? 'A');
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (cursor < out.length) out[cursor++] = (triple >> 16) & 255;
    if (cursor < out.length) out[cursor++] = (triple >> 8) & 255;
    if (cursor < out.length) out[cursor++] = triple & 255;
  }
  return out;
}

export function toDataUri(bytes: Uint8Array, contentType: string): string {
  return `data:${contentType};base64,${toBase64(bytes)}`;
}

/** Resolves a cover to a renderable URI, or `undefined` while it is loading / absent. */
export function useCover(ref: CoverRef | null): string | undefined {
  const [uri, setUri] = useState<string | undefined>(() => {
    if (!ref) return undefined;
    return memory.get(keyOf(ref))?.uri ?? undefined;
  });

  useEffect(() => {
    if (!ref) return;
    let live = true;
    void loadCover(ref).then((value) => {
      if (live) setUri(value ?? undefined);
    });
    return () => {
      live = false;
    };
  }, [ref?.kind, ref?.id, ref?.hasCover]);

  return uri;
}

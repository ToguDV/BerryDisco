import { createHash, randomBytes } from 'node:crypto';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Artist photo validation and content-addressed storage (ADR-0028).
 *
 * Images come from `upload.wikimedia.org` through the guarded client. Only JPEG, PNG and WebP are
 * accepted, the declared `Content-Type` must be exact and agree with the magic bytes, and the
 * payload is capped at 2 MiB. The bytes live under
 * `derived/enrichment/artist/<sha256>.<ext>`; the payload only carries the content type and digest.
 */

export const ARTIST_IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ArtistImageContentType = (typeof ARTIST_IMAGE_CONTENT_TYPES)[number];

export const ENRICHMENT_MAX_ARTIST_IMAGE_BYTES = 2 * 1024 * 1024;

export function isArtistImageContentType(value: string): value is ArtistImageContentType {
  return (ARTIST_IMAGE_CONTENT_TYPES as readonly string[]).includes(value);
}

/** Detects the image family from magic bytes; SVG, GIF and HTML return null. */
export function sniffImageContentType(bytes: Uint8Array): ArtistImageContentType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function artistImageExtension(contentType: ArtistImageContentType): 'jpg' | 'png' | 'webp' {
  switch (contentType) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
  }
}

/** Relative to `derivedRoot`, matching the cover cache's content-addressed layout. */
export function enrichmentImageRelativePath(
  kind: 'artist' | 'album',
  sha256: string,
  contentType: ArtistImageContentType,
): string {
  return join('enrichment', kind, `${sha256}.${artistImageExtension(contentType)}`);
}

/** Artist photos live under `derived/enrichment/artist/`. */
export function artistImageRelativePath(
  sha256: string,
  contentType: ArtistImageContentType,
): string {
  return enrichmentImageRelativePath('artist', sha256, contentType);
}

/** External album covers live under `derived/enrichment/album/` (ADR-0029). */
export function albumCoverRelativePath(
  sha256: string,
  contentType: ArtistImageContentType,
): string {
  return enrichmentImageRelativePath('album', sha256, contentType);
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export interface ArtistImageDownload {
  bytes: Buffer;
  contentType: ArtistImageContentType;
  sha256: string;
}

/** Atomic temp file + rename, so a concurrent reader never sees a half-written image. */
export async function writeEnrichmentImageFile(
  derivedRoot: string,
  kind: 'artist' | 'album',
  image: ArtistImageDownload,
): Promise<void> {
  const target = join(derivedRoot, enrichmentImageRelativePath(kind, image.sha256, image.contentType));
  await mkdir(dirname(target), { recursive: true });
  const temp = `${target}.part-${randomBytes(6).toString('hex')}`;
  try {
    await writeFile(temp, image.bytes, { flag: 'wx', mode: 0o640 });
    await rename(temp, target);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

export async function writeArtistImageFile(
  derivedRoot: string,
  image: ArtistImageDownload,
): Promise<void> {
  await writeEnrichmentImageFile(derivedRoot, 'artist', image);
}

export async function writeAlbumCoverFile(
  derivedRoot: string,
  image: ArtistImageDownload,
): Promise<void> {
  await writeEnrichmentImageFile(derivedRoot, 'album', image);
}

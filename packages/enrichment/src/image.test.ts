import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  albumCoverRelativePath,
  artistImageRelativePath,
  enrichmentImageRelativePath,
  sniffImageContentType,
  writeAlbumCoverFile,
  writeArtistImageFile,
  sha256Hex,
} from './image.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);

describe('artist image helpers', () => {
  it('sniffs JPEG, PNG and WebP magic bytes and rejects SVG, GIF and HTML', () => {
    expect(sniffImageContentType(JPEG)).toBe('image/jpeg');
    expect(sniffImageContentType(PNG)).toBe('image/png');
    expect(sniffImageContentType(WEBP)).toBe('image/webp');
    expect(sniffImageContentType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImageContentType(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffImageContentType(Buffer.from('<html></html>'))).toBeNull();
  });

  it('builds content-addressed relative paths and writes atomically', async () => {
    const root = await mkdtemp(join(tmpdir(), 'berrydisco-artist-image-'));
    try {
      const bytes = PNG;
      const sha256 = sha256Hex(bytes);
      expect(artistImageRelativePath(sha256, 'image/png')).toBe(
        join('enrichment', 'artist', `${sha256}.png`),
      );
      await writeArtistImageFile(root, { bytes, contentType: 'image/png', sha256 });
      const written = await readFile(join(root, artistImageRelativePath(sha256, 'image/png')));
      expect(written.equals(bytes)).toBe(true);
      const info = await stat(join(root, artistImageRelativePath(sha256, 'image/png')));
      expect(info.size).toBe(bytes.length);

      expect(albumCoverRelativePath(sha256, 'image/png')).toBe(
        join('enrichment', 'album', `${sha256}.png`),
      );
      expect(enrichmentImageRelativePath('album', sha256, 'image/png')).toBe(
        albumCoverRelativePath(sha256, 'image/png'),
      );
      await writeAlbumCoverFile(root, { bytes, contentType: 'image/png', sha256 });
      const cover = await readFile(join(root, albumCoverRelativePath(sha256, 'image/png')));
      expect(cover.equals(bytes)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

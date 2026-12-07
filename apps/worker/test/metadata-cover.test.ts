/**
 * SECURITY §6.5 cover caps — the unit half of SEC-23 (`apps/api/test/security/cover-bomb.test.ts`
 * is the end-to-end half).
 *
 * Two caps guard the artwork decode, and they are different controls:
 *  - `MAX_COVER_BYTES` (16 MiB) bounds the compressed payload in the tag block;
 *  - `MAX_COVER_PIXELS` (16 000 000) bounds the bitmap it inflates to, which the byte cap cannot
 *    do: `test/fixtures/bomb-cover.flac` carries 147 MB of RGB in 142 960 bytes.
 *
 * The cases below are the boundary, the shapes that motivated the number, and the one thing a pure
 * function cannot prove — that an image sitting *exactly* on the cap still converts, because sharp's
 * own `limitInputPixels` rejects only when `pixels > limitInputPixels`.
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_COVER_BYTES,
  MAX_COVER_PIXELS,
  coverPixels,
  coverRejection,
  coverSkipMessage,
  processCover,
} from '../src/metadata.js';

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A valid, decodable RGB PNG of `width` x `height` black pixels. */
function blackPng(width: number, height: number): Buffer {
  const scanline = Buffer.alloc(1 + width * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => scanline));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

let derivedRoot: string;

beforeEach(async () => {
  derivedRoot = await mkdtemp(join(tmpdir(), 'berrydisco-cover-'));
});

afterEach(async () => {
  await rm(derivedRoot, { recursive: true, force: true });
});

describe('cover pixel cap (SECURITY §6.5)', () => {
  it('counts one frame of a single-page image as width x height', () => {
    expect(coverPixels({ width: 1200, height: 1200 })).toBe(1_440_000);
    expect(coverPixels({ width: 600, height: 600, pages: 1 })).toBe(360_000);
  });

  it('accepts exactly the cap and rejects one row more', () => {
    expect(coverPixels({ width: 4000, height: 4000 })).toBe(MAX_COVER_PIXELS);
    expect(coverRejection(1024, { width: 4000, height: 4000 })).toBeNull();
    // Same pixel count, different shape: the cap is pixels, not an edge length.
    expect(coverRejection(1024, { width: 16_000, height: 1000 })).toBeNull();
    expect(coverRejection(1024, { width: 4000, height: 4001 })).toBe('too_many_pixels');
  });

  it('rejects a 6000 x 6000 scan that sharp would have decoded under its own default', () => {
    // 36 MP is well under sharp's 268 402 689 px default, so without this cap the bitmap (108 MB
    // as RGB, 144 MB as RGBA) would be allocated. This is the documented behaviour change.
    expect(coverRejection(1024, { width: 6000, height: 6000 })).toBe('too_many_pixels');
  });

  it('counts every page of a multi-page image', () => {
    expect(coverPixels({ width: 1000, height: 1000, pageHeight: 1000, pages: 16 })).toBe(
      MAX_COVER_PIXELS,
    );
    expect(coverRejection(1024, { width: 1000, pageHeight: 1000, pages: 17 })).toBe(
      'too_many_pixels',
    );
  });

  it('keeps the compressed cap in front of the pixel cap', () => {
    expect(coverRejection(MAX_COVER_BYTES, { width: 600, height: 600 })).toBeNull();
    expect(coverRejection(MAX_COVER_BYTES + 1, { width: 600, height: 600 })).toBe('too_many_bytes');
  });

  it('names the cap in the warning an import records', () => {
    expect(coverSkipMessage('too_many_pixels')).toContain('16 megapixel');
    expect(coverSkipMessage('too_many_bytes')).toContain('16 MiB');
    expect(coverSkipMessage('too_large_output')).toContain('the track has no cover');
  });

  it('stores nothing for a cover one row over the cap', async () => {
    const outcome = await processCover(blackPng(4000, 4001), derivedRoot);
    expect(outcome).toEqual({ stored: false, rejection: 'too_many_pixels' });
    const listed = await readdir(derivedRoot).catch(() => [] as string[]);
    expect(listed).toEqual([]);
  });

  it('still converts a cover that sits exactly on the cap', async () => {
    const outcome = await processCover(blackPng(4000, 4000), derivedRoot);
    expect(outcome.stored).toBe(true);
    expect(outcome.stored ? outcome.sha256 : null).toMatch(/^[0-9a-f]{64}$/);
    const entries = await readdir(join(derivedRoot, 'cover'));
    expect(entries).toHaveLength(1);
  });
});

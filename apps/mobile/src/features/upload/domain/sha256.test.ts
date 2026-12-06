import { createHash } from 'node:crypto';

import { Sha256, sha256Hex } from '@/features/upload/domain/sha256';

/**
 * FIPS 180-4 vectors: the empty string, `abc` and `message digest` are the published ones, and
 * the 1 MiB pattern is checked against Node's own `crypto`, which is the reference
 * implementation this port replaces (`expo-crypto` cannot stream a 20 MiB file).
 */

const encode = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'));

function pattern(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) bytes[index] = (index * 31 + 7) % 251;
  return bytes;
}

describe('sha256', () => {
  it('matches the NIST vector for the empty string', () => {
    expect(sha256Hex(new Uint8Array(0))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('matches the NIST vector for "abc"', () => {
    expect(sha256Hex(encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('matches the NIST vector for "message digest"', () => {
    expect(sha256Hex(encode('message digest'))).toBe(
      'f7846f55cf23e14eebeab5b4e1550cad5b509e3348fbc4efa3a1413d393cb650',
    );
  });

  it('matches Node crypto for a 1 MiB pattern', () => {
    const bytes = pattern(1 << 20);
    const expected = createHash('sha256').update(bytes).digest('hex');
    expect(sha256Hex(bytes)).toBe(expected);
  });

  it('is identical whether the input arrives in one window or many', () => {
    const bytes = pattern(70_001);
    const oneShot = sha256Hex(bytes);

    const digest = new Sha256();
    let offset = 0;
    // Deliberately awkward boundaries: block edges, a single byte, and a window larger than the
    // rest of the file.
    for (const size of [1, 63, 64, 65, 1000, 4096, 65_536, bytes.length]) {
      if (offset >= bytes.length) break;
      const end = Math.min(bytes.length, offset + size);
      digest.update(bytes.subarray(offset, end));
      offset = end;
    }
    expect(digest.digestHex()).toBe(oneShot);
  });

  it('handles a length that lands exactly at the padding edge', () => {
    // 55 and 56 bytes are the two sides of "does the length fit in this block?".
    for (const size of [54, 55, 56, 57, 63, 64, 65, 119, 120, 128]) {
      const bytes = pattern(size);
      expect(sha256Hex(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });

  it('is idempotent and refuses updates after the digest', () => {
    const digest = new Sha256().update(encode('abc'));
    const first = digest.digestHex();
    expect(digest.digestHex()).toBe(first);
    expect(() => digest.update(encode('more'))).toThrow();
  });
});

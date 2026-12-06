import { fromBase64, toBase64 } from './media/cover';
import { uuidv7 } from './uuid';

describe('uuidv7', () => {
  it('encodes the timestamp big-endian in the first 48 bits and sets the version', () => {
    const value = uuidv7(0x010203040506, () => new Uint8Array(10).fill(0xab));
    expect(value).toBe('01020304-0506-7bab-abab-abababababab');
  });

  it('sorts by creation time', () => {
    const first = uuidv7(1_000, () => new Uint8Array(10).fill(1));
    const second = uuidv7(2_000, () => new Uint8Array(10).fill(2));
    expect(first < second).toBe(true);
  });

  it('is a valid v7 with the RFC 4122 variant', () => {
    const value = uuidv7();
    expect(value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('base64', () => {
  it('round-trips every remainder length', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
      const bytes = new Uint8Array(Array.from({ length }, (_, index) => (index * 37 + 11) % 256));
      expect(Array.from(fromBase64(toBase64(bytes)))).toEqual(Array.from(bytes));
    }
  });
});

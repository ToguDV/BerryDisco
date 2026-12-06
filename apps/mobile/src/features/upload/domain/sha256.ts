/**
 * SHA-256, incremental and dependency-free.
 *
 * The upload pipeline needs the digest of a whole file before `POST /uploads` (the server uses
 * it for early dedupe, `API.md` §7.2), and `expo-crypto` only offers a one-shot digest of a
 * value it already holds — hashing a 500 MB file through it would mean reading the file into
 * one buffer first. This implementation lets `IoUploadFileSource` stream 1 MiB windows and keep
 * 64 bytes of state, so the memory cost is a window, not the file.
 *
 * FIPS 180-4. Tested against the NIST vectors (empty string, `abc`) and against Node's
 * `crypto` for a 1 MiB pattern (`sha256.test.ts`).
 */

/** FIPS 180-4 §4.2.2, the 64 round constants. */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** FIPS 180-4 §5.3.3, the initial hash value. */
const H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotr(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

/** Indexed read with a defined fallback, so `noUncheckedIndexedAccess` costs no assertions. */
function u(array: ArrayLike<number>, index: number): number {
  return array[index] ?? 0;
}

function compress(state: Uint32Array, block: Uint8Array, offset: number): void {
  const w = new Uint32Array(64);
  for (let index = 0; index < 16; index += 1) {
    const at = offset + index * 4;
    w[index] = ((u(block, at) << 24) | (u(block, at + 1) << 16) | (u(block, at + 2) << 8) | u(block, at + 3)) >>> 0;
  }
  for (let index = 16; index < 64; index += 1) {
    const s0 = rotr(u(w, index - 15), 7) ^ rotr(u(w, index - 15), 18) ^ (u(w, index - 15) >>> 3);
    const s1 = rotr(u(w, index - 2), 17) ^ rotr(u(w, index - 2), 19) ^ (u(w, index - 2) >>> 10);
    w[index] = (u(w, index - 16) + s0 + u(w, index - 7) + s1) >>> 0;
  }

  let a = u(state, 0);
  let b = u(state, 1);
  let c = u(state, 2);
  let d = u(state, 3);
  let e = u(state, 4);
  let f = u(state, 5);
  let g = u(state, 6);
  let h = u(state, 7);

  for (let index = 0; index < 64; index += 1) {
    const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const choice = (e & f) ^ (~e & g);
    const temp1 = (h + s1 + choice + u(K, index) + u(w, index)) >>> 0;
    const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const majority = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (s0 + majority) >>> 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  state[0] = (u(state, 0) + a) >>> 0;
  state[1] = (u(state, 1) + b) >>> 0;
  state[2] = (u(state, 2) + c) >>> 0;
  state[3] = (u(state, 3) + d) >>> 0;
  state[4] = (u(state, 4) + e) >>> 0;
  state[5] = (u(state, 5) + f) >>> 0;
  state[6] = (u(state, 6) + g) >>> 0;
  state[7] = (u(state, 7) + h) >>> 0;
}

const HEX = '0123456789abcdef';

/** Streaming SHA-256: `update()` any number of windows, then one `digestHex()`. */
export class Sha256 {
  private readonly state = new Uint32Array(H0);
  private readonly buffer = new Uint8Array(64);
  private bufferLength = 0;
  private totalBytes = 0;
  private finalized: string | null = null;

  update(data: Uint8Array): this {
    if (this.finalized !== null) throw new Error('Sha256: update() after digest()');
    this.totalBytes += data.length;
    let offset = 0;

    if (this.bufferLength > 0) {
      const take = Math.min(64 - this.bufferLength, data.length);
      this.buffer.set(data.subarray(0, take), this.bufferLength);
      this.bufferLength += take;
      offset += take;
      if (this.bufferLength < 64) return this;
      compress(this.state, this.buffer, 0);
      this.bufferLength = 0;
    }

    while (offset + 64 <= data.length) {
      compress(this.state, data, offset);
      offset += 64;
    }
    if (offset < data.length) {
      this.buffer.set(data.subarray(offset), 0);
      this.bufferLength = data.length - offset;
    }
    return this;
  }

  /** Lowercase hex. Idempotent: the state is copied before padding. */
  digestHex(): string {
    if (this.finalized !== null) return this.finalized;

    const padded = new Uint8Array(this.bufferLength < 56 ? 64 : 128);
    padded.set(this.buffer.subarray(0, this.bufferLength));
    padded[this.bufferLength] = 0x80;

    // 64-bit big-endian bit length in the last eight bytes. A JS number is exact for the byte
    // counts a phone can hold (< 2^53), so the high word is a division, not a second counter.
    const bitLengthHigh = Math.floor(this.totalBytes / 0x20000000);
    const bitLengthLow = (this.totalBytes * 8) >>> 0;
    const end = padded.length;
    padded[end - 8] = (bitLengthHigh >>> 24) & 0xff;
    padded[end - 7] = (bitLengthHigh >>> 16) & 0xff;
    padded[end - 6] = (bitLengthHigh >>> 8) & 0xff;
    padded[end - 5] = bitLengthHigh & 0xff;
    padded[end - 4] = (bitLengthLow >>> 24) & 0xff;
    padded[end - 3] = (bitLengthLow >>> 16) & 0xff;
    padded[end - 2] = (bitLengthLow >>> 8) & 0xff;
    padded[end - 1] = bitLengthLow & 0xff;

    const state = new Uint32Array(this.state);
    for (let offset = 0; offset < padded.length; offset += 64) compress(state, padded, offset);

    let hex = '';
    for (const word of state) {
      hex += HEX.charAt((word >>> 28) & 0xf);
      hex += HEX.charAt((word >>> 24) & 0xf);
      hex += HEX.charAt((word >>> 20) & 0xf);
      hex += HEX.charAt((word >>> 16) & 0xf);
      hex += HEX.charAt((word >>> 12) & 0xf);
      hex += HEX.charAt((word >>> 8) & 0xf);
      hex += HEX.charAt((word >>> 4) & 0xf);
      hex += HEX.charAt(word & 0xf);
    }
    this.finalized = hex;
    return hex;
  }
}

/** One-shot digest of bytes already in memory (tests, small values). */
export function sha256Hex(bytes: Uint8Array): string {
  return new Sha256().update(bytes).digestHex();
}

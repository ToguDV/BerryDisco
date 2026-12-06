import * as Crypto from 'expo-crypto';

/**
 * UUID v7: a 48-bit millisecond timestamp followed by random bits, so ids sort by creation
 * time. The server treats every id as opaque; the ordering is for the client's own benefit
 * (upload queue rows, play-event ids).
 *
 * `now` and `random` are injectable so tests are deterministic.
 */
export function uuidv7(now: number = Date.now(), random: (length: number) => Uint8Array = randomBytes): string {
  const bytes = new Uint8Array(16);
  // 48-bit big-endian timestamp.
  let timestamp = now;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  const entropy = random(10);
  bytes[6] = 0x70 | ((entropy[0] ?? 0) & 0x0f);
  bytes[7] = entropy[1] ?? 0;
  bytes[8] = 0x80 | ((entropy[2] ?? 0) & 0x3f);
  for (let index = 0; index < 7; index += 1) bytes[9 + index] = entropy[3 + index] ?? 0;
  return format(bytes);
}

function randomBytes(length: number): Uint8Array {
  return Crypto.getRandomBytes(length);
}

function format(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join(''),
  ].join('-');
}

/** A random, URL-safe secret. Used where a token must not appear in a URL. */
export function randomSecret(bytes = 24): string {
  return Crypto.getRandomBytes(bytes)
    .reduce((out, byte) => out + byte.toString(16).padStart(2, '0'), '')
    .slice(0, bytes * 2);
}

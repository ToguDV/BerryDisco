/**
 * Tag write-back: shared types and binary helpers (ADR-0015).
 *
 * A plan describes the new file as an ordered list of parts: literal bytes we
 * generate (a tag header, a rebuilt `moov` box) and verbatim ranges copied from
 * the source file. The writer executes the plan against a temporary file, so the
 * audio payload is never re-encoded and never buffered in memory.
 */

export interface TagValues {
  title: string;
  /** Track credits in display order; the first one is the primary artist. */
  artists: string[];
  albumArtist: string;
  album: string;
  year: number | null;
  trackNo: number;
  discNo: number;
  genre: string | null;
}

export type PlanFormat = 'mp3' | 'flac' | 'mp4';

export interface SourceReader {
  readonly size: number;
  /** Reads `length` bytes at `start`; returns fewer only at end of file. */
  read: (start: number, length: number) => Promise<Buffer>;
}

export type PlanPart =
  | { kind: 'bytes'; data: Buffer }
  | { kind: 'copy'; start: number; end: number };

export interface TagPlan {
  format: PlanFormat;
  parts: PlanPart[];
}

/**
 * A format or tag version we cannot rewrite safely. Permanent: the index edit
 * stands and the API reports `tag_write_status = 'unsupported'`.
 */
export class TagWriteUnsupported extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'TagWriteUnsupported';
  }
}

export const MAX_TAG_BYTES = 64 * 1024 * 1024;
export const MAX_ATOM_BYTES = 128 * 1024 * 1024;

export function unsupported(reason: string, message: string): TagWriteUnsupported {
  return new TagWriteUnsupported(reason, message);
}

/** Syncsafe 28-bit integer used by ID3v2 sizes and MP4 `meta` children. */
export function readSyncsafe(buffer: Buffer, offset: number): number {
  return (
    ((buffer[offset]! & 0x7f) << 21) |
    ((buffer[offset + 1]! & 0x7f) << 14) |
    ((buffer[offset + 2]! & 0x7f) << 7) |
    (buffer[offset + 3]! & 0x7f)
  );
}

export function writeSyncsafe(value: number): Buffer {
  const out = Buffer.alloc(4);
  out[0] = (value >>> 21) & 0x7f;
  out[1] = (value >>> 14) & 0x7f;
  out[2] = (value >>> 7) & 0x7f;
  out[3] = value & 0x7f;
  return out;
}

export function uint32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value >>> 0, 0);
  return out;
}

let tempCounter = 0;

export function tempSuffix(): string {
  tempCounter = (tempCounter + 1) % 1_000_000;
  return `${process.pid.toString(36)}-${Date.now().toString(36)}-${tempCounter.toString(36)}`;
}

export function normaliseValues(values: TagValues): TagValues {
  const artists = values.artists.map((name) => name.trim()).filter(Boolean);
  return {
    ...values,
    artists: artists.length > 0 ? artists : ['Unknown Artist'],
    title: values.title.trim() || 'Untitled',
    albumArtist: values.albumArtist.trim() || artists[0] || 'Unknown Artist',
    album: values.album.trim() || 'Unknown Album',
    genre: values.genre?.trim() || null,
  };
}

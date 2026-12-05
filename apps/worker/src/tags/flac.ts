/**
 * FLAC / Vorbis comment writer (ADR-0015).
 *
 * Rebuilds the VORBIS_COMMENT metadata block and leaves every other block
 * (STREAMINFO, PICTURE, SEEKTABLE, PADDING) and the audio frames alone. Fields we
 * do not own (ReplayGain, MusicBrainz ids, encoder) are preserved in order.
 */
import type { PlanFormat, SourceReader, TagPlan, TagValues } from './plan.js';
import { MAX_TAG_BYTES, unsupported } from './plan.js';

export const FORMAT: PlanFormat = 'flac';

const BLOCK_STREAMINFO = 0;
const BLOCK_PADDING = 1;
const BLOCK_VORBIS_COMMENT = 4;
const MAX_BLOCK_LENGTH = 0xffffff;

const OWNED_FIELDS = new Set([
  'TITLE',
  'ARTIST',
  'ALBUMARTIST',
  'ALBUM',
  'TRACKNUMBER',
  'DISCNUMBER',
  'DATE',
  'GENRE',
]);

interface Block {
  type: number;
  data: Buffer;
}

function readBlockHeader(buffer: Buffer): { type: number; last: boolean; length: number } {
  const flag = buffer[0]!;
  return {
    type: flag & 0x7f,
    last: (flag & 0x80) !== 0,
    length: (buffer[1]! << 16) | (buffer[2]! << 8) | buffer[3]!,
  };
}

function writeBlockHeader(type: number, last: boolean, length: number): Buffer {
  const header = Buffer.alloc(4);
  header[0] = (last ? 0x80 : 0) | (type & 0x7f);
  header[1] = (length >>> 16) & 0xff;
  header[2] = (length >>> 8) & 0xff;
  header[3] = length & 0xff;
  return header;
}

export interface VorbisComment {
  vendor: string;
  fields: string[];
}

export function parseVorbisComment(data: Buffer): VorbisComment {
  let offset = 0;
  const readLength = (): number => {
    if (offset + 4 > data.length) throw unsupported('truncated_tag', 'Truncated comment block.');
    const value = data.readUInt32LE(offset);
    offset += 4;
    return value;
  };
  const vendorLength = readLength();
  if (offset + vendorLength > data.length) {
    throw unsupported('truncated_tag', 'Truncated vendor string.');
  }
  const vendor = data.subarray(offset, offset + vendorLength).toString('utf8');
  offset += vendorLength;
  const count = readLength();
  if (count > 100_000) throw unsupported('truncated_tag', 'Implausible comment count.');
  const fields: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const length = readLength();
    if (offset + length > data.length) {
      throw unsupported('truncated_tag', 'Truncated comment field.');
    }
    fields.push(data.subarray(offset, offset + length).toString('utf8'));
    offset += length;
  }
  return { vendor, fields };
}

function serialiseVorbisComment(comment: VorbisComment): Buffer {
  const vendor = Buffer.from(comment.vendor, 'utf8');
  const parts: Buffer[] = [];
  const lengthPrefix = (value: number) => {
    const out = Buffer.alloc(4);
    out.writeUInt32LE(value, 0);
    return out;
  };
  parts.push(lengthPrefix(vendor.length), vendor, lengthPrefix(comment.fields.length));
  for (const field of comment.fields) {
    const encoded = Buffer.from(field, 'utf8');
    parts.push(lengthPrefix(encoded.length), encoded);
  }
  return Buffer.concat(parts);
}

function buildFields(values: TagValues, preserved: string[]): string[] {
  const fields = [`TITLE=${values.title}`];
  for (const artist of values.artists) fields.push(`ARTIST=${artist}`);
  fields.push(`ALBUMARTIST=${values.albumArtist}`, `ALBUM=${values.album}`);
  if (values.trackNo > 0) fields.push(`TRACKNUMBER=${values.trackNo}`);
  if (values.discNo > 0) fields.push(`DISCNUMBER=${values.discNo}`);
  if (values.year) fields.push(`DATE=${values.year}`);
  if (values.genre) fields.push(`GENRE=${values.genre}`);
  fields.push(...preserved);
  return fields;
}

export async function planFlac(reader: SourceReader, values: TagValues): Promise<TagPlan> {
  const magic = await reader.read(0, Math.min(4, reader.size));
  if (magic.toString('latin1') !== 'fLaC') {
    throw unsupported('not_flac', 'The file is not a FLAC stream.');
  }

  const blocks: Block[] = [];
  let offset = 4;
  let last = false;
  while (!last) {
    const header = await reader.read(offset, 4);
    if (header.length < 4) throw unsupported('truncated_tag', 'Truncated FLAC header.');
    const parsed = readBlockHeader(header);
    last = parsed.last;
    if (parsed.length > MAX_TAG_BYTES) {
      throw unsupported('tag_too_large', 'A FLAC metadata block is larger than 64 MiB.');
    }
    if (offset + 4 + parsed.length > reader.size) {
      throw unsupported('truncated_tag', 'A FLAC metadata block is truncated.');
    }
    const data =
      parsed.length > 0 ? await reader.read(offset + 4, parsed.length) : Buffer.alloc(0);
    blocks.push({ type: parsed.type, data });
    offset += 4 + parsed.length;
    if (blocks.length > 4096) throw unsupported('truncated_tag', 'Too many metadata blocks.');
  }

  if (blocks[0]?.type !== BLOCK_STREAMINFO) {
    throw unsupported('missing_streaminfo', 'The FLAC stream does not start with STREAMINFO.');
  }

  const audioStart = offset;
  const commentIndex = blocks.findIndex((block) => block.type === BLOCK_VORBIS_COMMENT);
  const existingComment =
    commentIndex >= 0 ? parseVorbisComment(blocks[commentIndex]!.data) : null;
  const preservedFields = (existingComment?.fields ?? []).filter((field) => {
    const key = field.split('=')[0]?.toUpperCase() ?? '';
    return !OWNED_FIELDS.has(key);
  });
  const comment = serialiseVorbisComment({
    vendor: existingComment?.vendor || 'BerryDisco',
    fields: buildFields(values, preservedFields),
  });
  if (comment.length > MAX_BLOCK_LENGTH) {
    throw unsupported('tag_too_large', 'The rebuilt comment block exceeds 16 MiB.');
  }

  const rebuilt = blocks.filter((block) => block.type !== BLOCK_VORBIS_COMMENT);
  const insertAt = commentIndex >= 0 ? Math.min(commentIndex, rebuilt.length) : 1;
  rebuilt.splice(insertAt, 0, { type: BLOCK_VORBIS_COMMENT, data: comment });

  const oldTotal = blocks.reduce((total, block) => total + 4 + block.data.length, 4);
  const newTotal = rebuilt.reduce((total, block) => total + 4 + block.data.length, 4);

  // Keep the audio payload at the same offset when the tag shrank, by growing a
  // PADDING block. FLAC frames are self-contained, so a shift is harmless, but a
  // stable offset keeps external seek indexes valid.
  if (newTotal < oldTotal) {
    const delta = Math.min(oldTotal - newTotal, MAX_BLOCK_LENGTH - 4);
    const paddingIndex = rebuilt.findIndex((block) => block.type === BLOCK_PADDING);
    if (paddingIndex >= 0) {
      const padding = rebuilt[paddingIndex]!;
      if (padding.data.length + delta <= MAX_BLOCK_LENGTH) {
        rebuilt[paddingIndex] = {
          type: BLOCK_PADDING,
          data: Buffer.alloc(padding.data.length + delta, 0),
        };
      }
    } else if (delta > 0) {
      rebuilt.push({ type: BLOCK_PADDING, data: Buffer.alloc(delta, 0) });
    }
  }

  const header = Buffer.concat(
    rebuilt.map((block, index) =>
      Buffer.concat([
        writeBlockHeader(block.type, index === rebuilt.length - 1, block.data.length),
        block.data,
      ]),
    ),
  );

  const parts: Array<{ kind: 'bytes'; data: Buffer } | { kind: 'copy'; start: number; end: number }> = [
    { kind: 'bytes', data: Buffer.concat([Buffer.from('fLaC', 'latin1'), header]) },
  ];
  if (reader.size > audioStart) {
    parts.push({ kind: 'copy', start: audioStart, end: reader.size });
  }

  return { format: FORMAT, parts };
}


/**
 * MP3 / ID3v2 tag writer (ADR-0015).
 *
 * Rewrites the ID3v2 tag at the head of the file and keeps every frame we do not
 * own verbatim, so embedded artwork, ReplayGain and freeform frames survive. The
 * original tag version is preserved (v2.3 or v2.4) because frame size encoding
 * differs between them; v2.2 (3-character frame ids) is refused.
 */
import type { PlanFormat, PlanPart, SourceReader, TagPlan, TagValues } from './plan.js';
import {
  MAX_TAG_BYTES,
  readSyncsafe,
  unsupported,
  writeSyncsafe,
} from './plan.js';

export const FORMAT: PlanFormat = 'mp3';

/** Frames this writer owns. Everything else is copied through untouched. */
const OWNED_FRAMES = new Set([
  'TIT2',
  'TPE1',
  'TPE2',
  'TALB',
  'TRCK',
  'TPOS',
  'TYER',
  'TDRC',
  'TDAT',
  'TIME',
  'TCON',
]);

interface Id3Frame {
  id: string;
  flags: number;
  body: Buffer;
}

function deunsynchronise(input: Buffer): Buffer {
  const out = Buffer.alloc(input.length);
  let read = 0;
  let write = 0;
  while (read < input.length) {
    const byte = input[read]!;
    out[write] = byte;
    write += 1;
    read += 1;
    if (byte === 0xff && input[read] === 0x00) read += 1;
  }
  return out.subarray(0, write);
}

function frameSizeFor(buffer: Buffer, offset: number, major: number): number {
  return major === 4 ? readSyncsafe(buffer, offset) : buffer.readUInt32BE(offset);
}

function parseFrames(body: Buffer, start: number, major: number): Id3Frame[] {
  const frames: Id3Frame[] = [];
  let offset = start;
  while (offset + 10 <= body.length) {
    if (body[offset] === 0) break; // padding
    const id = body.subarray(offset, offset + 4).toString('latin1');
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const size = frameSizeFor(body, offset + 4, major);
    if (size <= 0 || offset + 10 + size > body.length) break;
    let flags = body.readUInt16BE(offset + 8);
    let payload = body.subarray(offset + 10, offset + 10 + size);
    if (major === 4 && (flags & 0x0002) !== 0) {
      // Per-frame unsynchronisation: undo it and clear the bit, otherwise the
      // payload we copy would be decoded twice.
      payload = deunsynchronise(payload);
      flags &= ~0x0002;
    }
    frames.push({ id, flags, body: Buffer.from(payload) });
    offset += 10 + size;
  }
  return frames;
}

function textFrameBody(text: string): Buffer {
  // Encoding 1 (UTF-16 with BOM) is valid in both v2.3 and v2.4, so one encoder
  // covers both versions.
  return Buffer.concat([Buffer.from([0x01, 0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
}

function latinFrameBody(text: string): Buffer {
  return Buffer.concat([Buffer.from([0x00]), Buffer.from(text, 'latin1')]);
}

function encodeFrame(id: string, body: Buffer, major: number, flags = 0): Buffer {
  const header = Buffer.alloc(10);
  header.write(id, 0, 'latin1');
  if (major === 4) writeSyncsafe(body.length).copy(header, 4);
  else header.writeUInt32BE(body.length, 4);
  header.writeUInt16BE(flags, 8);
  return Buffer.concat([header, body]);
}

function frameText(frames: Id3Frame[], id: string): string | null {
  const frame = frames.find((candidate) => candidate.id === id);
  if (!frame || frame.body.length < 2) return null;
  const encoding = frame.body[0]!;
  const raw = frame.body.subarray(1);
  if (encoding === 0) return raw.toString('latin1').replace(/\0+$/, '').trim() || null;
  if (encoding === 3) return raw.toString('utf8').replace(/\0+$/, '').trim() || null;
  if (encoding === 1 || encoding === 2) {
    // The BOM decides endianness; ffmpeg and iTunes both write one.
    const marker = raw.length >= 2 ? raw.readUInt16BE(0) : 0;
    const text =
      marker === 0xfffe
        ? raw.subarray(2).toString('utf16le')
        : marker === 0xfeff
          ? Buffer.from(raw.subarray(2)).swap16().toString('utf16le')
          : raw.toString('utf16le');
    return text.replace(/\0+$/, '').trim() || null;
  }
  return null;
}

function numberWithTotal(frame: Id3Frame[], id: string, value: number): string | null {
  if (value <= 0) return null;
  const text = frameText(frame, id);
  const total = text?.includes('/') ? text.split('/')[1]?.trim() : undefined;
  return total && /^\d+$/.test(total) && Number(total) > 0 ? `${value}/${total}` : String(value);
}

function buildId3v1(
  values: TagValues,
  previous: Buffer | null,
): Buffer {
  const out = Buffer.alloc(128, 0);
  out.write('TAG', 0, 'latin1');
  const put = (text: string, offset: number, length: number) => {
    const encoded = Buffer.from(text, 'latin1').subarray(0, length);
    encoded.copy(out, offset);
  };
  put(values.title, 3, 30);
  put(values.artists[0] ?? values.albumArtist, 33, 30);
  put(values.album, 63, 30);
  if (values.year) put(String(values.year), 93, 4);
  // Keep the previous comment + genre bytes: we do not model either field and
  // overwriting them would lose data for players that only read ID3v1.
  if (previous) previous.copy(out, 97, 97, 128);
  return out;
}

export async function planMp3(reader: SourceReader, values: TagValues): Promise<TagPlan> {
  const header = await reader.read(0, Math.min(10, reader.size));
  let major = 0;
  let existingTagSize = 0;
  let frames: Id3Frame[] = [];

  if (header.length >= 10 && header.subarray(0, 3).toString('latin1') === 'ID3') {
    major = header[3]!;
    const flags = header[5]!;
    const bodySize = readSyncsafe(header, 6);
    if (major !== 3 && major !== 4) {
      throw unsupported(
        'id3_version',
        `ID3v2.${major} is not supported; only ID3v2.3 and ID3v2.4 can be rewritten.`,
      );
    }
    if (bodySize > MAX_TAG_BYTES) {
      throw unsupported('tag_too_large', 'The existing tag is larger than 64 MiB.');
    }
    const footer = (flags & 0x10) !== 0 ? 10 : 0;
    existingTagSize = 10 + bodySize + footer;
    if (existingTagSize > reader.size) {
      throw unsupported('truncated_tag', 'The ID3v2 tag is truncated.');
    }
    let body = await reader.read(10, bodySize);
    if ((flags & 0x80) !== 0) body = deunsynchronise(body);
    let offset = 0;
    if ((flags & 0x40) !== 0) {
      // Extended header. v2.3 stores its size excluding the size field itself;
      // v2.4 stores a syncsafe size that includes it.
      offset = major === 3 ? 4 + body.readUInt32BE(0) : readSyncsafe(body, 0);
    }
    frames = parseFrames(body, Math.min(offset, body.length), major);
  } else {
    major = 4;
  }

  const kept = frames.filter((frame) => !OWNED_FRAMES.has(frame.id));
  const owned: Buffer[] = [
    encodeFrame('TIT2', textFrameBody(values.title), major),
  ];
  for (const artist of values.artists) {
    owned.push(encodeFrame('TPE1', textFrameBody(artist), major));
  }
  owned.push(encodeFrame('TPE2', textFrameBody(values.albumArtist), major));
  owned.push(encodeFrame('TALB', textFrameBody(values.album), major));

  const track = numberWithTotal(frames, 'TRCK', values.trackNo);
  if (track) owned.push(encodeFrame('TRCK', latinFrameBody(track), major));
  const disc = numberWithTotal(frames, 'TPOS', values.discNo);
  if (disc) owned.push(encodeFrame('TPOS', latinFrameBody(disc), major));
  if (values.year !== null && values.year !== undefined) {
    const year = String(values.year);
    owned.push(encodeFrame(major === 3 ? 'TYER' : 'TDRC', latinFrameBody(year), major));
  }
  if (values.genre) owned.push(encodeFrame('TCON', textFrameBody(values.genre), major));

  const keptBytes = kept.map((frame) => encodeFrame(frame.id, frame.body, major, frame.flags));
  const contentLength = owned.reduce((total, frame) => total + frame.length, 0) +
    keptBytes.reduce((total, frame) => total + frame.length, 0);

  // Reuse the existing tag size when the new frames fit, so the audio payload
  // does not move; otherwise round up to 1 KiB for future edits.
  const targetTagSize =
    existingTagSize > 0 && contentLength + 10 <= existingTagSize
      ? existingTagSize
      : Math.ceil((contentLength + 10 + 64) / 1024) * 1024;
  const bodyLength = targetTagSize - 10;
  if (bodyLength < contentLength) {
    throw unsupported('tag_too_large', 'The rebuilt tag does not fit.');
  }

  const tagHeader = Buffer.alloc(10);
  tagHeader.write('ID3', 0, 'latin1');
  tagHeader[3] = major;
  tagHeader[4] = 0;
  tagHeader[5] = 0;
  writeSyncsafe(bodyLength).copy(tagHeader, 6);
  const padding = Buffer.alloc(bodyLength - contentLength, 0);

  const parts: PlanPart[] = [
    { kind: 'bytes', data: Buffer.concat([tagHeader, ...owned, ...keptBytes, padding]) },
  ];

  const previousV1 =
    reader.size >= 128 ? await reader.read(reader.size - 128, 128) : Buffer.alloc(0);
  const hasV1 = previousV1.length === 128 && previousV1.subarray(0, 3).toString('latin1') === 'TAG';

  const audioStart = existingTagSize;
  const audioEnd = hasV1 ? reader.size - 128 : reader.size;
  if (audioEnd > audioStart) parts.push({ kind: 'copy', start: audioStart, end: audioEnd });
  if (hasV1) parts.push({ kind: 'bytes', data: buildId3v1(values, previousV1) });

  return { format: FORMAT, parts };
}


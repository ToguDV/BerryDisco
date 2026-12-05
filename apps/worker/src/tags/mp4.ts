/**
 * M4A / MP4 tag writer (ADR-0015).
 *
 * Rebuilds `moov.udta.meta.ilst` and keeps every other box. When the new `moov`
 * fits in the old one it is padded with a `free` box so the file layout does not
 * change at all; when it grows, every chunk offset that pointed past the old
 * `moov` is shifted by the same amount, which is what makes a `+faststart` file
 * (moov before mdat) stay valid. Fragmented files are refused.
 */
import type { PlanFormat, PlanPart, SourceReader, TagPlan, TagValues } from './plan.js';
import { MAX_ATOM_BYTES, uint32, unsupported } from './plan.js';

export const FORMAT: PlanFormat = 'mp4';

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'udta']);
const COPYRIGHT = '\u00a9';

interface Atom {
  type: string;
  start: number;
  size: number;
  headerSize: number;
}

function readAtoms(buffer: Buffer, start: number, end: number): Atom[] {
  const atoms: Atom[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('latin1');
    let headerSize = 8;
    if (size === 1) {
      if (offset + 16 > end) {
        throw unsupported('invalid_atom', `The ${type} box has a truncated 64-bit size.`);
      }
      size = Number(buffer.readBigUInt64BE(offset + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize || offset + size > end) {
      throw unsupported('invalid_atom', `The ${type} box has an invalid size.`);
    }
    atoms.push({ type, start: offset, size, headerSize });
    offset += size;
  }
  return atoms;
}

function atom(type: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(payload.length + 8, 0);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, payload]);
}

function slice(buffer: Buffer, item: Atom): Buffer {
  return buffer.subarray(item.start, item.start + item.size);
}

function dataBox(payload: Buffer, type = 1): Buffer {
  return atom('data', Buffer.concat([uint32(type), uint32(0), payload]));
}

function textItem(name: string, value: string): Buffer {
  return atom(name, dataBox(Buffer.from(value, 'utf8')));
}

function pairItem(name: string, value: number, total: number, length: 6 | 8): Buffer {
  const payload = Buffer.alloc(length, 0);
  payload.writeUInt16BE(value & 0xffff, 2);
  payload.writeUInt16BE(total & 0xffff, 4);
  // `trkn` carries two reserved trailing bytes, `disk` does not.
  return atom(name, dataBox(payload, 0));
}

interface IlstItem {
  type: string;
  buffer: Buffer;
  totals: { track?: number; disc?: number };
}

/**
 * `trkn`/`disk` payloads start with two reserved bytes, then the number, then the
 * total, so inside the `data` box body the number sits at offset 10.
 */
function readTotals(buffer: Buffer, item: Atom): IlstItem['totals'] {
  const totals: IlstItem['totals'] = {};
  for (const child of readAtoms(buffer, item.start + item.headerSize, item.start + item.size)) {
    if (child.type !== 'data') continue;
    const body = buffer.subarray(child.start + child.headerSize, child.start + child.size);
    if (body.length < 14) break;
    if (item.type === 'trkn') totals.track = body.readUInt16BE(12);
    if (item.type === 'disk') totals.disc = body.readUInt16BE(12);
  }
  return totals;
}

function readIlst(buffer: Buffer | null): IlstItem[] {
  if (!buffer) return [];
  const items: IlstItem[] = [];
  for (const item of readAtoms(buffer, 8, buffer.length)) {
    items.push({ type: item.type, buffer: slice(buffer, item), totals: readTotals(buffer, item) });
  }
  return items;
}

const OWNED_ITEMS = new Set([
  `${COPYRIGHT}nam`,
  `${COPYRIGHT}ART`,
  'aART',
  `${COPYRIGHT}alb`,
  'trkn',
  'disk',
  `${COPYRIGHT}day`,
  `${COPYRIGHT}gen`,
]);

function buildIlst(existing: IlstItem[], values: TagValues): Buffer {
  const totals = existing.find((item) => item.type === 'trkn')?.totals.track ?? 0;
  const discTotal = existing.find((item) => item.type === 'disk')?.totals.disc ?? 0;

  const owned: Buffer[] = [textItem(`${COPYRIGHT}nam`, values.title)];
  for (const artist of values.artists) owned.push(textItem(`${COPYRIGHT}ART`, artist));
  owned.push(
    textItem('aART', values.albumArtist),
    textItem(`${COPYRIGHT}alb`, values.album),
  );
  if (values.trackNo > 0) owned.push(pairItem('trkn', values.trackNo, totals, 8));
  if (values.discNo > 0) owned.push(pairItem('disk', values.discNo, discTotal, 6));
  if (values.year) owned.push(textItem(`${COPYRIGHT}day`, String(values.year)));
  if (values.genre) owned.push(textItem(`${COPYRIGHT}gen`, values.genre));

  const kept = existing
    .filter((item) => !OWNED_ITEMS.has(item.type))
    .map((item) => item.buffer);
  return atom('ilst', Buffer.concat([...owned, ...kept]));
}

function buildMeta(existing: Buffer | null, values: TagValues): Buffer {
  if (!existing) {
    const hdlr = atom(
      'hdlr',
      Buffer.concat([
        Buffer.alloc(4, 0),
        Buffer.alloc(4, 0),
        Buffer.from('mdir', 'latin1'),
        Buffer.from('appl', 'latin1'),
        Buffer.alloc(8, 0),
        Buffer.alloc(4, 0),
        Buffer.from([0]),
      ]),
    );
    return atom('meta', Buffer.concat([Buffer.alloc(4, 0), hdlr, buildIlst([], values)]));
  }

  // `meta` is a full box: a version/flags word precedes its children.
  let childrenStart = 12;
  let children: Atom[];
  try {
    children = readAtoms(existing, childrenStart, existing.length);
  } catch {
    // Some QuickTime writers emit `meta` without the version/flags word.
    childrenStart = 8;
    children = readAtoms(existing, childrenStart, existing.length);
  }

  const ilst = children.find((child) => child.type === 'ilst');
  const existingIlst = ilst
    ? existing.subarray(ilst.start, ilst.start + ilst.size)
    : null;
  const rebuilt = buildIlst(readIlst(existingIlst), values);
  const parts: Buffer[] = [
    Buffer.from(existing.subarray(8, childrenStart)),
  ];
  let replaced = false;
  for (const child of children) {
    if (child.type === 'ilst') {
      parts.push(rebuilt);
      replaced = true;
      continue;
    }
    parts.push(slice(existing, child));
  }
  if (!replaced) parts.push(rebuilt);
  return atom('meta', Buffer.concat(parts));
}

function buildUdta(existing: Buffer | null, values: TagValues): Buffer {
  if (!existing) {
    return atom('udta', buildMeta(null, values));
  }
  const children = readAtoms(existing, 8, existing.length);
  const meta = children.find((child) => child.type === 'meta');
  const rebuiltMeta = buildMeta(
    meta ? existing.subarray(meta.start, meta.start + meta.size) : null,
    values,
  );
  const parts: Buffer[] = [];
  let replaced = false;
  for (const child of children) {
    if (child.type === 'meta') {
      parts.push(rebuiltMeta);
      replaced = true;
      continue;
    }
    parts.push(slice(existing, child));
  }
  if (!replaced) parts.push(rebuiltMeta);
  return atom('udta', Buffer.concat(parts));
}

/** Shifts `stco`/`co64` entries that point at or past `threshold` in place. */
export function shiftChunkOffsets(buffer: Buffer, shift: number, threshold: number): void {
  const walk = (start: number, end: number): void => {
    for (const item of readAtoms(buffer, start, end)) {
      if (item.type === 'stco' || item.type === 'co64') {
        const body = item.start + item.headerSize;
        const count = buffer.readUInt32BE(body + 4);
        const entrySize = item.type === 'stco' ? 4 : 8;
        if (body + 8 + count * entrySize > item.start + item.size) {
          throw unsupported('invalid_atom', 'A chunk offset table is truncated.');
        }
        for (let index = 0; index < count; index += 1) {
          const at = body + 8 + index * entrySize;
          if (entrySize === 4) {
            const value = buffer.readUInt32BE(at);
            if (value < threshold) continue;
            const shifted = value + shift;
            if (shifted < 0 || shifted > 0xffffffff) {
              throw unsupported('offset_overflow', 'A chunk offset does not fit in 32 bits.');
            }
            buffer.writeUInt32BE(shifted, at);
          } else {
            const value = buffer.readBigUInt64BE(at);
            if (value < BigInt(threshold)) continue;
            buffer.writeBigUInt64BE(value + BigInt(shift), at);
          }
        }
        continue;
      }
      if (CONTAINERS.has(item.type)) {
        walk(item.start + item.headerSize, item.start + item.size);
      }
    }
  };
  walk(0, buffer.length);
}

async function scanTopLevel(reader: SourceReader): Promise<Atom[]> {
  const atoms: Atom[] = [];
  let offset = 0;
  while (offset + 8 <= reader.size) {
    const head = await reader.read(offset, Math.min(16, reader.size - offset));
    let size = head.readUInt32BE(0);
    const type = head.subarray(4, 8).toString('latin1');
    let headerSize = 8;
    if (size === 1) {
      if (head.length < 16) throw unsupported('invalid_atom', 'Truncated 64-bit box size.');
      size = Number(head.readBigUInt64BE(8));
      headerSize = 16;
    } else if (size === 0) {
      size = reader.size - offset;
    }
    if (size < headerSize || offset + size > reader.size) {
      throw unsupported('invalid_atom', `The ${type} box has an invalid size.`);
    }
    atoms.push({ type, start: offset, size, headerSize });
    offset += size;
  }
  return atoms;
}

export async function planMp4(reader: SourceReader, values: TagValues): Promise<TagPlan> {
  const top = await scanTopLevel(reader);
  if (top.some((item) => item.type === 'moof' || item.type === 'mfra')) {
    throw unsupported(
      'fragmented_mp4',
      'Fragmented MP4 files cannot be tagged in place; remux them without fragmentation.',
    );
  }
  const moov = top.find((item) => item.type === 'moov');
  if (!moov) throw unsupported('missing_moov', 'The file has no moov box.');
  if (moov.size > MAX_ATOM_BYTES) {
    throw unsupported('tag_too_large', 'The moov box is larger than 128 MiB.');
  }

  const moovBuffer = await reader.read(moov.start, moov.size);
  const moovAtoms = readAtoms(moovBuffer, 0, moovBuffer.length);
  if (moovAtoms[0]?.type !== 'moov') {
    throw unsupported('invalid_atom', 'The moov box could not be parsed.');
  }

  const children = readAtoms(moovBuffer, moov.headerSize, moovBuffer.length);
  const udta = children.find((child) => child.type === 'udta');
  const rebuiltUdta = buildUdta(udta ? slice(moovBuffer, udta) : null, values);
  const rebuiltChildren: Buffer[] = [];
  let replaced = false;
  for (const child of children) {
    if (child.type === 'udta') {
      rebuiltChildren.push(rebuiltUdta);
      replaced = true;
      continue;
    }
    rebuiltChildren.push(slice(moovBuffer, child));
  }
  if (!replaced) rebuiltChildren.push(rebuiltUdta);

  let childrenBytes = Buffer.concat(rebuiltChildren);
  let newMoov = atom('moov', childrenBytes);
  const pad = moov.size - newMoov.length;
  if (pad === 0) {
    // Exact fit: nothing below moves.
  } else if (pad >= 8) {
    childrenBytes = Buffer.concat([childrenBytes, atom('free', Buffer.alloc(pad - 8, 0))]);
    newMoov = atom('moov', childrenBytes);
  } else if (pad > 0) {
    // 1..7 spare bytes cannot hold a box header; add an empty `free` box so the
    // moov grows by 8 - pad and the layout shift below stays positive.
    childrenBytes = Buffer.concat([childrenBytes, atom('free', Buffer.alloc(0))]);
    newMoov = atom('moov', childrenBytes);
  }

  const shift = newMoov.length - moov.size;
  if (shift !== 0) {
    shiftChunkOffsets(newMoov, shift, moov.start + moov.size);
  }

  const parts: PlanPart[] = [];
  for (const item of top) {
    if (item.type === 'moov') {
      parts.push({ kind: 'bytes', data: newMoov });
      continue;
    }
    if (item.size > 0) {
      parts.push({ kind: 'copy', start: item.start, end: item.start + item.size });
    }
  }

  return { format: FORMAT, parts };
}


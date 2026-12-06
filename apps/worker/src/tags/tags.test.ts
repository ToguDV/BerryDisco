import { createHash } from 'node:crypto';
import { chmod, lstat, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseFile } from 'music-metadata';
import { fixture } from '@berrydisco/test-utils';
import type { TagValues } from './plan.js';
import { makeReaderForPath } from './reader.js';
import { NAME_MAX_BYTES, planFor, TagWriteError, writeTagsAtomic } from './write.js';
import { TagWriteUnsupported } from './plan.js';

const values: TagValues = {
  title: 'Edited Title',
  artists: ['Edited Artist'],
  albumArtist: 'Edited Album Artist',
  album: 'Edited Album',
  year: 1992,
  trackNo: 3,
  discNo: 1,
  genre: 'Techno',
};

let dir = '';

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'berrydisco-tags-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function copyFixture(name: string): Promise<string> {
  const target = join(dir, name);
  await writeFile(target, await readFile(fixture(name)));
  return target;
}

function sha(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Audio payload digest: everything between the tag region and any trailing tag. */
async function audioDigest(path: string): Promise<string> {
  const bytes = await readFile(path);
  if (bytes.subarray(0, 3).toString('latin1') === 'ID3') {
    const size = ((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14) | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f);
    const end = bytes.subarray(bytes.length - 128, bytes.length - 125).toString('latin1') === 'TAG'
      ? bytes.length - 128
      : bytes.length;
    return sha(bytes.subarray(10 + size, end));
  }
  if (bytes.subarray(0, 4).toString('latin1') === 'fLaC') {
    let offset = 4;
    for (;;) {
      const flag = bytes[offset]!;
      const length = (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
      offset += 4 + length;
      if ((flag & 0x80) !== 0) break;
    }
    return sha(bytes.subarray(offset));
  }
  return sha(Buffer.concat(mdatPayloads(bytes)));
}

function atoms(buffer: Buffer, start = 0, end = buffer.length): Array<{ type: string; start: number; size: number }> {
  const out: Array<{ type: string; start: number; size: number }> = [];
  let offset = start;
  while (offset + 8 <= end) {
    const size = buffer.readUInt32BE(offset);
    if (size < 8) break;
    out.push({ type: buffer.subarray(offset + 4, offset + 8).toString('latin1'), start: offset, size });
    offset += size;
  }
  return out;
}

function mdatPayloads(buffer: Buffer): Buffer[] {
  return atoms(buffer)
    .filter((atom) => atom.type === 'mdat')
    .map((atom) => buffer.subarray(atom.start + 8, atom.start + atom.size));
}

function stcoOffsets(buffer: Buffer): { offsets: number[]; mdatStart: number } {
  const moov = atoms(buffer).find((atom) => atom.type === 'moov');
  if (!moov) throw new Error('no moov');
  const found: number[] = [];
  const walk = (start: number, end: number): void => {
    for (const atom of atoms(buffer, start, end)) {
      if (atom.type === 'stco' || atom.type === 'co64') {
        const body = atom.start + 8;
        const count = buffer.readUInt32BE(body + 4);
        for (let index = 0; index < count; index += 1) {
          const at = body + 8 + index * (atom.type === 'stco' ? 4 : 8);
          found.push(atom.type === 'stco' ? buffer.readUInt32BE(at) : Number(buffer.readBigUInt64BE(at)));
        }
        continue;
      }
      if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(atom.type)) {
        walk(atom.start + 8, atom.start + atom.size);
      }
    }
  };
  walk(moov.start + 8, moov.start + moov.size);
  const mdat = atoms(buffer).find((atom) => atom.type === 'mdat');
  return { offsets: found, mdatStart: mdat ? mdat.start + 8 : 0 };
}

describe('tag write-back writers', () => {
  it('rewrites FLAC Vorbis comments and keeps the audio frames and cover', async () => {
    const path = await copyFixture('01-test-track.flac');
    const before = await audioDigest(path);
    const beforeVendor = (await parseFile(path, { duration: false })).common.picture?.length ?? 0;

    const result = await writeTagsAtomic({ path, values });
    expect(result.format).toBe('flac');
    expect(result.sizeBytes).toBe((await stat(path)).size);

    const parsed = await parseFile(path, { duration: false });
    expect(parsed.common.title).toBe('Edited Title');
    expect(parsed.common.artist).toBe('Edited Artist');
    expect(parsed.common.albumartist).toBe('Edited Album Artist');
    expect(parsed.common.album).toBe('Edited Album');
    expect(parsed.common.year).toBe(1992);
    expect(parsed.common.track.no).toBe(3);
    expect(parsed.common.genre).toEqual(['Techno']);
    expect((parsed.common.picture?.length ?? 0)).toBe(beforeVendor);
    expect(await audioDigest(path)).toBe(before);
  });

  it('keeps unknown FLAC comment fields such as the encoder', async () => {
    const path = await copyFixture('01-test-track.flac');
    await writeTagsAtomic({ path, values });
    const bytes = await readFile(path);
    expect(bytes.includes(Buffer.from('encoder=Lavf', 'utf8'))).toBe(true);
  });

  it('rewrites ID3v2.4 frames on MP3 and keeps the audio frames', async () => {
    const path = await copyFixture('02-mp3-track.mp3');
    const before = await audioDigest(path);
    const result = await writeTagsAtomic({ path, values });
    expect(result.format).toBe('mp3');
    const parsed = await parseFile(path, { duration: false });
    expect(parsed.common.title).toBe('Edited Title');
    expect(parsed.common.artist).toBe('Edited Artist');
    expect(parsed.common.album).toBe('Edited Album');
    expect(parsed.common.year).toBe(1992);
    expect(parsed.common.track.no).toBe(3);
    expect(await audioDigest(path)).toBe(before);
  });

  it('adds a tag to an untagged MP3', async () => {
    const path = await copyFixture('04-untagged.mp3');
    const before = await audioDigest(path);
    await writeTagsAtomic({ path, values });
    const parsed = await parseFile(path, { duration: false });
    expect(parsed.common.title).toBe('Edited Title');
    expect(await audioDigest(path)).toBe(before);
  });

  it('is idempotent: writing the same values twice produces the same bytes', async () => {
    for (const name of ['01-test-track.flac', '02-mp3-track.mp3', '06-aac-faststart.m4a']) {
      const path = await copyFixture(name);
      const first = await writeTagsAtomic({ path, values });
      const second = await writeTagsAtomic({ path, values });
      expect(second.sha256).toBe(first.sha256);
      expect(second.sizeBytes).toBe(first.sizeBytes);
    }
  });

  it('rewrites MP4 ilst items and keeps cover items', async () => {
    const path = await copyFixture('06-aac-faststart.m4a');
    const before = await audioDigest(path);
    const result = await writeTagsAtomic({ path, values });
    expect(result.format).toBe('mp4');
    const parsed = await parseFile(path, { duration: false });
    expect(parsed.common.title).toBe('Edited Title');
    expect(parsed.common.artist).toBe('Edited Artist');
    expect(parsed.common.albumartist).toBe('Edited Album Artist');
    expect(parsed.common.album).toBe('Edited Album');
    expect(parsed.common.year).toBe(1992);
    expect(parsed.common.track.no).toBe(3);
    expect(parsed.common.disk.no).toBe(1);
    expect(await audioDigest(path)).toBe(before);
  });

  it('keeps sample offsets valid when a faststart moov grows and shifts mdat', async () => {
    const path = await copyFixture('06-aac-faststart.m4a');
    const original = await readFile(path);
    const before = stcoOffsets(original);
    expect(before.offsets.length).toBeGreaterThan(0);

    const longTitle = 'A title long enough to force the moov box to grow past its original size '.repeat(4);
    await writeTagsAtomic({ path, values: { ...values, title: longTitle, album: longTitle } });

    const written = await readFile(path);
    const after = stcoOffsets(written);
    // The mdat box moved, and every chunk still points at the same byte of the
    // audio payload relative to mdat.
    expect(after.mdatStart).toBeGreaterThan(before.mdatStart);
    expect(after.offsets.map((offset) => offset - after.mdatStart)).toEqual(
      before.offsets.map((offset) => offset - before.mdatStart),
    );
    const parsed = await parseFile(path, { duration: false });
    expect(parsed.common.title).toBe(longTitle);
    expect(parsed.format.duration).toBeGreaterThan(1);
  });

  it('refuses a container it cannot write instead of faking success', async () => {
    const path = join(dir, 'tone.wav');
    await writeFile(path, makeWav());
    const reader = await makeReaderForPath(path);
    try {
      await expect(planFor(reader, values)).rejects.toBeInstanceOf(TagWriteUnsupported);
      await expect(writeTagsAtomic({ path, values })).rejects.toMatchObject({
        code: 'unsupported_container',
      });
    } finally {
      await reader.close();
    }
    const files = await readFile(path);
    expect(files.subarray(0, 4).toString('latin1')).toBe('RIFF');
  });

  it('leaves no temporary file behind when the commit hook aborts', async () => {    const path = await copyFixture('02-mp3-track.mp3');
    const original = await readFile(path);
    await expect(
      writeTagsAtomic({
        path,
        values,
        beforeCommit: async () => {
          throw new TagWriteError('superseded', true, 'newer edit');
        },
      }),
    ).rejects.toBeInstanceOf(TagWriteError);
    expect(await readFile(path)).toEqual(original);
    expect((await readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('refuses a symlinked track and leaves the target untouched', async () => {
    // `stat`/`open` follow a final-component link, so the old writer copied the target into a new
    // file and renamed it over the link: double disk use and the link silently gone
    // (docs/SECURITY.md, ADR-0015 §2).
    const target = await copyFixture('01-test-track.flac');
    const original = await readFile(target);
    const link = join(dir, 'linked-track.flac');
    await symlink(target, link);

    await expect(writeTagsAtomic({ path: link, values })).rejects.toMatchObject({
      code: 'file_missing',
      retryable: false,
    });

    // The link is still a link and the bytes it points at are unchanged.
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readFile(target)).toEqual(original);
    const parsed = await parseFile(target, { duration: false });
    expect(parsed.common.title).not.toBe(values.title);
  });

  it('preserves permission bits but not setuid or setgid', async () => {
    const path = await copyFixture('02-mp3-track.mp3');
    await chmod(path, 0o4755);
    await writeTagsAtomic({ path, values });
    const written = await stat(path);
    expect(written.mode & 0o777).toBe(0o755);
    expect(written.mode & 0o7000).toBe(0);
  });

  it('keeps the temporary name inside NAME_MAX for a 240-byte basename', async () => {
    // `.` + basename + `.berrydisco-<suffix>.tmp` overflowed the 255-byte component limit and
    // `open(…, 'wx')` failed as the retryable `write_failed`. The prefix/suffix/link discipline is
    // kept; only the basename part is truncated.
    const longName = `${'a'.repeat(236)}.mp3`;
    expect(Buffer.byteLength(longName)).toBe(240);
    const path = join(dir, longName);
    await writeFile(path, await readFile(fixture('02-mp3-track.mp3')));

    let seen: string[] = [];
    const result = await writeTagsAtomic({
      path,
      values,
      beforeCommit: async () => {
        seen = (await readdir(dir)).filter((name) => name.endsWith('.tmp'));
      },
    });

    expect(seen).toHaveLength(1);
    const tempName = seen[0]!;
    expect(Buffer.byteLength(tempName)).toBeLessThanOrEqual(NAME_MAX_BYTES);
    // Prefix, infix and extension survive; only the basename is shortened.
    expect(tempName.startsWith('.')).toBe(true);
    expect(tempName).toContain('.berrydisco-');
    expect(tempName.endsWith('.tmp')).toBe(true);
    expect((await stat(path)).size).toBe(result.sizeBytes);
    expect(result.sha256).toBe(sha(await readFile(path)));
    const parsed = await parseFile(path, { duration: false });
    expect(parsed.common.title).toBe(values.title);
    await rm(path, { force: true });
  });
});

function makeWav(): Buffer {
  const samples = 8000;
  const data = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) {
    data.writeInt16LE(Math.round(Math.sin((index / 8000) * 2 * Math.PI * 440) * 4000), index * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000 * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

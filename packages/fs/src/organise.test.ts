import { describe, expect, it } from 'vitest';
import {
  canonicalRelativePath,
  foldLibraryPath,
  libraryExtension,
  MAX_ORGANISE_SUFFIX,
  planOrganise,
  withSuffix,
  type OrganiseTrack,
} from './organise.js';

function track(overrides: Partial<OrganiseTrack> & Pick<OrganiseTrack, 'id'>): OrganiseTrack {
  return {
    filePath: `Unsorted/${overrides.id}.flac`,
    albumArtist: 'Aphex Twin',
    album: 'Selected Ambient Works 85-92',
    title: 'Xtal',
    trackNo: 1,
    discNo: 1,
    extension: 'flac',
    ...overrides,
  };
}

describe('canonicalRelativePath', () => {
  it('builds the documented tree with a padded track number', () => {
    expect(canonicalRelativePath(track({ id: 'a' }))).toBe(
      'Aphex Twin/Selected Ambient Works 85-92/01 Xtal.flac',
    );
  });

  it('prefixes the disc number only from disc 2 onwards', () => {
    expect(canonicalRelativePath(track({ id: 'a', discNo: 1 }))).not.toContain('1-01');
    expect(canonicalRelativePath(track({ id: 'a', discNo: 2 }))).toBe(
      'Aphex Twin/Selected Ambient Works 85-92/2-01 Xtal.flac',
    );
  });

  it('sanitises segments and falls back for empty tags', () => {
    expect(
      canonicalRelativePath(
        track({ id: 'a', albumArtist: 'AC/DC', album: '', title: '..', trackNo: null }),
      ),
    ).toBe('AC_DC/Unknown Album/00 _.flac');
  });
});

describe('libraryExtension', () => {
  it('prefers the extension already on disk', () => {
    expect(libraryExtension('Artist/Album/01 Song.m4a', 'mp4')).toBe('m4a');
  });

  it('falls back to the container, then to bin', () => {
    expect(libraryExtension('Artist/Album/01 Song', 'mp4')).toBe('mp4');
    expect(libraryExtension('Artist/Album/01 Song', 'unknown')).toBe('bin');
  });
});

describe('withSuffix', () => {
  it('inserts the suffix before the extension', () => {
    expect(withSuffix('A/B/01 Song.flac', 2)).toBe('A/B/01 Song (2).flac');
  });

  it('appends when the name has no extension', () => {
    expect(withSuffix('A/B/01 Song', 3)).toBe('A/B/01 Song (3)');
  });
});

describe('planOrganise', () => {
  it('plans nothing when every file is already canonical', () => {
    const base = canonicalRelativePath(track({ id: 'a' }));
    const one = track({ id: 'a', filePath: base });
    const plan = planOrganise([one], [one.filePath]);
    expect(plan.entries).toEqual([]);
    expect(plan.unchanged).toBe(1);
  });

  it('treats a case-only difference as already canonical', () => {
    // The volume may be case-insensitive; renaming would be a no-op there and a
    // needless risk of clashing with a sibling on a volume that is not.
    const one = track({ id: 'a', filePath: 'aphex twin/selected ambient works 85-92/01 xtal.FLAC' });
    const plan = planOrganise([one], [one.filePath]);
    expect(plan.entries).toEqual([]);
    expect(plan.unchanged).toBe(1);
  });

  it('moves an unsorted file to its canonical path', () => {
    const one = track({ id: 'a', filePath: 'Unsorted/x.flac' });
    const plan = planOrganise([one], [one.filePath]);
    expect(plan.entries).toEqual([
      {
        trackId: 'a',
        from: 'Unsorted/x.flac',
        to: 'Aphex Twin/Selected Ambient Works 85-92/01 Xtal.flac',
        collision: null,
      },
    ]);
    expect(plan.collisions).toBe(0);
  });

  it('resolves a case-insensitive collision inside one plan with a (2) suffix', () => {
    // Two tracks whose tags differ only by case would target one path on an
    // SMB/NTFS/APFS volume. The lower id keeps the clean name, the other moves
    // aside; the result is deterministic and the input order is irrelevant.
    const first = track({ id: '0194-0001', filePath: 'Unsorted/a.flac', album: 'Album' });
    const second = track({ id: '0194-0002', filePath: 'Unsorted/b.flac', album: 'album' });
    const plan = planOrganise([second, first], [first.filePath, second.filePath]);
    expect(plan.entries.map((entry) => entry.to)).toEqual([
      'Aphex Twin/Album/01 Xtal.flac',
      'Aphex Twin/album/01 Xtal (2).flac',
    ]);
    expect(plan.collisions).toBe(1);
    expect(plan.entries[1]!.collision?.suffix).toBe(2);
  });

  it('refuses to reuse a path another track already occupies, folded', () => {
    const outsider = track({
      id: '0194-0000',
      filePath: 'Aphex Twin/Album/01 Xtal.flac',
      album: 'Album',
    });
    const mover = track({
      id: '0194-0002',
      filePath: 'Unsorted/b.flac',
      album: 'ALBUM',
      title: 'XTAL',
    });
    const plan = planOrganise([mover], [outsider.filePath, mover.filePath]);
    // `Aphex Twin/Album/01 Xtal.flac` and `.../ALBUM/01 XTAL.flac` fold to the
    // same key, so the mover takes the next suffix instead of overwriting.
    expect(plan.entries[0]!.to).toBe('Aphex Twin/ALBUM/01 XTAL (2).flac');
    expect(plan.entries[0]!.collision?.path).toBe('Aphex Twin/Album/01 Xtal.flac');
    expect(plan.collisions).toBe(1);
  });

  it('folds case and Unicode normalisation when checking occupied paths', () => {
    const occupied = 'Aphex Twin/Album/01 Xtal.flac';
    const mover = track({ id: 'b', filePath: 'Unsorted/b.flac', album: 'ALBUM', title: 'xtal' });
    const plan = planOrganise([mover], [occupied]);
    // `Aphex Twin/ALBUM/01 xtal.flac` is a different directory name but folds
    // equal to the occupied path, which is exactly the case-insensitive danger.
    expect(foldLibraryPath(plan.entries[0]!.to)).not.toBe(foldLibraryPath(occupied));
    expect(plan.entries[0]!.to).toBe('Aphex Twin/ALBUM/01 xtal (2).flac');
    expect(plan.entries[0]!.collision).toEqual({
      kind: 'case_insensitive',
      path: occupied,
      suffix: 2,
    });
    expect(plan.collisions).toBe(1);
  });

  it('walks past an existing (2) suffix instead of reusing it', () => {
    const occupied = [
      'Aphex Twin/Album/01 Xtal.flac',
      'Aphex Twin/Album/01 Xtal (2).flac',
    ];
    const mover = track({ id: 'b', filePath: 'Unsorted/b.flac', album: 'album', title: 'XTAL' });
    const plan = planOrganise([mover], occupied);
    expect(plan.entries[0]!.to).toBe('Aphex Twin/album/01 XTAL (3).flac');
    expect(plan.entries[0]!.collision?.suffix).toBe(3);
  });

  it('does not depend on the input order', () => {
    const tracks = [
      track({ id: '0194-0003', filePath: 'Unsorted/c.flac', album: 'Album' }),
      track({ id: '0194-0001', filePath: 'Unsorted/a.flac', album: 'Album' }),
      track({ id: '0194-0002', filePath: 'Unsorted/b.flac', album: 'Album' }),
    ];
    const forward = planOrganise(tracks, ['Unsorted/a.flac', 'Unsorted/b.flac', 'Unsorted/c.flac']);
    const reversed = planOrganise([...tracks].reverse(), [
      'Unsorted/a.flac',
      'Unsorted/b.flac',
      'Unsorted/c.flac',
    ]);
    expect(forward).toEqual(reversed);
    expect(forward.entries.map((entry) => entry.to)).toEqual([
      'Aphex Twin/Album/01 Xtal.flac',
      'Aphex Twin/Album/01 Xtal (2).flac',
      'Aphex Twin/Album/01 Xtal (3).flac',
    ]);
  });

  it('is a no-op when the suffixed destination is already the current path', () => {
    // After an apply, the track sits at ` (2)` because a file the index does
    // not know about holds the clean name. A second run must not move it onto
    // itself.
    const occupied = 'Aphex Twin/Album/01 Xtal.flac';
    const current = 'Aphex Twin/Album/01 Xtal (2).flac';
    const trackAtSuffix = track({ id: 'b', filePath: current, album: 'Album' });
    const plan = planOrganise([trackAtSuffix], [occupied, current]);
    expect(plan.entries).toEqual([]);
    expect(plan.unchanged).toBe(1);
  });

  it('chooses the last legal suffix when only (50) is free', () => {
    // The boundary the contract declares: `OrganiseCollision.suffix` is
    // `minimum: 2`, `maximum: 50`, so ` (50)` must still be emitted rather than
    // abandoned one short of the ceiling.
    const occupied = ['Aphex Twin/Album/01 Xtal.flac'];
    for (let suffix = 2; suffix <= MAX_ORGANISE_SUFFIX - 1; suffix += 1) {
      occupied.push(`Aphex Twin/Album/01 Xtal (${suffix}).flac`);
    }
    const mover = track({ id: 'b', filePath: 'Unsorted/b.flac', album: 'Album' });
    const plan = planOrganise([mover], occupied);
    expect(plan.entries).toHaveLength(1);
    expect(plan.entries[0]!.to).toBe(
      `Aphex Twin/Album/01 Xtal (${MAX_ORGANISE_SUFFIX}).flac`,
    );
    expect(plan.entries[0]!.collision?.suffix).toBe(MAX_ORGANISE_SUFFIX);
    expect(plan.collisions).toBe(1);
    expect(plan.blocked).toBe(0);
  });

  it('reports a track blocked once (50) is taken too, never emitting (51)', () => {
    // ` (51)` would be a plan the API schema rejects, so the ceiling has to be
    // the abandoned point, not the last emitted suffix plus one.
    const occupied = ['Aphex Twin/Album/01 Xtal.flac'];
    for (let suffix = 2; suffix <= MAX_ORGANISE_SUFFIX; suffix += 1) {
      occupied.push(`Aphex Twin/Album/01 Xtal (${suffix}).flac`);
    }
    const mover = track({ id: 'b', filePath: 'Unsorted/b.flac', album: 'Album' });
    const plan = planOrganise([mover], occupied);
    expect(plan.entries).toEqual([]);
    expect(plan.blocked).toBe(1);
  });
});

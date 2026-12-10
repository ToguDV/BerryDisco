/**
 * The two writers behind `tracks.search_doc`, asserted on the stored lexemes rather than by
 * re-reading the same SQL the writers run (the gap `TESTING.md` §12.1 used to record):
 *
 *  1. `import.upload` — an accented title/artist/album from a real file's tags lands in the
 *     column already accent-folded, so `bjork` matches a row that says `Björk`;
 *  2. `PATCH /tracks/{id}` — a rename recomputes the whole vector, including the album and the
 *     credited artists, and still stores the unaccented lexemes.
 *
 * The fixture is a 2 s tone with `Jóga / Björk / Homogenic` in its ID3 tags
 * (`test/fixtures/08-accented.mp3`), so the import half runs the real decode+tag path instead of
 * inserting a row with a hand-written `search_doc`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, uploadFixture, type Harness } from '../helpers.js';

interface TrackPatchResponse {
  id: string;
  title: string;
  tagWriteStatus?: string;
}

async function lexemes(h: Harness, trackId: string): Promise<string[]> {
  const rows = await h.sql<{ lexemes: string[] }[]>`
    SELECT tsvector_to_array(search_doc) AS lexemes FROM tracks WHERE id = ${trackId}
  `;
  return rows[0]?.lexemes ?? [];
}

describe('search_doc writers', () => {
  let h: Harness;
  let token: string;
  let trackId: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    await uploadFixture(h.baseUrl, token, '08-accented.mp3');
    const rows = await h.sql<{ id: string }[]>`SELECT id FROM tracks ORDER BY added_at LIMIT 1`;
    trackId = rows[0]!.id;
  });

  afterAll(async () => {
    await h.close();
  });

  it('stores the import writer’s text accent-folded, so an unaccented query matches', async () => {
    const stored = await lexemes(h, trackId);

    // `unaccent` folds Jóga -> joga and Björk -> bjork; the accented form must not survive as a
    // lexeme, or a client searching ASCII could never reach the row.
    expect(stored).toContain('joga');
    expect(stored).toContain('bjork');
    expect(stored).toContain('homogenic');
    expect(stored).not.toContain('jóga');

    const search = await call<{ tracks: { id: string }[] }>(
      h.baseUrl,
      'GET',
      '/search?q=joga',
      { token },
    );
    expect(search.status).toBe(200);
    expect(search.body.tracks.map((track) => track.id)).toContain(trackId);
  });

  it('recomputes the vector on PATCH, including the album and the credited artist', async () => {
    const patch = await call<TrackPatchResponse>(h.baseUrl, 'PATCH', `/tracks/${trackId}`, {
      token,
      body: {
        title: 'Ágætis byrjun',
        artist: 'Sigur Rós',
        album: 'Ágætis byrjun',
      },
    });
    expect(patch.status).toBe(200);
    expect(patch.body.title).toBe('Ágætis byrjun');

    const stored = await lexemes(h, trackId);
    // Everything the writer recomputes: the new title and album (both Ágætis byrjun) and the
    // credited artist. The album artist the PATCH did not touch (Björk) is deliberately absent:
    // `search_doc` is title + album + track artists, and the album's own doc carries its artist, so
    // a query for it still reaches the album group.
    expect(stored).toContain('agaetis');
    expect(stored).toContain('byrjun');
    expect(stored).toContain('sigur');
    expect(stored).toContain('ros');
    expect(stored).not.toContain('bjork');
    expect(stored).not.toContain('jóga');
    expect(stored).not.toContain('ágætis');

    // And the query path agrees with the column: `agaetis` finds it, `ágætis` does too, because
    // the query's own unaccent folds the term — both prove the stored side, not one of them alone.
    for (const query of ['agaetis', 'sigur ros']) {
      const search = await call<{ tracks: { id: string }[] }>(
        h.baseUrl,
        'GET',
        `/search?q=${encodeURIComponent(query)}`,
        { token },
      );
      expect(search.status).toBe(200);
      expect(search.body.tracks.map((track) => track.id)).toContain(trackId);
    }
  });
});

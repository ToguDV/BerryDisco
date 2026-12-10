/**
 * The stats threshold. `DESIGN.md` §4 screen 19: under thirty plays the lists are noise, so the
 * section says so instead of ranking three tracks.
 */

import { hasEnoughPlays, statsMinPlays } from './stats';

describe('hasEnoughPlays', () => {
  it('is the design threshold of thirty plays', () => {
    expect(statsMinPlays).toBe(30);
    expect(hasEnoughPlays([{ playCount: 20 }, { playCount: 9 }])).toBe(false);
    expect(hasEnoughPlays([{ playCount: 20 }, { playCount: 10 }])).toBe(true);
  });

  it('is false for an empty section: no rows is not "enough plays"', () => {
    expect(hasEnoughPlays([])).toBe(false);
  });

  it('accepts an explicit minimum so a test does not depend on the screen copy', () => {
    expect(hasEnoughPlays([{ playCount: 2 }], 2)).toBe(true);
    expect(hasEnoughPlays([{ playCount: 1 }], 2)).toBe(false);
  });
});

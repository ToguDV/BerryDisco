import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildCatalogue,
  generateHistory,
  mulberry32,
  parseBenchArgs,
  runBench,
  shareOfTop20,
  splitHistory,
  TRAINING_DAYS,
} from '../../../../scripts/bench-recommendations.js';
import { createHarness, type Harness } from '../helpers.js';

/**
 * The offline held-out bench (`pnpm bench:recommendations`, TESTING.md section 6.2):
 * determinism, the timestamp split, strict flag parsing and the scoring maths are
 * asserted here. Leakage-freedom is structural in `runBench` (held-out rows are
 * inserted only after the top 20 is scored, guarded by a check that no play at or
 * after the boundary exists before scoring). The percentage itself is a measurement
 * recorded in TESTING.md, not a threshold this suite enforces — asserting 30% here
 * would pressure the generator's parameters, which are fixed on purpose.
 */

describe('recommendation-bench generator', () => {
  it('is deterministic for a fixed seed and differs for another', () => {
    const first = generateHistory(mulberry32(20261210), buildCatalogue(mulberry32(20261210)));
    const second = generateHistory(mulberry32(20261210), buildCatalogue(mulberry32(20261210)));
    const other = generateHistory(mulberry32(7), buildCatalogue(mulberry32(7)));
    expect(second).toEqual(first);
    expect(other).not.toEqual(first);
    expect(first.length).toBeGreaterThan(0);
  });

  it('splits by timestamp: every training play precedes every held-out play', () => {
    const random = mulberry32(20261210);
    const plays = generateHistory(random, buildCatalogue(random));
    const { training, heldout } = splitHistory(plays);
    const boundary = TRAINING_DAYS * 86_400;
    expect(training.length + heldout.length).toBe(plays.length);
    expect(heldout.length).toBeGreaterThan(0);
    expect(Math.max(...training.map((play) => play.offsetSeconds))).toBeLessThan(boundary);
    expect(Math.min(...heldout.map((play) => play.offsetSeconds))).toBeGreaterThanOrEqual(boundary);
  });

  it('parses --seed in both forms and rejects anything else', () => {
    expect(parseBenchArgs(['--seed=7', '--json'])).toEqual({ seed: 7, json: true });
    expect(parseBenchArgs(['--seed', '7'])).toEqual({ seed: 7, json: false });
    expect(parseBenchArgs([]).seed).toBe(20261210);
    expect(() => parseBenchArgs(['--jsno'])).toThrow(/unrecognised/);
    expect(() => parseBenchArgs(['--seed='])).toThrow(/non-empty/);
    expect(() => parseBenchArgs(['--seed'])).toThrow(/requires a value/);
    expect(() => parseBenchArgs(['--seed', 'seven'])).toThrow(/integer/);
  });

  it('counts only the first 20 recommendations, any-play primary and completed alongside', () => {
    const recommended = Array.from({ length: 25 }, (_, i) => `track-${i}`);
    const heldout = new Set(['track-0', 'track-19', 'track-20', 'track-24']);
    const completed = new Set(['track-0']);
    const score = shareOfTop20(recommended, heldout, completed);
    expect(score.hits).toBe(2);
    expect(score.shareOfTop20).toBe(0.1);
    expect(score.completedHits).toBe(1);
    expect(score.completedShareOfTop20).toBe(0.05);
    expect(score.returned).toBe(25);
  });
});

describe('recommendation-bench end to end on Postgres', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('scores the shipped recency-weighted top 20 from training data only, reproducibly', async () => {
    const anchorDayMs = Date.parse('2026-12-11T00:00:00Z');
    const first = await runBench(h.sql, { anchorDayMs });
    const second = await runBench(h.sql, { anchorDayMs });
    expect(second).toEqual(first);
    expect(first.catalogue.tracks).toBe(240);
    // Exactly 20, not at most 20: with 240 candidate tracks the ranking has at
    // least 20 played candidates, so a short list is a regression, not a pass.
    expect(first.top20).toHaveLength(20);
    expect(new Set(first.top20).size).toBe(20);
    expect(first.hits).toBeGreaterThan(0);
    expect(first.shareOfTop20).toBe(first.hits / 20);
    expect(first.completedHits).toBeLessThanOrEqual(first.hits);
    expect(first.completedShareOfTop20).toBe(first.completedHits / 20);
    expect(first.heldout.completedDistinctTracks).toBeLessThanOrEqual(first.heldout.distinctTracks);
  }, 60_000);
});

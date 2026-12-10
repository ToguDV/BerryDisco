/**
 * The eviction policy. The roadmap asks for "an eviction policy"; the test it needs is the one
 * that says which file goes and which is protected, in a deterministic order.
 */

import { overBudget, planEviction, readyBytes } from './eviction';
import { makeReady, makeRecord } from './downloadFixtures';

const MB = 1024 * 1024;

describe('planEviction', () => {
  it('evicts nothing while the ready files fit', () => {
    const plan = planEviction([makeReady({ trackId: 't1', sizeBytes: 10 * MB })], {
      budgetBytes: 20 * MB,
    });

    expect(plan).toEqual({ evict: [], retainedBytes: 10 * MB, freedBytes: 0 });
  });

  it('evicts the least recently used file first and stops as soon as it fits', () => {
    const oldest = makeReady({ trackId: 'old', sizeBytes: 10 * MB, completedAt: 1, lastPlayedAt: 1 });
    const middle = makeReady({ trackId: 'mid', sizeBytes: 10 * MB, completedAt: 2 });
    const newest = makeReady({ trackId: 'new', sizeBytes: 10 * MB, completedAt: 3 });

    const plan = planEviction([newest, oldest, middle], { budgetBytes: 25 * MB });

    expect(plan.evict).toEqual(['old']);
    expect(plan.retainedBytes).toBe(20 * MB);
    expect(plan.freedBytes).toBe(10 * MB);
  });

  it('keeps a played file over one that was only downloaded, even if it is older', () => {
    const played = makeReady({ trackId: 'played', completedAt: 1, lastPlayedAt: 90 });
    const neverPlayed = makeReady({ trackId: 'idle', completedAt: 80 });

    const plan = planEviction([played, neverPlayed], { budgetBytes: 40 * MB });

    expect(plan.evict).toEqual(['idle']);
  });

  it('never evicts the pinned track, even when it is the oldest', () => {
    const old = makeReady({ trackId: 'old', sizeBytes: 30 * MB, completedAt: 1 });
    const fresh = makeReady({ trackId: 'fresh', sizeBytes: 30 * MB, completedAt: 9 });

    const plan = planEviction([old, fresh], { budgetBytes: 30 * MB, pinnedTrackIds: ['old'] });

    expect(plan.evict).toEqual(['fresh']);
  });

  it('ignores rows that hold no bytes', () => {
    const plan = planEviction(
      [
        makeRecord({ trackId: 'queued', stage: 'queued' }),
        makeRecord({ trackId: 'failed', stage: 'failed', errorCode: 'network' }),
        makeReady({ trackId: 'ready', sizeBytes: 5 * MB }),
      ],
      { budgetBytes: 1 * MB },
    );

    expect(plan.evict).toEqual(['ready']);
  });

  it('treats a non-positive budget as "no eviction", never as "delete everything"', () => {
    const plan = planEviction([makeReady({ trackId: 't1' })], { budgetBytes: 0 });

    expect(plan.evict).toEqual([]);
    expect(plan.retainedBytes).toBe(40_000_000);
  });

  it('breaks a tie on track id so the plan is stable between runs', () => {
    const first = makeReady({ trackId: 'aaa', completedAt: 5 });
    const second = makeReady({ trackId: 'bbb', completedAt: 5 });

    expect(planEviction([second, first], { budgetBytes: 40_000_000 }).evict).toEqual(['aaa']);
  });
});

describe('readyBytes and overBudget', () => {
  it('counts only ready rows', () => {
    const records = [
      makeReady({ trackId: 't1', sizeBytes: 10 }),
      makeRecord({ trackId: 't2', stage: 'queued' }),
    ];

    expect(readyBytes(records)).toBe(10);
    expect(overBudget(records, 9)).toBe(true);
    expect(overBudget(records, 10)).toBe(false);
    expect(overBudget(records, 0)).toBe(false);
  });
});

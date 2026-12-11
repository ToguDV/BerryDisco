import { describe, expect, it } from 'vitest';
import { browseUnderImportPass } from './load-test.js';

const base = {
  filesRequested: 200,
  filesAttempted: 200,
  succeeded: 200,
  failed: 0,
  importWindowMs: 199_700,
  browseOk: 798,
  browseP95Ms: 23.5,
  browseRateLimited: 0,
  browseErrors: 0,
};

describe('browseUnderImportPass (M3 exit criterion 1, second half)', () => {
  it('passes only when every file imported and browse stayed under 250 ms', () => {
    expect(browseUnderImportPass(base)).toBe(true);
  });

  it('fails a worker-less run instead of passing on a fast idle browse loop', () => {
    // The regression this pins: with the worker stopped every import times
    // out (`failed` counts the timeout rows), the import window is 0 ms, and
    // the old verdict still reported pass because it never looked at
    // `succeeded`/`failed`.
    expect(
      browseUnderImportPass({
        ...base,
        filesRequested: 2,
        filesAttempted: 2,
        succeeded: 0,
        failed: 2,
        importWindowMs: 0,
        browseOk: 40,
        browseP95Ms: 12,
      }),
    ).toBe(false);
    expect(browseUnderImportPass({ ...base, succeeded: 199, failed: 1 })).toBe(false);
    expect(browseUnderImportPass({ ...base, importWindowMs: 0 })).toBe(false);
  });

  it('fails on slow, refused or errored browse reads, and is inconclusive only when no browse request ran', () => {
    expect(browseUnderImportPass({ ...base, browseP95Ms: 250 })).toBe(false);
    expect(browseUnderImportPass({ ...base, browseRateLimited: 1 })).toBe(false);
    expect(browseUnderImportPass({ ...base, browseErrors: 1 })).toBe(false);
    expect(browseUnderImportPass({ ...base, browseOk: 0 })).toBeNull();
  });

  it('fails (never inconclusive) when a dead worker starves the enqueue loop below the requested files', () => {
    // The starvation this pins: with the worker stopped the pending cap
    // (`BUI_QUEUE_TARGET`, 8) is never drained, so the deadline expires
    // after only 8 of the default 200 files were attempted and every one
    // timed out. That is a miss the gate must fail on, not `null`.
    expect(
      browseUnderImportPass({
        ...base,
        filesAttempted: 8,
        succeeded: 0,
        failed: 8,
        importWindowMs: 0,
        browseOk: 99,
        browseP95Ms: 12,
      }),
    ).toBe(false);
    // Any shortfall against the requested count is likewise a miss, even
    // when every attempted file settled successfully.
    expect(
      browseUnderImportPass({ ...base, filesAttempted: 120, succeeded: 120, failed: 0 }),
    ).toBe(false);
    expect(
      browseUnderImportPass({ ...base, filesAttempted: 0, succeeded: 0, failed: 0 }),
    ).toBe(false);
  });
});

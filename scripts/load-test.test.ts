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

  it('fails on slow, refused or errored browse reads, and is inconclusive when no file was attempted', () => {
    expect(browseUnderImportPass({ ...base, browseP95Ms: 250 })).toBe(false);
    expect(browseUnderImportPass({ ...base, browseRateLimited: 1 })).toBe(false);
    expect(browseUnderImportPass({ ...base, browseErrors: 1 })).toBe(false);
    expect(browseUnderImportPass({ ...base, filesAttempted: 120, succeeded: 120 })).toBeNull();
    expect(browseUnderImportPass({ ...base, browseOk: 0 })).toBeNull();
  });
});

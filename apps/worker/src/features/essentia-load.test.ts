/**
 * Loading `essentia.js` is deferred to the first analysis on purpose: a package that cannot be
 * used has to fail one job (and be reported as `signal-fallback`) instead of killing the worker
 * process at link time. Observed 2026-12-10: the production image linked the package under
 * `apps/worker/node_modules`, Node could not resolve it from `dist/worker.js`, and the worker
 * exited on boot before any job could record the fallback.
 *
 * The mock below throws when the package is *touched*, so the fact that `./essentia.js` imports
 * cleanly proves it does not read the package at module scope.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('essentia.js', () => ({
  default: {
    get EssentiaWASM(): never {
      throw new Error("Cannot find package 'essentia.js'");
    },
  },
}));

const { essentiaFeatures } = await import('./essentia.js');
const { analyzeSamples } = await import('./analyze.js');

describe('a worker whose essentia install is unusable', () => {
  it('rejects the analyser instead of throwing while the module is imported', async () => {
    await expect(essentiaFeatures(new Float32Array(4410))).rejects.toThrow(/essentia\.js/);
  });

  it('still produces a labelled signal-fallback row through analyzeSamples', async () => {
    const reported: unknown[] = [];

    const features = await analyzeSamples(new Float32Array(4410), {}, (error) => reported.push(error));

    expect(reported).toHaveLength(1);
    expect(features.source).toBe('signal-fallback');
  });
});

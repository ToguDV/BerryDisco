/**
 * The real essentia.js (WASM) analyser. Verified against essentia.js 0.1.3 under Node 24:
 * the UMD entry exposes one WASM module, its `onRuntimeInitialized` fires once the runtime is
 * up, and `EssentiaExtractor` then runs RhythmExtractor2013 / KeyExtractor / LoudnessEBUR128 /
 * Danceability over a mono Float32 signal. Valence is not an essentia output (core has no such
 * algorithm and the ML mood models are not bundled), so it comes from the shared heuristic in
 * `./signal.ts` even on this path; energy is the shared RMS so essentia and fallback rows are
 * comparable.
 */
import './essentia-types.js';
import {
  ESSENTIA_ANALYZER_VERSION,
  estimateValence,
  rms,
  type SignalFeatures,
} from './signal.js';

type EssentiaModule = (typeof import('essentia.js'))['default'];
type Extractor = InstanceType<EssentiaModule['EssentiaExtractor']>;

let modulePromise: Promise<EssentiaModule> | null = null;

/**
 * Loads the package on first use instead of at module scope. A missing or unreadable install is
 * one of the failures `analyzeSamples` turns into a `signal-fallback` row; a static import would
 * kill the worker at link time, before any job could record that. Observed 2026-12-10: the
 * production image linked the package under `apps/worker/node_modules`, Node could not resolve
 * it from `dist/worker.js`, and the process died on boot.
 */
async function loadEssentia(): Promise<EssentiaModule> {
  modulePromise ??= import('essentia.js')
    .then((module) => module.default)
    .catch((error: unknown) => {
      modulePromise = null;
      throw error;
    });
  return modulePromise;
}

let extractorPromise: Promise<Extractor> | null = null;

async function loadExtractor(): Promise<Extractor> {
  const essentiaPkg = await loadEssentia();
  const wasm = essentiaPkg.EssentiaWASM;
  if (!wasm.calledRun) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('essentia.js WASM did not initialise within 30 s')), 30_000);
      timer.unref?.();
      const previous = wasm.onRuntimeInitialized;
      wasm.onRuntimeInitialized = () => {
        previous?.();
        clearTimeout(timer);
        resolve();
      };
    });
  }
  return new essentiaPkg.EssentiaExtractor(wasm, false);
}

/** Lazily boots the WASM runtime once per process; a failed boot is retried on the next call. */
export function getExtractor(): Promise<Extractor> {
  extractorPromise ??= loadExtractor().catch((error: unknown) => {
    extractorPromise = null;
    throw error;
  });
  return extractorPromise;
}

function finite(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`essentia.js returned a non-finite ${field}`);
  }
  return value;
}

/**
 * Runs the four essentia algorithms over mono samples decoded at `ANALYSIS_SAMPLE_RATE`
 * (44100, the rate essentia.js's wrappers assume by default — see `signal.ts`). No
 * sample-rate arguments are passed positionally: KeyExtractor's parameter list is fifteen
 * slots long, and a WASM abort is an expensive way to learn a positional argument shifted.
 * Verified against a synthetic 120 BPM click track (120.0 BPM) and the repository's FLAC
 * fixture. Throws on any failure so the caller can fall back.
 */
export async function essentiaFeatures(samples: Float32Array): Promise<SignalFeatures> {
  if (samples.length === 0) throw new Error('cannot analyse an empty signal');
  const extractor = await getExtractor();
  const signal = extractor.arrayToVector(samples);
  try {
    const rhythm = extractor.RhythmExtractor2013(signal);
    const keyResult = extractor.KeyExtractor(signal);
    const loudness = extractor.LoudnessEBUR128(signal, signal);
    const dance = extractor.Danceability(signal);
    const bpm = finite(rhythm.bpm, 'bpm');
    const integrated = finite(loudness.integratedLoudness, 'integrated loudness');
    // Essentia documents danceability as "usually 0 to 3", but its DFA returns far outside
    // that on very short signals (37.4 on the 2 s repository fixture at the correct sample
    // rate). Clamp to the documented scale so essentia and fallback rows share one range.
    const danceability = Math.min(3, Math.max(0, finite(dance.danceability, 'danceability')));
    const energy = rms(samples);
    const scale = typeof keyResult.scale === 'string' && keyResult.scale ? keyResult.scale : null;
    return {
      bpm: bpm > 0 ? bpm : 1,
      key: typeof keyResult.key === 'string' && keyResult.key ? keyResult.key : null,
      scale,
      energy,
      valence: estimateValence({ scale, energy, danceability }),
      loudness: integrated,
      danceability,
      source: 'essentia',
      analyzerVersion: ESSENTIA_ANALYZER_VERSION,
    };
  } finally {
    signal.delete();
  }
}

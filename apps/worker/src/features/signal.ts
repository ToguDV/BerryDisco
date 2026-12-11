/**
 * Deterministic estimators over a decoded mono signal, plus the pieces both analysers share
 * (RMS energy, valence heuristic, the 512-dim embedding). Everything here is pure function of
 * the samples: no essentia, no I/O. The essentia path (`./essentia.ts`) supplies bpm/key/
 * loudness/danceability from essentia.js; when the WASM analyser cannot run, `fallbackFeatures`
 * estimates the same fields from the signal alone and the stored row says so
 * (`source = 'signal-fallback'`). The embedding and valence are BerryDisco's own in both cases
 * — essentia.js core has no valence algorithm and no bundled tagging model — so neither is
 * ever recorded as an essentia output.
 */

export const EMBEDDING_DIM = 512;
export const EMBEDDING_SEGMENTS = 16;
export const EMBEDDING_BANDS = EMBEDDING_DIM / EMBEDDING_SEGMENTS;
/**
 * Mono sample rate every analyser works at; the decoder resamples to it. 44100 because that
 * is the rate essentia.js's algorithm wrappers assume by default — at 22050 its Danceability
 * DFA taus (given in samples) silently mis-scale and it returned 241.9 for the test fixture,
 * a value the 0..3 danceability scale cannot hold.
 */
export const ANALYSIS_SAMPLE_RATE = 44_100;
/**
 * Default analysis window (ADR-0012 amendment, 2026-12-10): the loudest this many seconds of
 * the decoded signal, searched in 1 s steps over the decode cap. Measured 2026-12-10: essentia
 * over a whole 180 s track costs 11.45 s on this host (3.44 s for a 60 s window) — the 1–3 s
 * budget in ADR-0012 does not hold at 44.1 kHz over a whole file (TESTING.md §6.1). 300 (the
 * decode cap) reproduces the pre-window behaviour. The single source of the default value is
 * `DEFAULT_ANALYSIS_WINDOW_SECONDS` in `@berrydisco/config`, applied where the operator value
 * is parsed; this module only consumes the configured number.
 */
/** Bump when the formulas below change so stale rows are recognisable. */
export const SIGNAL_ANALYZER_VERSION = 'berrydisco-signal-1';
export const ESSENTIA_ANALYZER_VERSION = 'essentia.js-0.1.3+berrydisco-signal-1';

export type FeatureSource = 'essentia' | 'signal-fallback';

export interface SignalFeatures {
  bpm: number;
  key: string | null;
  scale: string | null;
  /** Root-mean-square amplitude of the analysed window, 0..1 in practice. */
  energy: number;
  valence: number;
  /** Integrated loudness in LUFS (essentia) or its BS.1770-style estimate (fallback). */
  loudness: number;
  /** Essentia's 0..~3 scale; the fallback maps onset regularity onto the same range. */
  danceability: number;
  source: FeatureSource;
  analyzerVersion: string;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / samples.length);
}

/**
 * BerryDisco's valence heuristic (0..1): mode sets the base, energy and danceability adjust it.
 * Deterministic and inspectable, and deliberately not presented as a model prediction.
 */
export function estimateValence(features: {
  scale: string | null;
  energy: number;
  danceability: number;
}): number {
  const base = features.scale === 'minor' ? 0.35 : 0.65;
  const energyTerm = (Math.min(1, Math.max(0, features.energy)) - 0.3) * 0.3;
  const danceTerm = (Math.min(1, Math.max(0, features.danceability / 3)) - 0.33) * 0.2;
  return Math.min(1, Math.max(0, base + energyTerm + danceTerm));
}

function goertzelPower(
  samples: Float32Array,
  offset: number,
  length: number,
  freq: number,
  sr: number,
  hannWindow = false,
): number {
  const omega = (2 * Math.PI * freq) / sr;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < length; i += 1) {
    const window = hannWindow ? 0.5 * (1 - Math.cos((2 * Math.PI * i) / Math.max(1, length - 1))) : 1;
    const x = (samples[offset + i] ?? 0) * window;
    const s0 = x + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2;
}

/** 32 log-spaced band centres between 50 Hz and the analysis Nyquist, computed once. */
const MEL_CENTRES: readonly number[] = Array.from({ length: EMBEDDING_BANDS }, (_, i) => {
  const low = Math.log(50);
  const high = Math.log(8_000);
  return Math.exp(low + ((high - low) * i) / (EMBEDDING_BANDS - 1));
});

/**
 * The 512-dim embedding: 16 equal time segments × 32 mel-band energies, log-compressed and
 * L2-normalised. Timbre-by-time, not a learned representation — cosine distance over it is a
 * cheap similarity signal until a tagging model exists (ADR-0012 open question).
 */
export function buildEmbedding(samples: Float32Array, sampleRate: number): number[] {
  const embedding = new Array<number>(EMBEDDING_DIM).fill(0);
  if (samples.length === 0 || sampleRate <= 0) return embedding;
  const frameLength = 1024;
  const framesPerSegment = 16;
  const segmentLength = Math.floor(samples.length / EMBEDDING_SEGMENTS);
  for (let segment = 0; segment < EMBEDDING_SEGMENTS; segment += 1) {
    const segmentStart = segment * segmentLength;
    const segmentEnd = segment === EMBEDDING_SEGMENTS - 1 ? samples.length : segmentStart + segmentLength;
    const available = Math.max(0, segmentEnd - segmentStart - frameLength);
    if (available <= 0) continue;
    const bandPower = new Array<number>(EMBEDDING_BANDS).fill(0);
    for (let frame = 0; frame < framesPerSegment; frame += 1) {
      const offset = segmentStart + Math.floor((frame * available) / framesPerSegment);
      for (let band = 0; band < EMBEDDING_BANDS; band += 1) {
        bandPower[band]! += goertzelPower(samples, offset, frameLength, MEL_CENTRES[band]!, sampleRate);
      }
    }
    for (let band = 0; band < EMBEDDING_BANDS; band += 1) {
      embedding[segment * EMBEDDING_BANDS + band] = Math.log1p(bandPower[band]! / framesPerSegment);
    }
  }
  const norm = Math.sqrt(embedding.reduce((sum, value) => sum + value * value, 0));
  if (norm > 0) {
    for (let i = 0; i < embedding.length; i += 1) embedding[i] = embedding[i]! / norm;
  }
  return embedding;
}

/** Frame energies (hop 512) → positive onset envelope. Shared by the fallback rhythm estimators. */
function onsetEnvelope(samples: Float32Array, hop = 512): Float32Array {
  const frames = Math.max(0, Math.floor((samples.length - hop) / hop));
  const envelope = new Float32Array(frames);
  let previous = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    const start = frame * hop;
    for (let i = 0; i < hop; i += 1) {
      const value = samples[start + i] ?? 0;
      sum += value * value;
    }
    const energy = sum / hop;
    envelope[frame] = Math.max(0, energy - previous);
    previous = energy;
  }
  return envelope;
}

function autocorrelate(envelope: Float32Array, lag: number): number {
  let sum = 0;
  for (let i = 0; i + lag < envelope.length; i += 1) sum += envelope[i]! * envelope[i + lag]!;
  return sum;
}

/** Krumhansl major/minor key profiles, profile index 0 = C. */
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function estimateKey(samples: Float32Array, sampleRate: number): { key: string; scale: 'major' | 'minor' } {
  const chroma = new Array<number>(12).fill(0);
  // Hann-windowed 4096-sample frames: rectangular Goertzel bins at 44.1 kHz leak between the
  // semitone neighbours of a chord tone (a C-major triad read as E), which the window stops.
  const frameLength = 4096;
  const stride = 16_384;
  for (let offset = 0; offset + frameLength <= samples.length; offset += stride) {
    for (let pitchClass = 0; pitchClass < 12; pitchClass += 1) {
      // Pool octaves 2..5 for this pitch class (MIDI 36+pc .. 84+pc in steps of 12).
      let power = 0;
      for (let midi = 36 + pitchClass; midi <= 84 + pitchClass; midi += 12) {
        const freq = 440 * Math.pow(2, (midi - 69) / 12);
        if (freq < sampleRate / 2) power += goertzelPower(samples, offset, frameLength, freq, sampleRate, true);
      }
      chroma[pitchClass]! += power;
    }
  }
  let bestKey = 'C';
  let bestScale: 'major' | 'minor' = 'major';
  let bestScore = -Infinity;
  for (let tonic = 0; tonic < 12; tonic += 1) {
    for (const [scale, profile] of [
      ['major', MAJOR_PROFILE],
      ['minor', MINOR_PROFILE],
    ] as const) {
      let score = 0;
      for (let pc = 0; pc < 12; pc += 1) {
        score += (chroma[(tonic + pc) % 12] ?? 0) * (profile[pc] ?? 0);
      }
      if (score > bestScore) {
        bestScore = score;
        bestKey = NOTE_NAMES[tonic]!;
        bestScale = scale;
      }
    }
  }
  return { key: bestKey, scale: bestScale };
}

/**
 * Tempo from inter-onset intervals: strong local maxima of the onset envelope, median IOI →
 * BPM, and the share of intervals within ±10% of that median as regularity (0..1). Frame-grid
 * autocorrelation was tried first and rejects the true tempo whenever the beat period is not
 * a whole number of hops (120 BPM at hop 512 is 21.5 frames), so the fallback reads periods
 * off peak positions instead, where a half-frame drift is a rounding error, not a mismatch.
 * Falls back to the best autocorrelation lag when there are too few peaks to read.
 */
function estimateTempo(envelope: Float32Array, framesPerSecond: number): { bpm: number; regularity: number } {
  let peak = 0;
  for (const value of envelope) if (value > peak) peak = value;
  const peaks: number[] = [];
  if (peak > 0) {
    const threshold = peak * 0.25;
    for (let i = 1; i + 1 < envelope.length; i += 1) {
      const value = envelope[i]!;
      if (value >= threshold && value >= envelope[i - 1]! && value >= envelope[i + 1]!) {
        if (peaks.length === 0 || i - peaks[peaks.length - 1]! >= 3) peaks.push(i);
      }
    }
  }
  if (peaks.length >= 4) {
    const intervals: number[] = [];
    for (let i = 1; i < peaks.length; i += 1) intervals.push(peaks[i]! - peaks[i - 1]!);
    const sorted = [...intervals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    if (median >= 3) {
      const regular = intervals.filter((value) => Math.abs(value - median) <= median * 0.1).length;
      return {
        bpm: (framesPerSecond * 60) / median,
        regularity: intervals.length > 0 ? regular / intervals.length : 0,
      };
    }
  }
  let bestLag = 0;
  let bestScore = -Infinity;
  for (let bpm = 40; bpm <= 240; bpm += 1) {
    const lag = Math.round((framesPerSecond * 60) / bpm);
    if (lag < 1 || lag >= envelope.length) continue;
    const score = autocorrelate(envelope, lag);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  return { bpm: bestLag > 0 ? (framesPerSecond * 60) / bestLag : 0, regularity: 0 };
}

/**
 * The analysis window: the highest-energy `windowSeconds` of the decoded signal (sum of
 * squares, candidate starts every 1 s plus the final start that ends at the last sample;
 * ties keep the earliest start, so silence deterministically yields the first window).
 *
 * Why loudest, not first: a track with a long quiet intro would otherwise be summarised by
 * its intro — near-silence energy/loudness and whatever tempo the intro implies. The loudest
 * window costs one rolling-sum pass over the decoded samples (O(1) extra memory: one
 * accumulator pair advanced by `step`, no prefix array beside the decoded buffer; the decode
 * itself is unchanged and stays capped at `ANALYSIS_MAX_SECONDS`), and it defines every stored
 * field alike:
 * energy and loudness describe the window, not the whole track, so they read higher than
 * whole-track values on tracks with quiet passages. The search only reaches as far as the
 * decode cap, so an intro longer than the cap minus the window still wins over the music
 * after it — that remainder is the accepted cost, stated in the ADR-0012 amendment.
 *
 * A signal no longer than the window is returned unchanged (the same array), so short tracks
 * and a 300 s window keep whole-track semantics. Pure and deterministic.
 */
export function selectAnalysisWindow(
  samples: Float32Array,
  sampleRate: number,
  windowSeconds: number,
): Float32Array {
  const windowSamples = Math.round(windowSeconds * sampleRate);
  if (windowSamples <= 0 || windowSamples >= samples.length) return samples;
  const step = Math.max(1, sampleRate);
  const lastStart = samples.length - windowSamples;
  // Rolling window energy: seed with the first window, then advance by `step` (add the
  // incoming `step` samples, subtract the outgoing ones). O(1) memory — a prefix-sum array
  // would hold a Float64 per decoded sample (~106 MB at the 300 s cap) beside the signal.
  let energy = 0;
  for (let i = 0; i < windowSamples; i += 1) {
    const value = samples[i]!;
    energy += value * value;
  }
  let bestStart = 0;
  let bestEnergy = energy;
  let currentStart = 0;
  const advance = (to: number): void => {
    const delta = to - currentStart;
    if (delta <= 0) return;
    for (let i = 0; i < delta; i += 1) {
      const outgoing = samples[currentStart + i]!;
      const incoming = samples[currentStart + windowSamples + i]!;
      energy += incoming * incoming - outgoing * outgoing;
    }
    currentStart = to;
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestStart = to;
    }
  };
  for (let start = step; start <= lastStart; start += step) advance(start);
  advance(lastStart);
  return samples.slice(bestStart, bestStart + windowSamples);
}

/**
 * The deterministic fallback: inter-onset tempo and regularity, chroma-template key,
 * and a BS.1770-style loudness estimate from mean square. Real estimators over the signal —
 * crude next to essentia, and labelled as such in every row it produces.
 */
export function fallbackFeatures(samples: Float32Array, sampleRate: number): SignalFeatures {
  if (samples.length === 0) throw new Error('cannot analyse an empty signal');
  const energy = rms(samples);
  const envelope = onsetEnvelope(samples);
  const framesPerSecond = sampleRate / 512;
  const { bpm, regularity } = estimateTempo(envelope, framesPerSecond);
  const danceability = Math.min(3, Math.max(0, regularity * 3));
  const { key, scale } = estimateKey(samples, sampleRate);
  const meanSquare = energy * energy;
  const loudness = meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -70;
  return {
    bpm: bpm > 0 ? bpm : 1,
    key,
    scale,
    energy,
    valence: estimateValence({ scale, energy, danceability }),
    loudness,
    danceability,
    source: 'signal-fallback',
    analyzerVersion: SIGNAL_ANALYZER_VERSION,
  };
}

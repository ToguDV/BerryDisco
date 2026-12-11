/**
 * The analysers against a synthetic signal with a known answer: decaying clicks every 0.5 s is
 * a 120 BPM pulse by construction, so a tempo estimate far from 120 means the estimator — not
 * the fixture — is wrong. These are the tests that would have caught decoding at a sample rate
 * essentia did not expect, or the fallback labelling itself as essentia.
 */
import { describe, expect, it } from 'vitest';
import type { WorkerContext } from '../import.js';
import { analyzeTrack } from './analyze.js';
import { essentiaFeatures } from './essentia.js';
import {
  ANALYSIS_SAMPLE_RATE,
  buildEmbedding,
  estimateValence,
  fallbackFeatures,
  selectAnalysisWindow,
} from './signal.js';

/** 20 s of decaying bursts at 120 BPM over a quiet 110 Hz (A) bed tone. */
function clickTrack(sampleRate = ANALYSIS_SAMPLE_RATE, seconds = 20): Float32Array {
  const samples = new Float32Array(sampleRate * seconds);
  const period = Math.floor(sampleRate / 2);
  for (let i = 0; i < samples.length; i += 1) {
    const pos = i % period;
    const burst = pos < 1_200 ? Math.exp(-pos / 300) * 0.8 : 0;
    samples[i] = burst + 0.15 * Math.sin((2 * Math.PI * 110 * i) / sampleRate);
  }
  return samples;
}

describe('essentiaFeatures', () => {
  it('reads the tempo of a 120 BPM click track and labels itself essentia', async () => {
    const features = await essentiaFeatures(clickTrack());

    expect(features.source).toBe('essentia');
    expect(features.bpm).toBeGreaterThan(110);
    expect(features.bpm).toBeLessThan(130);
    expect(features.energy).toBeGreaterThan(0);
    expect(Number.isFinite(features.loudness)).toBe(true);
    // Danceability lives on a 0..~3 scale; at the wrong analysis sample rate essentia's DFA
    // taus mis-scale and the fixture returned 241.9. This assertion is that regression test.
    expect(features.danceability).toBeGreaterThanOrEqual(0);
    expect(features.danceability).toBeLessThan(10);
    expect(features.valence).toBeGreaterThanOrEqual(0);
    expect(features.valence).toBeLessThanOrEqual(1);
  });
});

describe('fallbackFeatures', () => {
  it('reads approximately the same tempo from the raw signal', () => {
    const features = fallbackFeatures(clickTrack(), ANALYSIS_SAMPLE_RATE);

    expect(features.source).toBe('signal-fallback');
    expect(features.bpm).toBeGreaterThan(100);
    expect(features.bpm).toBeLessThan(140);
    expect(features.key).not.toBeNull();
    expect(features.valence).toBeGreaterThanOrEqual(0);
    expect(features.valence).toBeLessThanOrEqual(1);
  });

  it('finds a key in a pure-tone signal instead of failing', () => {
    const samples = new Float32Array(ANALYSIS_SAMPLE_RATE);
    for (let i = 0; i < samples.length; i += 1) {
      // C major triad (C4 E4 G4).
      samples[i] =
        0.3 * Math.sin((2 * Math.PI * 261.63 * i) / ANALYSIS_SAMPLE_RATE) +
        0.3 * Math.sin((2 * Math.PI * 329.63 * i) / ANALYSIS_SAMPLE_RATE) +
        0.3 * Math.sin((2 * Math.PI * 392 * i) / ANALYSIS_SAMPLE_RATE);
    }
    const features = fallbackFeatures(samples, ANALYSIS_SAMPLE_RATE);
    expect(features.key).toBe('C');
  });
});

describe('selectAnalysisWindow', () => {
  // Sample rate 10: 100 samples is a 10 s signal and a 3 s window is 30 samples, so the
  // candidate starts (every 1 s, plus the end-aligned start) are pinned by index.
  const sr = 10;

  it('returns the signal unchanged when it fits in the window', () => {
    const samples = new Float32Array(20).fill(0.5);
    expect(selectAnalysisWindow(samples, sr, 3)).toBe(samples);
    expect(selectAnalysisWindow(samples, sr, 0)).toBe(samples);
  });

  it('skips a long quiet intro for the loud window instead of summarising the intro', () => {
    const samples = new Float32Array(100);
    samples.fill(0.01, 0, 70);
    samples.fill(1, 70);
    // The only all-loud 30-sample window is the end-aligned one; earlier windows dilute it.
    expect(selectAnalysisWindow(samples, sr, 3)).toEqual(samples.slice(70, 100));
  });

  it('keeps the earliest window when every window has the same energy', () => {
    const samples = new Float32Array(100).fill(0.5);
    expect(selectAnalysisWindow(samples, sr, 3)).toEqual(samples.slice(0, 30));
  });

  it('can select the end-aligned window when the loud part is at the very end', () => {
    const samples = new Float32Array(100).fill(0.01);
    samples.fill(1, 90);
    expect(selectAnalysisWindow(samples, sr, 3)).toEqual(samples.slice(70, 100));
  });
});

describe('buildEmbedding', () => {
  it('is 512-dimensional, unit-normalised and deterministic', () => {
    const samples = clickTrack();
    const embedding = buildEmbedding(samples, ANALYSIS_SAMPLE_RATE);

    expect(embedding).toHaveLength(512);
    const norm = Math.sqrt(embedding.reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeGreaterThan(0.999);
    expect(norm).toBeLessThan(1.001);
    expect(buildEmbedding(samples, ANALYSIS_SAMPLE_RATE)).toEqual(embedding);
  });

  it('stays 512 zeros for silence instead of NaN', () => {
    const embedding = buildEmbedding(new Float32Array(ANALYSIS_SAMPLE_RATE), ANALYSIS_SAMPLE_RATE);
    expect(embedding).toHaveLength(512);
    expect(embedding.every((value) => value === 0)).toBe(true);
  });
});

describe('analyzeTrack terminal failure', () => {
  it('clears the previous window features, source and version instead of keeping them under failed', async () => {
    const calls: { text: string; values: unknown[] }[] = [];
    const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      calls.push({ text, values });
      if (text.includes('FROM track_features')) {
        return [
          {
            status: 'done',
            attempts: 1,
            analyzer_version: 'essentia.js-0.1.3+berrydisco-signal-1+window60s',
          },
        ];
      }
      if (text.includes('FROM tracks')) {
        return [{ file_path: 'seed/track.flac', container: 'flac', codec: 'flac' }];
      }
      return [];
    };
    const ctx = {
      sql,
      libraryRoot: '/library',
      config: { ffmpegPath: 'ffmpeg', analysisWindowSeconds: 20 },
      logger: { info: () => undefined, warn: () => undefined },
    } as unknown as WorkerContext;

    const outcome = await analyzeTrack(ctx, 'track-1', 99, 3, {
      decode: async () => {
        throw new Error('synthetic decode failure');
      },
    });

    expect(outcome).toEqual({ outcome: 'failed', attempts: 1 });
    const upsert = calls.find((call) => call.text.includes("INSERT INTO track_features"));
    expect(upsert).toBeDefined();
    // The failed row carries no feature values from the previous (+window60s) analysis:
    // every feature/embedding column is nulled, and source/version become the `none` sentinel
    // (ARCHITECTURE §6: a failed row's source is `none`; migration 0006 makes both meaningless
    // there), never the stale essentia source or analyzer_version of the superseded row.
    for (const column of ['bpm', 'key', 'scale', 'energy', 'valence', 'loudness', 'danceability', 'embedding']) {
      expect(upsert!.text).toContain(`${column} = NULL`);
    }
    expect(upsert!.text).toContain('source = EXCLUDED.source');
    expect(upsert!.text).toContain('analyzer_version = EXCLUDED.analyzer_version');
    expect(upsert!.text).toContain("'failed', 'none', 'none'");
    expect(upsert!.values).not.toContain('essentia');
    expect(upsert!.values).not.toContain('essentia.js-0.1.3+berrydisco-signal-1+window60s');
    // values[1] is the persisted error message (the fake library root has no real file, so
    // resolveLibraryPath fails before the stubbed decode; either way it is the recorded error).
    expect(typeof upsert!.values[1]).toBe('string');
    expect((upsert!.values[1] as string).length).toBeGreaterThan(0);
  });
});

describe('estimateValence', () => {
  it('keeps major above minor at equal energy and clamps to 0..1', () => {
    const major = estimateValence({ scale: 'major', energy: 0.5, danceability: 1.5 });
    const minor = estimateValence({ scale: 'minor', energy: 0.5, danceability: 1.5 });
    expect(major).toBeGreaterThan(minor);
    expect(estimateValence({ scale: 'major', energy: 10, danceability: 99 })).toBeLessThanOrEqual(1);
    expect(estimateValence({ scale: 'minor', energy: 0, danceability: 0 })).toBeGreaterThanOrEqual(0);
  });
});

/**
 * The analysers against a synthetic signal with a known answer: decaying clicks every 0.5 s is
 * a 120 BPM pulse by construction, so a tempo estimate far from 120 means the estimator — not
 * the fixture — is wrong. These are the tests that would have caught decoding at a sample rate
 * essentia did not expect, or the fallback labelling itself as essentia.
 */
import { describe, expect, it } from 'vitest';
import { essentiaFeatures } from './essentia.js';
import {
  ANALYSIS_SAMPLE_RATE,
  buildEmbedding,
  estimateValence,
  fallbackFeatures,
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

describe('estimateValence', () => {
  it('keeps major above minor at equal energy and clamps to 0..1', () => {
    const major = estimateValence({ scale: 'major', energy: 0.5, danceability: 1.5 });
    const minor = estimateValence({ scale: 'minor', energy: 0.5, danceability: 1.5 });
    expect(major).toBeGreaterThan(minor);
    expect(estimateValence({ scale: 'major', energy: 10, danceability: 99 })).toBeLessThanOrEqual(1);
    expect(estimateValence({ scale: 'minor', energy: 0, danceability: 0 })).toBeGreaterThanOrEqual(0);
  });
});

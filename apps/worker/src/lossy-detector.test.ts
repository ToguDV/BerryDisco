import { describe, expect, it } from 'vitest';
import {
  analyzeSpectrum,
  averagePowerSpectrum,
  detectSuspectedLossySource,
  fft,
  pcmToSamples,
  type PcmRunner,
} from './lossy-detector.js';

/** Deterministic white noise with a flat spectrum (LCG, no Math.random). */
function whiteNoise(samples: number, seed = 1): Float64Array {
  const out = new Float64Array(samples);
  let state = seed >>> 0;
  for (let index = 0; index < samples; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    out[index] = state / 0x8000_0000 - 1;
  }
  return out;
}

/** Sum of low-frequency sines: no energy above ~12 kHz, like a brickwall-cut lossy transcode. */
function lowBandTones(samples: number, sampleRate: number): Float64Array {
  const out = new Float64Array(samples);
  const freqs = [440, 2_000, 6_000, 11_500];
  for (let index = 0; index < samples; index += 1) {
    let value = 0;
    for (const freq of freqs) value += Math.sin((2 * Math.PI * freq * index) / sampleRate);
    out[index] = value / freqs.length;
  }
  return out;
}

describe('fft and spectrum', () => {
  it('finds a pure sine at its bin and combines frames into a spectrum', () => {
    const n = 1024;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    const bin = 64;
    for (let index = 0; index < n; index += 1) {
      re[index] = Math.sin((2 * Math.PI * bin * index) / n);
    }
    fft(re, im);
    const power = Array.from({ length: n / 2 }, (_, index) => re[index]! ** 2 + im[index]! ** 2);
    const strongest = power.indexOf(Math.max(...power));
    expect(strongest).toBe(bin);

    const spectrum = averagePowerSpectrum(whiteNoise(4410), 44_100);
    expect(spectrum).not.toBeNull();
    expect(spectrum!.binHz).toBeCloseTo(44_100 / 4096, 5);
  });

  it('flags a lossless file whose spectrum stops near 12 kHz as suspected lossy', () => {
    const result = analyzeSpectrum(lowBandTones(44_100, 44_100), 44_100);
    expect(result.suspected).toBe(true);
    expect(result.detectedCutoffHz).toBeGreaterThan(10_500);
    expect(result.detectedCutoffHz).toBeLessThan(13_000);
  });

  it('does not flag full-band lossless noise at 44.1 kHz or 48 kHz', () => {
    for (const rate of [44_100, 48_000]) {
      const result = analyzeSpectrum(whiteNoise(rate), rate);
      expect(result.suspected, `${rate} Hz`).toBe(false);
      expect(result.detectedCutoffHz).toBeGreaterThan(20_000);
    }
  });

  it('flags an upscaled 96 kHz file whose content stops below 22 kHz', () => {
    const result = analyzeSpectrum(lowBandTones(96_000, 96_000), 96_000);
    expect(result.suspected).toBe(true);
  });

  it('never flags silence or sub-32 kHz material', () => {
    expect(analyzeSpectrum(new Float64Array(44_100), 44_100)).toEqual({
      suspected: false,
      detectedCutoffHz: null,
    });
    expect(analyzeSpectrum(lowBandTones(22_050, 22_050), 22_050)).toEqual({
      suspected: false,
      detectedCutoffHz: null,
    });
  });
});

describe('detectSuspectedLossySource', () => {
  it('skips lossy formats and never evaluates them', async () => {
    const outcome = await detectSuspectedLossySource({
      path: '/tmp/not-read.mp3',
      container: 'mp3',
      codec: 'mp3',
      threads: 1,
      maxDurationSec: 10,
      sampleRate: 44_100,
    });
    expect(outcome).toEqual({ suspected: false, detectedCutoffHz: null, evaluated: false });
  });

  it('decodes PCM through the injected runner and flags a low-band decoder output', async () => {
    const rate = 44_100;
    const floats = lowBandTones(rate / 2, rate);
    const pcm = Buffer.alloc(floats.length * 2);
    for (let index = 0; index < floats.length; index += 1) {
      pcm.writeInt16LE(Math.round(floats[index]! * 32767), index * 2);
    }
    const calls: string[][] = [];
    const runPcm: PcmRunner = async (_binary, args) => {
      calls.push([...args]);
      return { code: 0, signal: null, timedOut: false, stdout: pcm, stderr: '' };
    };
    const outcome = await detectSuspectedLossySource({
      path: '/tmp/a.flac',
      container: 'flac',
      codec: 'flac',
      binary: '/usr/bin/ffmpeg',
      threads: 2,
      maxDurationSec: 30,
      sampleRate: rate,
      runPcm,
    });
    expect(outcome.evaluated).toBe(true);
    expect(outcome.suspected).toBe(true);
    expect(calls[0]).toContain('-protocol_whitelist');
    expect(calls[0]).toContain('file');
    expect(calls[0]).toContain('-f');
    expect(calls[0]).toContain('flac');
    expect(calls[0]).toContain('-t');
    expect(calls[0]).toContain('12');
  });

  it('treats a failed decoder run as not evaluated without throwing', async () => {
    const outcome = await detectSuspectedLossySource({
      path: '/tmp/a.flac',
      container: 'flac',
      codec: 'flac',
      threads: 1,
      maxDurationSec: 30,
      sampleRate: 44_100,
      runPcm: async () => ({ code: 1, signal: null, timedOut: false, stdout: Buffer.alloc(0), stderr: 'x' }),
    });
    expect(outcome).toEqual({ suspected: false, detectedCutoffHz: null, evaluated: false });
  });

  it('converts signed 16-bit little-endian PCM to normalised samples', () => {
    const buffer = Buffer.alloc(4);
    buffer.writeInt16LE(16_384, 0);
    buffer.writeInt16LE(-16_384, 2);
    expect(Array.from(pcmToSamples(buffer))).toEqual([0.5, -0.5]);
  });
});

/**
 * Advisory "suspected lossy source" detector for downloaded lossless files (ADR-0031).
 *
 * A FLAC whose bytes are lossless can still carry audio that was transcoded from a lossy source:
 * the spectrum has a brickwall cutoff well below Nyquist. This module decodes a short mono PCM
 * slice with the same hardened ffmpeg spawn contract as import validation, computes an averaged
 * power spectrum and flags a cutoff consistent with a lossy encoder. It is a heuristic and never
 * blocks an import on its own: the worker holds the download in `awaiting_confirmation` and the
 * user decides whether to add it anyway. A detector failure is reported as `evaluated: false` and
 * never fails the download.
 */
import { spawn } from 'node:child_process';
import { basename, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { parseFile } from 'music-metadata';
import { isLossless, type DetectedCodec, type DetectedContainer } from '@berrydisco/fs';
import { IntegrityUnavailableError, integrityDemuxer } from './audio-integrity.js';

export interface LossyDetectionResult {
  suspected: boolean;
  detectedCutoffHz: number | null;
}

export interface PcmRunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  stdout: Buffer;
  stderr: string;
}

export type PcmRunner = (
  binary: string,
  args: readonly string[],
  timeoutMs: number,
) => Promise<PcmRunResult>;

export const LOSSY_ANALYSIS_TIMEOUT_MS = 20_000;
export const LOSSY_ANALYSIS_MAX_SECONDS = 12;
const MAX_PCM_BYTES = 8 * 1024 * 1024;

/** Iterative radix-2 Cooley-Tukey FFT, in place. The length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n === 0 || (n & (n - 1)) !== 0 || im.length !== n) {
    throw new Error('fft length must be a power of two');
  }
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const reTmp = re[i]!;
      re[i] = re[j]!;
      re[j] = reTmp;
      const imTmp = im[i]!;
      im[i] = im[j]!;
      im[j] = imTmp;
    }
  }
  for (let length = 2; length <= n; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    const wReal = Math.cos(angle);
    const wImag = Math.sin(angle);
    for (let start = 0; start < n; start += length) {
      let curReal = 1;
      let curImag = 0;
      for (let offset = 0; offset < length / 2; offset += 1) {
        const even = start + offset;
        const odd = even + length / 2;
        const reOdd = re[odd]!;
        const imOdd = im[odd]!;
        const tReal = curReal * reOdd - curImag * imOdd;
        const tImag = curReal * imOdd + curImag * reOdd;
        re[odd] = re[even]! - tReal;
        im[odd] = im[even]! - tImag;
        re[even] = re[even]! + tReal;
        im[even] = im[even]! + tImag;
        const nextReal = curReal * wReal - curImag * wImag;
        curImag = curReal * wImag + curImag * wReal;
        curReal = nextReal;
      }
    }
  }
}

function fftSizeFor(sampleRateHz: number): number {
  if (sampleRateHz <= 48_000) return 4096;
  if (sampleRateHz <= 96_000) return 8192;
  return 16_384;
}

/**
 * Average power spectrum over evenly strided Hann-windowed frames. Exported for tests and pure
 * (no I/O). Frames never go beyond `samples.length`; a clip shorter than one frame returns null.
 */
export function averagePowerSpectrum(
  samples: Float64Array,
  sampleRateHz: number,
): { power: Float64Array; fftSize: number; binHz: number } | null {
  const fftSize = fftSizeFor(sampleRateHz);
  if (samples.length < fftSize) return null;
  const hop = fftSize / 2;
  const totalFrames = Math.max(1, Math.floor((samples.length - fftSize) / hop) + 1);
  const maxFrames = 48;
  const stride = totalFrames > maxFrames ? Math.ceil(totalFrames / maxFrames) : 1;
  const window = new Float64Array(fftSize);
  for (let index = 0; index < fftSize; index += 1) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (fftSize - 1));
  }
  const power = new Float64Array(fftSize / 2);
  let framesUsed = 0;
  for (let frame = 0; frame < totalFrames; frame += stride) {
    const offset = frame * hop;
    const re = new Float64Array(fftSize);
    const im = new Float64Array(fftSize);
    for (let index = 0; index < fftSize; index += 1) {
      re[index] = (samples[offset + index] ?? 0) * window[index]!;
    }
    fft(re, im);
    for (let bin = 0; bin < power.length; bin += 1) {
      power[bin] = power[bin]! + (re[bin]! * re[bin]! + im[bin]! * im[bin]!);
    }
    framesUsed += 1;
  }
  for (let bin = 0; bin < power.length; bin += 1) power[bin] = power[bin]! / framesUsed;
  return { power, fftSize, binHz: sampleRateHz / fftSize };
}

/**
 * Heuristic cutoff: the highest frequency whose smoothed power stays within 60 dB of the mean
 * power in the 1–8 kHz reference band. Lossy encoders brickwall below Nyquist; a lossless file
 * with a cutoff that low is flagged as a suspected lossy source. Naturally dark recordings can
 * trip it, which is why the result is advisory and never a rejection.
 */
export function analyzeSpectrum(
  samples: Float64Array,
  sampleRateHz: number,
): LossyDetectionResult {
  if (!Number.isFinite(sampleRateHz) || sampleRateHz < 32_000) {
    return { suspected: false, detectedCutoffHz: null };
  }
  const spectrum = averagePowerSpectrum(samples, sampleRateHz);
  if (!spectrum) return { suspected: false, detectedCutoffHz: null };
  const { power, binHz } = spectrum;
  const nyquist = sampleRateHz / 2;
  const bandWidthHz = 50;
  const binsPerBand = Math.max(1, Math.round(bandWidthHz / binHz));
  const bandPower: { hz: number; power: number }[] = [];
  for (let start = 0; start < power.length; start += binsPerBand) {
    const end = Math.min(power.length, start + binsPerBand);
    let sum = 0;
    for (let bin = start; bin < end; bin += 1) sum += power[bin]!;
    const mean = sum / (end - start);
    const centerHz = ((start + end) / 2) * binHz;
    bandPower.push({ hz: centerHz, power: mean });
  }

  let referenceSum = 0;
  let referenceBands = 0;
  for (const band of bandPower) {
    if (band.hz >= 1_000 && band.hz <= 8_000) {
      referenceSum += band.power;
      referenceBands += 1;
    }
  }
  if (referenceBands === 0) return { suspected: false, detectedCutoffHz: null };
  const reference = referenceSum / referenceBands;
  if (!Number.isFinite(reference) || reference <= 1e-12) {
    return { suspected: false, detectedCutoffHz: null };
  }
  const threshold = reference * 1e-6; // -60 dB relative to the 1–8 kHz mean
  let cutoffHz = 0;
  for (const band of bandPower) {
    // Skip DC and sub-bass rumble; only bins from 500 Hz upward can be the cutoff.
    if (band.hz >= 500 && band.power >= threshold) cutoffHz = band.hz;
  }
  if (cutoffHz <= 0 || cutoffHz < 8_000) {
    return { suspected: false, detectedCutoffHz: null };
  }

  const rounded = Math.round(cutoffHz / 10) * 10;
  let suspected = false;
  if (sampleRateHz >= 88_200) {
    // A 96 kHz upscale of a lossy file typically ends near 20–22 kHz, well below 0.55 Nyquist.
    suspected = cutoffHz <= nyquist * 0.55;
  } else if (sampleRateHz >= 32_000) {
    // 44.1/48 kHz lossless naturally reaches ~22–24 kHz; a cutoff at or below 20 kHz with a
    // sharp cliff is the signature of a 128–320 kbps lossy source (or a low-passed master).
    suspected = cutoffHz <= 20_000 && cutoffHz < nyquist * 0.92;
  }
  return { suspected, detectedCutoffHz: rounded };
}

function runFfmpegPcm(
  binary: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<PcmRunResult> {
  return new Promise<PcmRunResult>((resolvePromise, reject) => {
    const child = spawn(binary, [...args], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin' },
      cwd: tmpdir(),
    });
    const chunks: Buffer[] = [];
    let total = 0;
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let overflow = false;
    const delay = Number.isFinite(timeoutMs) ? Math.max(1, Math.trunc(timeoutMs)) : LOSSY_ANALYSIS_TIMEOUT_MS;
    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      child.kill('SIGKILL');
    }, delay);
    timer.unref?.();
    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      action();
    };
    child.stdout?.on('data', (chunk: Buffer) => {
      if (overflow) return;
      total += chunk.length;
      if (total > MAX_PCM_BYTES) {
        overflow = true;
        child.kill('SIGKILL');
        return;
      }
      chunks.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4096);
    });
    child.once('error', (error: Error) => {
      const code = (error as NodeJS.ErrnoException).code ?? 'spawn_error';
      finish(() =>
        reject(new IntegrityUnavailableError(code, `ffmpeg could not be started (${basename(binary)}): ${code}`)),
      );
    });
    child.once('close', (code, signal) => {
      finish(() =>
        resolvePromise({
          code,
          signal,
          timedOut,
          stdout: Buffer.concat(chunks),
          stderr,
        }),
      );
    });
  });
}

export interface LossyDetectorInput {
  path: string;
  container: DetectedContainer;
  codec: DetectedCodec;
  binary?: string;
  threads: number;
  maxDurationSec: number;
  /** Test seam; production uses the hardened ffmpeg spawn below. */
  runPcm?: PcmRunner;
  /** Test seam for metadata parsing. */
  sampleRate?: number | null;
}

export interface LossyDetectorOutcome extends LossyDetectionResult {
  evaluated: boolean;
}

function pcmArgs(path: string, demuxer: string, threads: number, maxDurationSec: number): string[] {
  const seconds = Math.max(1, Math.min(LOSSY_ANALYSIS_MAX_SECONDS, Math.trunc(maxDurationSec)));
  return [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-xerror',
    '-protocol_whitelist',
    'file',
    '-f',
    demuxer,
    '-threads',
    String(Math.max(1, Math.trunc(threads))),
    '-t',
    String(seconds),
    '-i',
    resolve(path),
    '-map',
    '0:a:0',
    '-ac',
    '1',
    '-f',
    's16le',
    '-acodec',
    'pcm_s16le',
    'pipe:1',
  ];
}

export function pcmToSamples(buffer: Buffer): Float64Array {
  const count = Math.floor(buffer.length / 2);
  const samples = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    samples[index] = buffer.readInt16LE(index * 2) / 32768;
  }
  return samples;
}

export async function detectSuspectedLossySource(
  input: LossyDetectorInput,
): Promise<LossyDetectorOutcome> {
  if (!isLossless(input.container, input.codec)) {
    return { suspected: false, detectedCutoffHz: null, evaluated: false };
  }
  let sampleRate = input.sampleRate ?? null;
  if (sampleRate === null) {
    try {
      const parsed = await parseFile(input.path, { duration: false, skipCovers: true });
      sampleRate = parsed.format.sampleRate ?? null;
    } catch {
      return { suspected: false, detectedCutoffHz: null, evaluated: false };
    }
  }
  if (!sampleRate || sampleRate < 16_000) {
    return { suspected: false, detectedCutoffHz: null, evaluated: false };
  }
  const demuxer = integrityDemuxer(input.container, input.codec);
  if (!demuxer) return { suspected: false, detectedCutoffHz: null, evaluated: false };
  const run = input.runPcm ?? runFfmpegPcm;
  const binary = input.binary?.trim() || 'ffmpeg';
  let result: PcmRunResult;
  try {
    result = await run(
      binary,
      pcmArgs(input.path, demuxer, input.threads, input.maxDurationSec),
      LOSSY_ANALYSIS_TIMEOUT_MS,
    );
  } catch {
    return { suspected: false, detectedCutoffHz: null, evaluated: false };
  }
  if (result.timedOut || result.signal !== null || result.code !== 0 || result.stdout.length < 1024) {
    return { suspected: false, detectedCutoffHz: null, evaluated: false };
  }
  const analysis = analyzeSpectrum(pcmToSamples(result.stdout), sampleRate);
  return { ...analysis, evaluated: true };
}

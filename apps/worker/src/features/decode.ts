/**
 * Audio decoding for analysis: the library file → mono Float32 at `ANALYSIS_SAMPLE_RATE` via
 * the system ffmpeg (already the M4 transcode dependency, `docs/ops/DEPLOYMENT.md`). Only the
 * first `ANALYSIS_MAX_SECONDS` are decoded: features are a whole-track summary the budget in
 * ADR-0012 (1–3 s/track) cannot pay for on hour-long files, and the cap bounds the Float32
 * buffer a pathological file can make the worker allocate.
 *
 * The spawn follows the same contract as `media.derivative` (SECURITY §6.5 says "no exceptions"):
 * no shell, a minimal environment, a private cwd, the fixed prefix with `-protocol_whitelist
 * file`, the demuxer from our own detection, SIGKILL on the wall clock and on the PCM ceiling.
 * A decode that hangs is a failed job — which pg-boss retries and eventually dead-letters — not a
 * `features.analyze` handler that never returns and blocks the one-at-a-time consumer.
 */
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { analysisInputFormat } from '@berrydisco/fs';
import { ANALYSIS_SAMPLE_RATE } from './signal.js';

export const ANALYSIS_MAX_SECONDS = 300;
/** SECURITY §6.5: a stuck decoder is a failed job, not a wedged worker. */
export const DECODE_TIMEOUT_MS = 120_000;
/**
 * The most PCM one decode may emit: `ANALYSIS_MAX_SECONDS` at `ANALYSIS_SAMPLE_RATE`, mono
 * f32le, plus one second of slack for the `-t` boundary. `-t` bounds duration; this bounds
 * bytes, so a crafted container whose demuxer keeps emitting cannot grow the heap without end.
 */
export const DECODE_MAX_BYTES = (ANALYSIS_MAX_SECONDS + 1) * ANALYSIS_SAMPLE_RATE * 4;

export interface DecodeOptions {
  /** `config.ffmpegPath`; `ffmpeg` when empty. */
  binary?: string;
  /** `tracks.container` and `tracks.codec` from our own detection (SECURITY §6.5). */
  container?: string;
  codec?: string;
  /** Test seams; production uses the constants above. */
  timeoutMs?: number;
  maxBytes?: number;
}

/**
 * `ffmpeg` argv for analysis, built only from our own detection (SECURITY §6.5): a fixed prefix,
 * the demuxer the tracked container names, an absolute source, the analysis format and the pipe.
 * The source starts with `/` from `resolveLibraryPath()`, so it cannot be read as an option.
 * A pair detection never writes refuses to spawn instead of letting ffmpeg sniff the file.
 */
export function decodeArgs(filePath: string, container: string, codec: string): string[] {
  const demuxer = analysisInputFormat(container, codec);
  if (!demuxer) throw new Error(`no_analysis_demuxer:${container}:${codec}`);
  return [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-protocol_whitelist',
    'file',
    '-f',
    demuxer,
    '-i',
    filePath,
    '-ac',
    '1',
    '-ar',
    String(ANALYSIS_SAMPLE_RATE),
    '-t',
    String(ANALYSIS_MAX_SECONDS),
    '-f',
    'f32le',
    '-',
  ];
}

/**
 * Decodes `filePath` with `options.binary`. The binary comes from the validated config
 * (`config.ffmpegPath`, set via `FFMPEG_PATH`) threaded in by the caller — never from a
 * process-wide env var here, so there is one knob and the operator cannot set two.
 */
export async function decodeToPcm(
  filePath: string,
  options: DecodeOptions = {},
): Promise<Float32Array> {
  const binary = options.binary ?? 'ffmpeg';
  const args = decodeArgs(filePath, options.container ?? '', options.codec ?? '');
  const timeoutMs = options.timeoutMs ?? DECODE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DECODE_MAX_BYTES;
  return new Promise<Float32Array>((resolve, reject) => {
    const child = spawn(binary, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin' },
      cwd: tmpdir(),
    });
    const chunks: Buffer[] = [];
    let received = 0;
    let stderr = '';
    let settled = false;
    const finish = (error?: Error, samples?: Float32Array): void => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(samples!);
    };
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      received += chunk.length;
      if (received > maxBytes) {
        // `-t` should have bounded the output; a demuxer that ignores it is stopped here so the
        // buffer cannot pass the ceiling the analysis budget was argued from.
        child.kill('SIGKILL');
        finish(new Error(`decode_output_limit: ${received} bytes > ${maxBytes}`));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 4_000) stderr = stderr.slice(-4_000);
    });
    child.on('error', (error) => {
      finish(new Error(`ffmpeg could not be started (${binary}): ${error.message}`));
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      if (code !== 0) {
        if (code === null) {
          finish(new Error(`decode_timeout after ${timeoutMs} ms (${signal ?? 'killed'})`));
          return;
        }
        finish(new Error(`ffmpeg failed to decode ${filePath}: ${stderr.trim() || `exit ${code}`}`));
        return;
      }
      const buffer = Buffer.concat(chunks);
      const usable = buffer.length - (buffer.length % 4);
      // AudioBuffer copy: `new Float32Array(buffer)` would view the pool, not the samples.
      const samples = new Float32Array(usable / 4);
      for (let i = 0; i < samples.length; i += 1) {
        samples[i] = buffer.readFloatLE(i * 4);
      }
      finish(undefined, samples);
    });
  });
}

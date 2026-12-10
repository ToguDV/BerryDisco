/**
 * Audio decoding for analysis: the library file → mono Float32 at `ANALYSIS_SAMPLE_RATE` via
 * the system ffmpeg (already the M4 transcode dependency, `docs/ops/DEPLOYMENT.md`). Only the
 * first `ANALYSIS_MAX_SECONDS` are decoded: features are a whole-track summary the budget in
 * ADR-0012 (1–3 s/track) cannot pay for on hour-long files, and the cap bounds the Float32
 * buffer a pathological file can make the worker allocate.
 *
 * The invocation follows the same contract as `transcode.ts` (SECURITY §6.5, "no exceptions"):
 * no shell, a minimal environment (the worker's own env carries `JWT_SECRET` and
 * `DATABASE_URL`), a private cwd, SIGKILL on timeout, the fixed prefix with
 * `-protocol_whitelist file`, a demuxer taken from our own detection, and a byte ceiling on
 * stdout in addition to `-t`. This path used to spawn plain `ffmpeg -i`, which let a hostile
 * file hold `features.analyze` (batchSize 1) forever and inherited every worker secret.
 */
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, extname } from 'node:path';
import { ANALYSIS_SAMPLE_RATE } from './signal.js';

export const ANALYSIS_MAX_SECONDS = 300;

/** SECURITY §6.5: a stuck decode is a failed job, not a wedged worker. */
export const ANALYSIS_DECODE_TIMEOUT_MS = 120_000;

/** 300 s of mono f32 at 44.1 kHz is 52 920 000 B; the margin absorbs one full pipe read. */
export const ANALYSIS_MAX_PCM_BYTES = ANALYSIS_MAX_SECONDS * ANALYSIS_SAMPLE_RATE * 4 + 1_048_576;

/**
 * Demuxer per extension, from the containers `detect.ts` accepts (SECURITY §6.4/§6.5). The
 * extension is the one the import validated against the file's magic, so ffmpeg never gets to
 * pick a demuxer from the bytes alone. An extension outside this table leaves ffmpeg probing,
 * which is the behaviour every path outside the allow-list had before.
 */
const DECODE_DEMUXERS: Record<string, string> = {
  flac: 'flac',
  mp3: 'mp3',
  m4a: 'mov',
  aac: 'aac',
  ogg: 'ogg',
  opus: 'ogg',
  wav: 'wav',
  aiff: 'aiff',
  wma: 'asf',
  ape: 'ape',
  dsf: 'dsf',
};

export interface DecodeOptions {
  /** Test seam; production uses {@link ANALYSIS_DECODE_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** Test seam; production uses {@link ANALYSIS_MAX_PCM_BYTES}. */
  maxPcmBytes?: number;
}

/**
 * Decodes `filePath` with `ffmpegBinary`. The binary comes from the validated config
 * (`config.ffmpegPath`, set via `FFMPEG_PATH`) threaded in by the caller — never from a
 * process-wide env var here, so there is one knob and the operator cannot set two.
 *
 * Error messages name the file's basename, never its absolute path: the caller already knows
 * the track id, and `analyzeTrack` persists the message in `track_features.error` and logs it
 * (SECURITY invariant 3, the "no library paths in logs" rule).
 */
export async function decodeToPcm(
  filePath: string,
  ffmpegBinary = 'ffmpeg',
  options: DecodeOptions = {},
): Promise<Float32Array> {
  const timeoutMs = options.timeoutMs ?? ANALYSIS_DECODE_TIMEOUT_MS;
  const maxPcmBytes = options.maxPcmBytes ?? ANALYSIS_MAX_PCM_BYTES;
  const demuxer = DECODE_DEMUXERS[extname(filePath).slice(1).toLowerCase()];
  const args = [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-protocol_whitelist',
    'file',
    ...(demuxer ? ['-f', demuxer] : []),
    '-i',
    filePath,
    '-ac',
    '1',
    '-ar',
    String(ANALYSIS_SAMPLE_RATE),
    '-t',
    String(ANALYSIS_MAX_SECONDS),
    '-threads',
    '1',
    '-f',
    'f32le',
    '-',
  ];
  return new Promise<Float32Array>((resolve, reject) => {
    const child = spawn(ffmpegBinary, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin' },
      cwd: tmpdir(),
    });
    const chunks: Buffer[] = [];
    let total = 0;
    let stderr = '';
    let settled = false;
    const finish = (error?: Error, samples?: Float32Array): void => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(samples!);
    };
    // ffmpeg writes the source path in its own stderr lines; the log row must not carry it.
    const redact = (text: string): string => text.split(filePath).join(basename(filePath));
    child.stdout.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxPcmBytes) {
        child.kill('SIGKILL');
        finish(
          new Error(
            `ffmpeg exceeded the ${maxPcmBytes}-byte PCM ceiling on ${basename(filePath)}; decode aborted`,
          ),
        );
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4_000);
    });
    child.on('error', (error) => {
      // `error.message` for ENOENT repeats the absolute binary path; the code is the useful part.
      const code = (error as NodeJS.ErrnoException).code ?? 'spawn_error';
      finish(new Error(`ffmpeg could not be started (${basename(ffmpegBinary)}): ${code}`));
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      if (code === null) {
        finish(new Error(`ffmpeg decode of ${basename(filePath)} timed out after ${timeoutMs} ms (${signal ?? 'killed'})`));
        return;
      }
      if (code !== 0) {
        finish(
          new Error(
            `ffmpeg failed to decode ${basename(filePath)}: ${redact(stderr).trim() || `exit ${code}`}`,
          ),
        );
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

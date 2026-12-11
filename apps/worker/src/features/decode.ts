/**
 * Audio decoding for analysis: the library file → mono Float32 at `ANALYSIS_SAMPLE_RATE` via
 * the system ffmpeg (already the M4 transcode dependency, `docs/ops/DEPLOYMENT.md`). Only the
 * first `ANALYSIS_MAX_SECONDS` are decoded: features are computed over the loudest
 * `ANALYSIS_WINDOW_SECONDS` of the decoded signal (ADR-0012 amendment), and the cap bounds
 * the Float32 buffer a pathological file can make the worker allocate.
 *
 * The spawn follows the same contract as `media.derivative` and `transcode.ts` (SECURITY §6.5
 * says "no exceptions"): no shell, a minimal environment (the worker's own env carries
 * `JWT_SECRET` and `DATABASE_URL`), a private cwd, the fixed prefix with
 * `-protocol_whitelist file`, a demuxer from our own detection, SIGKILL on the wall clock and
 * on the PCM ceiling, and a byte ceiling on stdout in addition to `-t`. This path used to spawn
 * plain `ffmpeg -i`, which let a hostile file hold `features.analyze` (batchSize 1) forever and
 * inherited every worker secret. A decode that hangs is a failed job — which pg-boss retries
 * and eventually dead-letters — not a `features.analyze` handler that never returns.
 */
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, extname } from 'node:path';
import { analysisInputFormat } from '@berrydisco/fs';
import { ANALYSIS_MAX_SECONDS } from '@berrydisco/config';
import { ANALYSIS_SAMPLE_RATE } from './signal.js';

/**
 * Decode cap in seconds, owned by `@berrydisco/config` (`ANALYSIS_MAX_SECONDS` there) so the
 * env schema's ceiling for `ANALYSIS_WINDOW_SECONDS` and this cap cannot drift apart: a window
 * may not exceed the decode cap. Re-exported here for existing callers/tests.
 */
export { ANALYSIS_MAX_SECONDS };

/** SECURITY §6.5: a stuck decoder is a failed job, not a wedged worker. */
export const ANALYSIS_DECODE_TIMEOUT_MS = 120_000;

/**
 * The most PCM one decode may emit: 300 s of mono f32 at 44.1 kHz is 52 920 000 B; the margin
 * absorbs one full pipe read. `-t` bounds duration; this bounds bytes, so a crafted container
 * whose demuxer keeps emitting cannot grow the heap without end.
 */
export const ANALYSIS_MAX_PCM_BYTES =
  ANALYSIS_MAX_SECONDS * ANALYSIS_SAMPLE_RATE * 4 + 1_048_576;

/** Alias of {@link ANALYSIS_DECODE_TIMEOUT_MS} (the worker hardening's name for the same cap). */
export const DECODE_TIMEOUT_MS = ANALYSIS_DECODE_TIMEOUT_MS;

/** Alias of {@link ANALYSIS_MAX_PCM_BYTES} (the worker hardening's name for the same ceiling). */
export const DECODE_MAX_BYTES = ANALYSIS_MAX_PCM_BYTES;

/**
 * Lowest analysis sample rate a caller may request. Production always uses
 * {@link ANALYSIS_SAMPLE_RATE}; the only other caller is the bench's rejected 22 050 Hz probe.
 */
export const MIN_ANALYSIS_SAMPLE_RATE = 8_000;

/**
 * Validates a caller-supplied analysis rate. A rate above {@link ANALYSIS_SAMPLE_RATE} (or a
 * non-integer / implausibly low one) is an option error, not a file error: without this guard
 * it surfaced as `decode_output_limit`, blaming the file for the caller's rate.
 */
export function analysisSampleRate(sampleRate: number): number {
  if (
    !Number.isInteger(sampleRate) ||
    sampleRate < MIN_ANALYSIS_SAMPLE_RATE ||
    sampleRate > ANALYSIS_SAMPLE_RATE
  ) {
    throw new Error(
      `invalid_sample_rate:${sampleRate} (must be an integer ${MIN_ANALYSIS_SAMPLE_RATE}..${ANALYSIS_SAMPLE_RATE})`,
    );
  }
  return sampleRate;
}

/**
 * PCM byte ceiling for one decode at `sampleRate`: the decode cap in seconds of mono f32 at
 * that rate, plus the same one-pipe-read margin as {@link ANALYSIS_MAX_PCM_BYTES}. Scales with
 * the effective rate so a lower-rate probe is bounded by its own output, not the 44.1 kHz one.
 */
export function maxPcmBytesForRate(sampleRate: number): number {
  return ANALYSIS_MAX_SECONDS * analysisSampleRate(sampleRate) * 4 + 1_048_576;
}

/**
 * Demuxer per extension, from the containers `detect.ts` accepts (SECURITY §6.4/§6.5), used
 * only when the caller supplies no detection of its own. The extension is the one the import
 * validated against the file's magic, so ffmpeg never gets to pick a demuxer from the bytes
 * alone. An extension outside this table — and a container/codec pair detection never writes —
 * refuses to spawn instead of letting ffmpeg sniff the file.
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
  /** `config.ffmpegPath`; `ffmpeg` when empty. */
  binary?: string;
  /** `tracks.container` from our own detection (SECURITY §6.5); preferred demuxer source. */
  container?: string;
  /** `tracks.codec` from our own detection (SECURITY §6.5); names the `.aac` demuxer. */
  codec?: string;
  /** Test seam; production uses {@link ANALYSIS_DECODE_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** Test seam; production uses {@link ANALYSIS_MAX_PCM_BYTES}. */
  maxPcmBytes?: number;
  /** Alias test seam for {@link DecodeOptions.maxPcmBytes}. */
  maxBytes?: number;
  /**
   * Output sample rate in Hz; production always uses {@link ANALYSIS_SAMPLE_RATE} (44 100).
   * Exists so `scripts/bench-analysis.ts --sample-rate` can re-run the rejected 22 050 Hz
   * probe (ADR-0012 amendment) through the same spawn instead of an ad-hoc ffmpeg call.
   */
  sampleRate?: number;
}

/**
 * The demuxer for one decode, from our own detection only: the tracked container/codec pair
 * (`analysisInputFormat()`, `@berrydisco/fs`) when the caller supplies it — the production
 * path through `analyzeTrack` — otherwise the validated extension table above. `null` means
 * detection never writes such a pair/extension, and the caller refuses to spawn.
 */
function resolveDemuxer(filePath: string, container?: string, codec?: string): string | null {
  if (container !== undefined || codec !== undefined) {
    return analysisInputFormat(container ?? '', codec ?? '');
  }
  return DECODE_DEMUXERS[extname(filePath).slice(1).toLowerCase()] ?? null;
}

/**
 * `ffmpeg` argv for analysis, built only from our own detection (SECURITY §6.5): a fixed prefix,
 * the demuxer the tracked container names, an absolute source, the analysis format and the pipe.
 * The source starts with `/` from `resolveLibraryPath()`, so it cannot be read as an option.
 * A pair detection never writes refuses to spawn instead of letting ffmpeg sniff the file.
 */
export function decodeArgs(
  filePath: string,
  container: string,
  codec: string,
  sampleRate: number = ANALYSIS_SAMPLE_RATE,
): string[] {
  const demuxer = analysisInputFormat(container, codec);
  if (!demuxer) throw new Error(`no_analysis_demuxer:${container}:${codec}`);
  return buildArgs(filePath, demuxer, analysisSampleRate(sampleRate));
}

function buildArgs(filePath: string, demuxer: string, sampleRate: number = ANALYSIS_SAMPLE_RATE): string[] {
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
    String(sampleRate),
    '-t',
    String(ANALYSIS_MAX_SECONDS),
    '-threads',
    '1',
    '-f',
    'f32le',
    '-',
  ];
}

/**
 * Decodes `filePath` to mono Float32 PCM. The binary comes from the validated config
 * (`config.ffmpegPath`, set via `FFMPEG_PATH`) threaded in by the caller — never from a
 * process-wide env var here, so there is one knob and the operator cannot set two. It may be
 * passed either as the second argument (the security audit's shape) or as
 * {@link DecodeOptions.binary} alongside the track's container/codec (the worker hardening's
 * shape, used by `analyzeTrack`).
 *
 * Error messages name the file's basename, never its absolute path: the caller already knows
 * the track id, and `analyzeTrack` persists the message in `track_features.error` and logs it
 * (SECURITY invariant 3, the "no library paths in logs" rule).
 */
export async function decodeToPcm(
  filePath: string,
  ffmpegBinaryOrOptions?: string | DecodeOptions,
  maybeOptions: DecodeOptions = {},
): Promise<Float32Array> {
  const options: DecodeOptions =
    typeof ffmpegBinaryOrOptions === 'string'
      ? { ...maybeOptions, binary: maybeOptions.binary ?? ffmpegBinaryOrOptions }
      : (ffmpegBinaryOrOptions ?? {});
  const binary = options.binary || 'ffmpeg';
  const timeoutMs = options.timeoutMs ?? ANALYSIS_DECODE_TIMEOUT_MS;
  const sampleRate = analysisSampleRate(options.sampleRate ?? ANALYSIS_SAMPLE_RATE);
  const maxPcmBytes =
    options.maxPcmBytes ?? options.maxBytes ?? maxPcmBytesForRate(sampleRate);
  const demuxer = resolveDemuxer(filePath, options.container, options.codec);
  if (!demuxer) {
    throw new Error(
      `no_analysis_demuxer:${basename(filePath)}:${options.container ?? ''}:${options.codec ?? ''}`,
    );
  }
  const args = buildArgs(filePath, demuxer, sampleRate);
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
      if (settled) return;
      total += chunk.length;
      if (total > maxPcmBytes) {
        // `-t` should have bounded the output; a demuxer that ignores it is stopped here so the
        // buffer cannot pass the ceiling the analysis budget was argued from.
        child.kill('SIGKILL');
        finish(
          new Error(
            `decode_output_limit: ffmpeg exceeded the ${maxPcmBytes}-byte PCM ceiling on ${basename(filePath)}; decode aborted`,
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
      finish(new Error(`ffmpeg could not be started (${basename(binary)}): ${code}`));
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      if (code === null) {
        finish(
          new Error(
            `decode_timeout: ffmpeg decode of ${basename(filePath)} timed out after ${timeoutMs} ms (${signal ?? 'killed'})`,
          ),
        );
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

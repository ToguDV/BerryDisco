/**
 * `media.derivative`: produce one cached transcode for a track (ADR-0021).
 *
 * The job is idempotent by construction. The target path is content-addressed
 * (`derived/transcode/{sha256}/{profile}.{ext}`), so running it twice is a cache hit, and a
 * missing derivative means the stream keeps serving the original (AC-21 stays intact until the
 * derivative exists). ffmpeg is a child process on purpose: an encode that hangs must not take
 * the worker event loop with it. `MEDIA_THREADS` caps this encode's threads and the import
 * validation/repair ffmpeg spawns alike; the derivative consumer stays at one job at a time
 * while up to four imports can decode/repair concurrently (ADR-0025).
 */
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  derivativeProfileByName,
  derivativeProfileFor,
  derivativeRelativePath,
  derivativeSize,
  resolveLibraryPath,
  touchDerivative,
  transcodeInputFormat,
  type DerivativeProfile,
} from '@berrydisco/fs';
import { QUEUES, uuidv7 } from '@berrydisco/db';
import type { WorkerContext } from './import.js';
import { DERIVATIVE_TEMP_PREFIX, evictTranscodeCache } from './transcode-cache.js';

/** SECURITY §6.5: a stuck encoder is a failed job, not a wedged worker. */
export const TRANSCODE_TIMEOUT_MS = 120_000;

export type FfmpegRunner = (args: string[]) => Promise<void>;

export interface TranscodeDependencies {
  /** Injected by tests to count invocations without spawning; production passes nothing. */
  runFfmpeg?: FfmpegRunner;
  now?: () => number;
}

export interface DerivativeJobData {
  trackId: string;
  /** Profile name; omitted means "whatever `derivativeProfileFor(codec)` says". */
  profile?: string;
}

export interface DerivativeOutcome {
  status: 'produced' | 'cached' | 'skipped';
  profile: string | null;
  /** Cache-relative path, e.g. `transcode/<sha256>/aac-160.m4a`. */
  relativePath: string | null;
  bytes: number;
  evicted: number;
  reason?: 'track_missing' | 'codec_not_transcodable' | 'profile_unknown';
}

/**
 * `ffmpeg` argv, built only from our own detection (SECURITY §6.5):
 * fixed prefix, input demuxer, absolute source, profile args, a duration cap and the muxer.
 * `-protocol_whitelist file` removes http/tcp/concat so a crafted container cannot make ffmpeg
 * open a URL; the source starts with `/` from `resolveLibraryPath()` so it cannot be read as an
 * option.
 */
export function ffmpegArgs(
  source: string,
  target: string,
  profile: DerivativeProfile,
  options: { threads: number; inputFormat: string; maxDurationSec: number },
): string[] {
  return [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-protocol_whitelist',
    'file',
    '-f',
    options.inputFormat,
    '-i',
    source,
    ...profile.codecArgs,
    '-t',
    String(Math.max(1, Math.trunc(options.maxDurationSec))),
    '-threads',
    String(Math.max(1, Math.trunc(options.threads))),
    '-f',
    profile.muxer,
    target,
  ];
}

/**
 * Spawns the configured binary under the invocation contract in SECURITY §6.5: no shell, a
 * minimal environment, a private cwd, SIGKILL on timeout, and stderr captured (truncated) so a
 * failed job names the reason instead of "exit 1".
 */
export function createFfmpegRunner(options: {
  binary: string;
  timeoutMs?: number;
}): FfmpegRunner {
  return (args) =>
    new Promise<void>((resolve, reject) => {
      const timeoutMs = options.timeoutMs ?? TRANSCODE_TIMEOUT_MS;
      const child = spawn(options.binary, args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin' },
        cwd: tmpdir(),
      });
      let stderr = '';
      let settled = false;
      // ffmpeg echoes the absolute input path in its own errors; a job log must not carry it
      // (SECURITY invariant 3). The source is the operand after `-i`, which `ffmpegArgs` fixes.
      const sourceIndex = args.indexOf('-i');
      const sourcePath = sourceIndex === -1 ? null : args[sourceIndex + 1] ?? null;
      const redact = (text: string): string =>
        sourcePath ? text.split(sourcePath).join(basename(sourcePath)) : text;
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve();
      };
      // ffmpeg writes nothing to stdout at `-loglevel error`; draining the pipe keeps a full
      // buffer from blocking the child if a build ever does.
      child.stdout?.resume();
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-2048);
      });
      child.once('error', (error) => finish(error));
      child.once('close', (code, signal) => {
        if (code === 0) {
          finish();
          return;
        }
        if (code === null) {
          finish(new Error(`transcode_timeout after ${timeoutMs} ms (${signal ?? 'killed'})`));
          return;
        }
        const tail = redact(stderr).trim().split('\n').slice(-3).join(' | ');
        finish(new Error(`ffmpeg_exit_${String(code)}${tail ? `: ${tail}` : ''}`));
      });
    });
}

/**
 * Enqueue the derivative a track needs, if any. Called after a successful import/scan and from the
 * stream route when a play finds no derivative. Never throws: a failed enqueue must not fail an
 * import that already committed its row.
 */
export async function enqueueDerivative(
  ctx: WorkerContext,
  trackId: string,
  codec: string,
): Promise<boolean> {
  const profile = derivativeProfileFor(codec);
  if (!profile || !ctx.config.TRANSCODE_ENABLED || !ctx.enqueue) return false;
  try {
    await ctx.enqueue(QUEUES.mediaDerivative, { trackId, profile: profile.name });
    return true;
  } catch (error) {
    ctx.logger.warn({ err: error, trackId }, 'could not enqueue media.derivative');
    return false;
  }
}

export async function runDerivativeJob(
  ctx: WorkerContext,
  data: DerivativeJobData,
  deps: TranscodeDependencies = {},
): Promise<DerivativeOutcome> {
  const skipped = (
    reason: NonNullable<DerivativeOutcome['reason']>,
    profile: string | null = null,
  ): DerivativeOutcome => {
    ctx.logger.info({ trackId: data.trackId, profile, reason }, 'media.derivative skipped');
    return { status: 'skipped', profile, relativePath: null, bytes: 0, evicted: 0, reason };
  };

  const rows = await ctx.sql<{ id: string; sha256: string; file_path: string; codec: string }[]>`
    SELECT id, sha256, file_path, codec FROM tracks WHERE id = ${data.trackId}
  `;
  const track = rows[0];
  if (!track) return skipped('track_missing');

  const profileOutcome = data.profile
    ? derivativeProfileByName(data.profile)
    : derivativeProfileFor(track.codec);
  if (!profileOutcome) {
    return skipped(data.profile ? 'profile_unknown' : 'codec_not_transcodable', data.profile ?? null);
  }
  const profile = profileOutcome;

  const relativePath = derivativeRelativePath(track.sha256, profile);
  const target = join(ctx.derivedRoot, ...relativePath.split('/'));

  const cachedBytes = await derivativeSize(target);
  if (cachedBytes !== null) {
    await touchDerivative(target);
    const sweep = await evictTranscodeCache(ctx.derivedRoot, ctx.config.transcodeCacheMaxBytes, {
      now: deps.now?.(),
    });
    ctx.logger.info(
      { trackId: track.id, profile: profile.name, bytes: cachedBytes, evicted: sweep.evicted },
      'media.derivative cache hit',
    );
    return {
      status: 'cached',
      profile: profile.name,
      relativePath,
      bytes: cachedBytes,
      evicted: sweep.evicted,
    };
  }

  const source = await resolveLibraryPath(ctx.libraryRoot, track.file_path);
  const inputFormat = transcodeInputFormat(track.codec);
  if (!inputFormat) return skipped('codec_not_transcodable', profile.name);
  const runFfmpeg =
    deps.runFfmpeg ??
    createFfmpegRunner({ binary: ctx.config.ffmpegPath, timeoutMs: TRANSCODE_TIMEOUT_MS });

  await mkdir(dirname(target), { recursive: true });
  // Same directory as the target, so `rename` is atomic on the data volume and a half-written
  // derivative never becomes visible under the real name. ffmpeg never writes into `library/`.
  const temporary = join(dirname(target), `${DERIVATIVE_TEMP_PREFIX}${uuidv7()}`);
  try {
    await runFfmpeg(
      ffmpegArgs(source, temporary, profile, {
        threads: ctx.config.MEDIA_THREADS,
        inputFormat,
        maxDurationSec: ctx.config.maxTrackDurationSec,
      }),
    );
    const produced = await stat(temporary);
    if (produced.size === 0) throw new Error('transcode_empty_output');
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }

  const bytes = (await stat(target)).size;
  const sweep = await evictTranscodeCache(ctx.derivedRoot, ctx.config.transcodeCacheMaxBytes, {
    now: deps.now?.(),
  });
  ctx.logger.info(
    {
      trackId: track.id,
      profile: profile.name,
      relativePath,
      bytes,
      evicted: sweep.evicted,
      freedBytes: sweep.freedBytes,
    },
    'media.derivative produced',
  );
  return { status: 'produced', profile: profile.name, relativePath, bytes, evicted: sweep.evicted };
}

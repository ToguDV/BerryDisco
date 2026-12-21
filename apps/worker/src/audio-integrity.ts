/**
 * Upload audio integrity validation and silent FLAC repair (ADR-0025).
 *
 * Every assembled upload is decoded once with `ffmpeg` before it is indexed. A file that fails
 * the check is damage, never a silent rewrite of an existing library file: only uploads pass
 * through here. The one repair is a lossless FLAC re-encode, and its output is validated with
 * the same decode check before the import may index it.
 *
 * The spawn follows SECURITY §6.5 with no exceptions: no shell, a minimal environment (the
 * worker's own env carries `JWT_SECRET` and `DATABASE_URL`), a private cwd, the fixed prefix
 * with `-protocol_whitelist file` and a demuxer from our own detection, `-threads MEDIA_THREADS`
 * on decoder and encoder, `-t MAX_TRACK_DURATION_SEC`, a SIGKILL wall clock, and a drained,
 * capped stderr. Infrastructure failures — an unavailable binary, a timeout, an external signal
 * kill, or a repair write/recheck that fails with ENOSPC/EACCES/EIO — are
 * `IntegrityUnavailableError`, never `DamagedFileError`, so the job retries as `import_failed`.
 * Only an actual input decode/encode failure is file damage.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { analysisInputFormat, sha256File, UnsupportedCodecError } from '@berrydisco/fs';

/** SECURITY §6.5: a stuck decoder is a failed job, not a wedged worker. */
export const INTEGRITY_TIMEOUT_MS = 120_000;

/** Last bytes of ffmpeg stderr kept in memory: enough for the failing line, bounded for hostile output. */
export const INTEGRITY_STDERR_CAP = 4_096;

/** Validation failed for bytes that cannot be repaired (or are not repairable FLAC). */
export class DamagedFileError extends Error {
  constructor(readonly detail: string) {
    super(detail ? `damaged_audio: ${detail}` : 'damaged_audio');
    this.name = 'DamagedFileError';
  }
}

/** The `ffmpeg` binary could not be started: an infrastructure error, never file damage. */
export class IntegrityUnavailableError extends Error {
  constructor(
    readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'IntegrityUnavailableError';
  }
}

export interface FfmpegRunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  timedOut: boolean;
}

/**
 * Hardened spawn seam. Production uses {@link runFfmpegHardened}; tests inject a fake runner to
 * simulate decode/repair outcomes without spawning a process.
 */
export type FfmpegRunner = (
  binary: string,
  args: readonly string[],
  timeoutMs: number,
) => Promise<FfmpegRunResult>;

/**
 * Closed fallback table for the allowed import containers when `analysisInputFormat()` does not
 * cover the pair. Keys are our own detected container/codec pairs, never filename extensions or
 * raw bytes; a pair outside the table refuses to spawn instead of letting ffmpeg sniff the file.
 */
const IMPORT_DEMUXERS: Readonly<Record<string, string>> = {
  'flac:flac': 'flac',
  'mp3:mp3': 'mp3',
  'mp4:aac': 'mov',
  'mp4:alac': 'mov',
  'm4a:aac': 'mov',
  'm4a:alac': 'mov',
  'aac:aac': 'aac',
  'unknown:aac': 'aac',
  'ogg:vorbis': 'ogg',
  'ogg:opus': 'ogg',
  'ogg:flac': 'ogg',
  'wav:pcm': 'wav',
  'wav:wav': 'wav',
  'aiff:aiff': 'aiff',
  'aiff:pcm': 'aiff',
  'wma:wma': 'asf',
  'ape:ape': 'ape',
  'dsf:dsd': 'dsf',
};

/**
 * Demuxer for one validation pass, from our own detection only: the shared
 * `analysisInputFormat()` mapping first (SECURITY §6.5), then the closed local table above.
 * `null` means detection wrote no such pair and the caller refuses to spawn.
 */
export function integrityDemuxer(container: string, codec: string): string | null {
  const detected = analysisInputFormat(container, codec);
  if (detected) return detected;
  return IMPORT_DEMUXERS[`${container}:${codec}`] ?? null;
}

/** Only a detected FLAC container/codec is eligible for the lossless repair path. */
export function repairEligible(container: string, codec: string): boolean {
  return container === 'flac' && codec === 'flac';
}

export interface IntegrityCaps {
  /** `config.MEDIA_THREADS`; caps decoder and encoder threads (SECURITY §6.5). */
  threads: number;
  /** `config.maxTrackDurationSec`; `-t` duration cap on validation and repair (SECURITY §6.5). */
  maxDurationSec: number;
}

function positiveInt(value: number, fallback: number): string {
  if (!Number.isFinite(value)) return String(fallback);
  return String(Math.max(1, Math.trunc(value)));
}

/**
 * `ffmpeg` argv for the decode validation (ADR-0025, SECURITY §6.5): fixed prefix, `-xerror` so
 * a decoder error fails the exit status, the demuxer from our own detection, the decoder
 * `-threads`/`-t` caps before `-i`, the absolute source, the first audio stream and the null
 * muxer. Writes no output file.
 */
export function validationArgs(
  sourcePath: string,
  demuxer: string,
  caps: IntegrityCaps,
): string[] {
  const threads = positiveInt(caps.threads, 1);
  const maxDurationSec = positiveInt(caps.maxDurationSec, 14_400);
  return [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-xerror',
    '-protocol_whitelist',
    'file',
    '-f',
    demuxer,
    '-threads',
    threads,
    '-t',
    maxDurationSec,
    '-i',
    sourcePath,
    '-map',
    '0:a:0',
    '-f',
    'null',
    '-',
  ];
}

/**
 * `ffmpeg` argv for the lossless FLAC repair (ADR-0025, SECURITY §6.5): all streams and
 * metadata are kept (`-map 0 -map_metadata 0 -c:v copy`), decoder `-threads`/`-t` cap the read
 * before `-i`, the audio is re-encoded to FLAC with the same thread cap, and the output is the
 * fresh temp path beside the source.
 */
export function repairArgs(
  sourcePath: string,
  outputPath: string,
  caps: IntegrityCaps,
): string[] {
  const threads = positiveInt(caps.threads, 1);
  const maxDurationSec = positiveInt(caps.maxDurationSec, 14_400);
  return [
    '-y',
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-protocol_whitelist',
    'file',
    '-f',
    'flac',
    '-threads',
    threads,
    '-t',
    maxDurationSec,
    '-i',
    sourcePath,
    '-map',
    '0',
    '-map_metadata',
    '0',
    '-c:a',
    'flac',
    '-threads',
    threads,
    '-c:v',
    'copy',
    '-f',
    'flac',
    outputPath,
  ];
}

/** Fresh temporary output path beside the source; never inside `data/library`. */
export function repairTempPath(sourcePath: string, token: string = randomUUID()): string {
  return join(dirname(sourcePath), `.repaired-${token}.flac`);
}

/** A clean validation exits 0 without a signal/timeout and wrote no decoder error to stderr. */
export function isCleanDecode(
  result: Pick<FfmpegRunResult, 'code' | 'signal' | 'timedOut' | 'stderr'>,
): boolean {
  return (
    result.code === 0 &&
    result.signal === null &&
    !result.timedOut &&
    result.stderr.trim().length === 0
  );
}

/**
 * A repair encode succeeded if it exited 0 without a signal/timeout. Its stderr may still carry
 * decoder errors from the corrupt input; the repaired output is the judge, through a second
 * validation pass.
 */
export function isCleanRepairEncode(
  result: Pick<FfmpegRunResult, 'code' | 'signal' | 'timedOut'>,
): boolean {
  return result.code === 0 && result.signal === null && !result.timedOut;
}

/**
 * Spawns ffmpeg under the SECURITY §6.5 contract. Spawn errors (`ENOENT`, `EACCES`, ...) reject
 * with {@link IntegrityUnavailableError}. A hung child is killed by our own timer and resolves
 * with `code: null`, `signal: 'SIGKILL'` and `timedOut: true`; an external SIGKILL/OOM kill
 * resolves the same way with `timedOut: false`, so the caller can refuse to repair after either
 * kind of infrastructure kill.
 */
export function runFfmpegHardened(
  binary: string,
  args: readonly string[],
  timeoutMs: number = INTEGRITY_TIMEOUT_MS,
): Promise<FfmpegRunResult> {
  return new Promise<FfmpegRunResult>((resolvePromise, reject) => {
    const started = ((): ReturnType<typeof spawn> | null => {
      try {
        return spawn(binary, [...args], {
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin' },
          cwd: tmpdir(),
        });
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? 'spawn_error';
        reject(
          new IntegrityUnavailableError(
            code,
            `ffmpeg could not be started (${basename(binary)}): ${code}`,
            { cause: error },
          ),
        );
        return null;
      }
    })();
    if (!started) return;
    const child = started;
    let stderr = '';
    let settled = false;
    let timedOut = false;
    // Own wall-clock timer rather than spawn's `timeout`: only this flag distinguishes our kill
    // from an external SIGKILL/OOM (still infrastructure, never a file-damage verdict).
    const delay = Number.isFinite(timeoutMs)
      ? Math.max(1, Math.trunc(timeoutMs))
      : INTEGRITY_TIMEOUT_MS;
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
    // ffmpeg writes nothing to stdout at `-loglevel error`; draining the pipes keeps a full
    // buffer from blocking the child while stderr is capped below.
    child.stdout?.resume();
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-INTEGRITY_STDERR_CAP);
    });
    child.once('error', (error: Error) => {
      const code = (error as NodeJS.ErrnoException).code ?? 'spawn_error';
      finish(() =>
        reject(
          new IntegrityUnavailableError(
            code,
            `ffmpeg could not be started (${basename(binary)}): ${code}`,
            { cause: error },
          ),
        ),
      );
    });
    child.once('close', (code, signal) => {
      finish(() => resolvePromise({ code, signal, stderr, timedOut }));
    });
  });
}

const INFRASTRUCTURE_STDERR: ReadonlyArray<{ code: string; pattern: RegExp }> = [
  { code: 'ENOSPC', pattern: /no space left on device|\bENOSPC\b/i },
  { code: 'EACCES', pattern: /permission denied|\bEACCES\b/i },
  { code: 'EROFS', pattern: /read-only file system|\bEROFS\b/i },
  { code: 'EIO', pattern: /input\/output error|\bEIO\b/i },
  { code: 'ENOMEM', pattern: /cannot allocate memory|\bENOMEM\b/i },
  { code: 'EMFILE', pattern: /too many open files|\bEMFILE\b/i },
];

function infrastructureCodeFromStderr(stderr: string): string | null {
  for (const entry of INFRASTRUCTURE_STDERR) {
    if (entry.pattern.test(stderr)) return entry.code;
  }
  return null;
}

function summarizeFailure(
  result: FfmpegRunResult,
  paths: readonly string[],
  phase = 'validation',
): string {
  if (result.timedOut) return `ffmpeg timed out during ${phase}`;
  let text = result.stderr;
  // ffmpeg echoes the absolute input path in its own errors; the job log must not carry it
  // (SECURITY invariant 3).
  for (const path of paths) text = text.split(path).join(basename(path));
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean) return clean.slice(-300);
  if (result.code === null) {
    return `ffmpeg killed during ${phase} (${result.signal ?? 'unknown signal'})`;
  }
  return `ffmpeg exited ${result.code} during ${phase}`;
}

/**
 * Timeouts, signal kills and filesystem-caused ffmpeg stderr are infrastructure failures, never
 * evidence that the input bytes are damaged. Returns `null` for an actual decode/encode failure.
 */
function infrastructureFailure(
  result: FfmpegRunResult,
  phase: string,
  paths: readonly string[],
): IntegrityUnavailableError | null {
  if (result.timedOut) {
    return new IntegrityUnavailableError(
      'ETIMEDOUT',
      summarizeFailure(result, paths, phase),
    );
  }
  if (result.code === null || result.signal !== null) {
    return new IntegrityUnavailableError(
      result.signal ?? 'ESIGNAL',
      `ffmpeg was killed during ${phase} (${result.signal ?? 'unknown signal'})`,
    );
  }
  const code = infrastructureCodeFromStderr(result.stderr);
  if (code) {
    return new IntegrityUnavailableError(
      code,
      `ffmpeg ${phase} failed because of an infrastructure error (${code}): ${summarizeFailure(
        result,
        paths,
        phase,
      )}`,
    );
  }
  return null;
}

function fileSystemFailure(
  operation: string,
  path: string,
  error: unknown,
): IntegrityUnavailableError {
  const code = (error as NodeJS.ErrnoException).code ?? 'EIO';
  return new IntegrityUnavailableError(
    code,
    `could not ${operation} ${basename(path)} (${code})`,
    { cause: error },
  );
}

async function sha256OrFailure(path: string, operation = 'hash'): Promise<string> {
  try {
    return await sha256File(path);
  } catch (error) {
    throw fileSystemFailure(operation, path, error);
  }
}

async function sizeOrFailure(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    throw fileSystemFailure('inspect', path, error);
  }
}

export interface EnsureImportableAudioInput {
  /** Staged upload path; resolved to an absolute path before ffmpeg sees it. */
  source: string;
  /** Container from our own detection (`detectAudio()`), never the file extension. */
  container: string;
  /** Codec from our own detection (`detectAudio()`). */
  codec: string;
  /** `config.ffmpegPath`; `ffmpeg` when empty. */
  binary?: string;
  /** `config.MEDIA_THREADS`; caps decoder and encoder threads in both ffmpeg passes. */
  threads: number;
  /** `config.maxTrackDurationSec`; `-t` cap on validation and repair. */
  maxDurationSec: number;
  timeoutMs?: number;
  /** Digest of `source` from assembly; echoed on the healthy result without rehashing. */
  sha256?: string;
  /** Size of `source` from assembly; echoed on the healthy result without restating. */
  size?: number;
  /** Test seam; production uses {@link runFfmpegHardened}. */
  runFfmpeg?: FfmpegRunner;
}

export interface ImportableAudio {
  repaired: boolean;
  /** The bytes to index: the source when healthy, the validated repaired file when repaired. */
  path: string;
  sha256: string;
  size: number;
}

/**
 * Validates an assembled upload and, when it is damaged FLAC, tries the lossless repair.
 *
 * Healthy files are returned untouched (same path, sha256, size). Damaged non-FLAC files throw
 * {@link DamagedFileError} without any re-encode. A failed or post-repair-invalid FLAC repair
 * deletes its temporary output and throws {@link DamagedFileError}. Timeouts, signal kills,
 * spawn failures and filesystem failures during repair or recheck throw
 * {@link IntegrityUnavailableError} and never trigger a repair after an infrastructure-killed
 * validation; the caller maps that to retryable `import_failed`.
 */
export async function ensureImportableAudio(
  input: EnsureImportableAudioInput,
): Promise<ImportableAudio> {
  const source = resolve(input.source);
  const binary = input.binary?.trim() || 'ffmpeg';
  const timeoutMs = input.timeoutMs ?? INTEGRITY_TIMEOUT_MS;
  const caps: IntegrityCaps = {
    threads: input.threads,
    maxDurationSec: input.maxDurationSec,
  };
  const run = input.runFfmpeg ?? runFfmpegHardened;
  const demuxer = integrityDemuxer(input.container, input.codec);
  if (!demuxer) {
    throw new UnsupportedCodecError(
      input.codec || 'unknown',
      '',
      `upload container/codec ${input.container}/${input.codec} cannot be validated`,
    );
  }

  const validation = await run(binary, validationArgs(source, demuxer, caps), timeoutMs);
  if (isCleanDecode(validation)) {
    const sha256 = input.sha256 ?? (await sha256OrFailure(source));
    const size = input.size ?? (await sizeOrFailure(source));
    return { repaired: false, path: source, sha256, size };
  }

  const validationInfra = infrastructureFailure(validation, 'validation', [source]);
  if (validationInfra) throw validationInfra;

  if (!repairEligible(input.container, input.codec)) {
    throw new DamagedFileError(
      `validation failed for ${basename(source)} (${summarizeFailure(validation, [source])})`,
    );
  }

  const output = repairTempPath(source);
  const repairedDemuxer = integrityDemuxer('flac', 'flac') ?? demuxer;
  try {
    const encoded = await run(binary, repairArgs(source, output, caps), timeoutMs);
    const encodedInfra = infrastructureFailure(encoded, 'FLAC repair', [source, output]);
    if (encodedInfra) throw encodedInfra;
    if (!isCleanRepairEncode(encoded)) {
      throw new DamagedFileError(
        `FLAC repair failed for ${basename(source)} (${summarizeFailure(encoded, [source, output], 'FLAC repair')})`,
      );
    }
    let info: Awaited<ReturnType<typeof stat>>;
    try {
      info = await stat(output);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new DamagedFileError(`FLAC repair produced no output for ${basename(source)}`);
      }
      throw fileSystemFailure('inspect repaired FLAC output', output, error);
    }
    if (!info.isFile() || info.size === 0) {
      throw new DamagedFileError(`FLAC repair produced no output for ${basename(source)}`);
    }
    const recheck = await run(binary, validationArgs(output, repairedDemuxer, caps), timeoutMs);
    const recheckInfra = infrastructureFailure(recheck, 'repaired-FLAC validation', [output]);
    if (recheckInfra) throw recheckInfra;
    if (!isCleanDecode(recheck)) {
      throw new DamagedFileError(
        `repaired FLAC failed validation for ${basename(source)} (${summarizeFailure(recheck, [output], 'repaired-FLAC validation')})`,
      );
    }
    return {
      repaired: true,
      path: output,
      sha256: await sha256OrFailure(output, 'hash repaired FLAC output'),
      size: info.size,
    };
  } catch (error) {
    await rm(output, { force: true }).catch(() => undefined);
    throw error;
  }
}

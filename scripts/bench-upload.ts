/**
 * Measures what the desktop upload queue costs in the main process, with no server and no Electron:
 * the public snapshot the renderer receives, the persisted queue on disk, and the directory walk
 * that turns a picked folder into a file list.
 *
 * Pure Node: no Postgres, no Electron, no Playwright, no fixture audio, no network. Every number
 * below is CPU, structured-clone or syscall time on the machine that runs it, so compare two runs on
 * the same machine and the same Node version, not two machines.
 *
 * What is measured, per size in `ROWS` (100, 500, 2000):
 *
 *   list        `UploadEngine.list()` — the array that crosses `upload:list` and every
 *               `upload:changed` event. `list ms` is the median of `ITERATIONS` calls; `list B` is
 *               the UTF-8 size of `JSON.stringify(snapshot)`, i.e. what one IPC hop carries.
 *   json        `JSON.stringify` of that snapshot on its own, timed. Both the IPC and the
 *               persistence format pay it.
 *   clone       `structuredClone` round-trip of that snapshot, which is what an IPC hop costs: V8
 *               serialises, hands the bytes to the other context and deserialises.
 *   persist     `UploadEngine.persistNow()` — serialise the queue and write it, including the
 *               `rename`. Median of `PERSIST_ITERATIONS` calls, bytes on disk after the write, and
 *               the bytes that are the run-encoded `chunkRanges` (the only part an encoding change
 *               touches). The input file is `uploads.json` v1 (one number per acknowledged chunk,
 *               still read by `readPersistedRows`); the engine upgrades it to v2 (`chunkRanges`) on
 *               its first write, so `dense B` and `disk B` are two real files and their difference
 *               is the compression the compact chunk representation actually bought.
 *   walk        `collectAudioFiles()` from `selection.ts`, the function every desktop path into the
 *               queue goes through, over a synthetic tree in `os.tmpdir()`: directories, files per
 *               directory and the extension mix are in `TREE`. Empty files, so this is the stat and
 *               readdir cost, never I/O throughput. `stat`/`readdir` syscall counts come from
 *               `strace -c` when it is installed (Linux only) and are a delta against an identical
 *               child run that skips the walk, so process startup does not inflate them.
 *
 * The engine is the real one (`apps/desktop/src/main/upload-engine.ts`) driving its real code path:
 * rows are typed as its exported `StoredUpload`, written in the persistence format into a temp
 * directory, `init()` loads and normalises them, `list()` produces the snapshot, `persistNow()`
 * writes them back. Its `ApiClient` and `SessionManager` are never touched on those paths, so they
 * are empty stand-ins. `list()` memoises one snapshot object per row per revision, so `list ms` is
 * the array plus the cache lookups — the per-row object build is not paid again on an unchanged
 * queue — while `list B` and `clone ms` are what one unchanged snapshot still costs on the wire.
 *
 * Run it:
 *
 *   pnpm bench:upload
 *
 * Writes only under `os.tmpdir()` (one directory per size, removed at the end) and exits non-zero on
 * a thrown error, so it can gate a regression. The table is fixed-width and the last line is one
 * JSON object of the same data, so two runs can be diffed line by line.
 */
import { spawn } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { UploadRow } from '@berrydisco/contracts';
import type { ApiClient } from '../apps/desktop/src/main/api-client.js';
import type { SessionManager } from '../apps/desktop/src/main/session-manager.js';
import {
  UploadEngine,
  type PathWithSize,
  type StoredUpload,
} from '../apps/desktop/src/main/upload-engine.js';
import { collectAudioFiles, type AudioSelection } from '../apps/desktop/src/main/selection.js';
import { DEFAULT_ALLOWED_CODECS, audioExtensions } from '../apps/desktop/src/shared/codecs.js';

const ROWS = [100, 500, 2000];
const ITERATIONS = 15;
const PERSIST_ITERATIONS = 7;

/** `CHUNK_FALLBACK` in `upload-engine.ts`: the chunk size the engine uses when the server sends none. */
const CHUNK_BYTES = 8_388_608;
/** Most files are one album track; a few are a 2 GiB side, which is 256 chunks at `CHUNK_BYTES`. */
const TYPICAL_CHUNKS = 6;
const BIG_CHUNKS = 256;
const BIG_EVERY = 40;
/** Rows carrying a `Retry-After` pause, so `publicRow` has a non-null `retryAfterMs` in the mix. */
const PAUSED_EVERY = 60;

const TREE = { artists: 90, tracksPerArtist: 20, unsupported: 10, hiddenDirs: 1, hiddenFiles: 5 };

const AUDIO_EXTENSIONS = ['flac', 'mp3', 'm4a', 'ogg', 'wav', 'aiff', 'opus', 'aac'];

/**
 * `uploads.json` v1, the dense format a downgrade writes: one number per acknowledged chunk. It is
 * still read by `readPersistedRows()`, so this is the pre-compaction baseline the engine upgrades to
 * v2 on its first write. Written here with the exported `StoredUpload`, so no field is restated.
 */
interface PersistedQueueV1 {
  version: 1;
  rows: StoredUpload[];
}

/** `uploads.json` v2, what `writeQueueFile()` actually writes: acknowledged chunks as runs. */
interface PersistedRowV2 extends Omit<StoredUpload, 'receivedChunks'> {
  chunkRanges: ReadonlyArray<readonly [number, number]>;
}

interface PersistedQueueV2 {
  version: 2;
  rows: PersistedRowV2[];
}

/** Deterministic PRNG, so two runs on the same code produce byte-identical rows. */
function xorshift(seed: number): () => number {
  let state = seed || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

const GENRES = ['Ambient', 'Dub', 'Funk', 'Jazz', 'Post Rock', 'Soul', 'Techno', 'Trip Hop'];
const WORDS = ['Blue', 'Drift', 'Echo', 'Glass', 'Harbour', 'Iron', 'Juniper', 'Low', 'North', 'Paper'];

function hex(value: number): string {
  return value.toString(16).padStart(2, '0');
}

function fakeSha(seed: number): string {
  let out = '';
  for (let i = 0; i < 8; i += 1) out += hex((seed * (i + 7) * 31) % 256);
  return out.repeat(4).slice(0, 64);
}

function uuid(seed: number): string {
  const base = `0194d3f2-${hex((seed >> 16) & 0xff)}${hex((seed >> 8) & 0xff)}-7000-8000-`;
  return `${base}${seed.toString(16).padStart(12, '0').slice(-12)}`;
}

/** One synthetic row: same shape the queue persists, with a realistic path and a status mix. */
function makeRow(index: number, random: () => number): StoredUpload {
  const artist = 1 + (index % 90);
  const album = 1 + (index % 12);
  const genre = GENRES[index % GENRES.length]!;
  const title = `${WORDS[index % WORDS.length]} ${WORDS[(index * 7) % WORDS.length]}`;
  const extension = AUDIO_EXTENSIONS[index % AUDIO_EXTENSIONS.length]!;
  const big = index % BIG_EVERY === 0;
  const chunks = big ? BIG_CHUNKS : TYPICAL_CHUNKS;
  const sizeBytes = chunks * CHUNK_BYTES;
  const createdAt = new Date(Date.UTC(2026, 11, 5, 9, 0, 0) + index * 1000).toISOString();
  const updatedAt = new Date(Date.UTC(2026, 11, 5, 9, 30, 0) + index * 1000).toISOString();
  const receivedChunks: number[] = [];
  for (let chunk = 0; chunk < chunks; chunk += 1) receivedChunks.push(chunk);

  const kind = index % 20;
  const status: UploadRow['status'] =
    kind <= 13 ? 'done' : kind <= 15 ? 'queued' : kind === 16 ? 'importing' : kind === 17 ? 'failed' : kind === 18 ? 'duplicate' : 'cancelled';
  const importing = status === 'importing';
  const done = status === 'done';
  const paused = status === 'queued' && index % PAUSED_EVERY === 14;

  return {
    id: uuid(index + 1),
    serverUrl: 'http://127.0.0.1:8080',
    path: `/home/ana/Music/${genre}/Artist ${String(artist).padStart(3, '0')}/Album ${String(album).padStart(2, '0')}/${String((index % 20) + 1).padStart(2, '0')} ${title}.${extension}`,
    filename: `${String((index % 20) + 1).padStart(2, '0')} ${title}.${extension}`,
    sizeBytes,
    sha256: fakeSha(index + 1),
    status,
    errorCode: status === 'failed' ? 'codec_unsupported' : null,
    trackId: done ? uuid(0x100000 + index) : null,
    trackTitle: done ? title : null,
    existingTrackId: status === 'duplicate' ? uuid(0x200000 + index) : null,
    bytesSent: done || importing ? sizeBytes : Math.round(sizeBytes * random() * 0.9),
    receivedBytes: receivedChunks.length * CHUNK_BYTES,
    progress: done ? 1 : importing ? 0.62 : status === 'queued' ? 0 : 0.35,
    resets: index % 61 === 0 ? 1 : 0,
    // Persisted by `writeQueueFile()` and recomputed by `publicRow()`; both carry the field.
    retryAfterMs: paused ? 30_000 : null,
    createdAt,
    updatedAt,
    idempotencyKey: uuid(0x300000 + index),
    completeKey: uuid(0x400000 + index),
    uploadId: status === 'queued' && !paused ? null : uuid(0x500000 + index),
    importId: importing ? uuid(0x600000 + index) : null,
    chunkSizeBytes: CHUNK_BYTES,
    receivedChunks,
    importStartedAt: importing ? updatedAt : null,
    failedStage: status === 'failed' ? 'upload' : null,
    retryAt: paused ? Date.now() + 30_000 : null,
    albumHint: index % 25 === 0 ? { album: `${title} LP`, albumArtist: `Artist ${artist}` } : undefined,
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/** An engine whose dependencies are never called on the measured paths (`init`, `list`, `persistNow`). */
function benchEngine(directory: string): UploadEngine {
  return new UploadEngine(directory, {} as unknown as ApiClient, {} as unknown as SessionManager);
}

interface SizeReport {
  rows: number;
  snapshotMs: number;
  /** `JSON.stringify(snapshot)` in UTF-8 bytes: the payload of one IPC hop. */
  snapshotBytes: number;
  jsonMs: number;
  cloneMs: number;
  cloneOk: boolean;
  /** Bytes of the run-encoded `chunkRanges` in the compact file, the part v2 touches. */
  chunkBytes: number;
  persistMs: number;
  /** v1 file written before the engine loaded it: one number per acknowledged chunk. */
  denseBytes: number;
  /** v2 file the engine writes: acknowledged chunks as runs. */
  persistBytes: number;
  /** Read back from disk, so it is a real check: rows, chunk indexes and the big-file count. */
  check: string;
}

async function measureSize(size: number, root: string): Promise<SizeReport> {
  const directory = join(root, `queue-${size}`);
  await mkdir(directory, { recursive: true });
  const random = xorshift(0x5eed_1234);
  const payload: PersistedQueueV1 = {
    version: 1,
    rows: Array.from({ length: size }, (_, index) => makeRow(index, random)),
  };
  const expectedChunks = payload.rows.reduce((total, row) => total + row.receivedChunks.length, 0);
  const file = join(directory, 'uploads.json');
  await writeFile(file, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
  // The dense baseline is a real file, not an estimate: it is what the pre-compaction engine wrote.
  const denseBytes = (await lstat(file)).size;

  const engine = benchEngine(directory);
  // `init()` is the load path: it normalises every row and rewrites the file in v2.
  await engine.init();

  // Warm-up, so the first timed call does not pay for the ICs.
  engine.list();

  const snapshotTimes: number[] = [];
  const jsonTimes: number[] = [];
  const cloneTimes: number[] = [];
  let snapshot: UploadRow[] = engine.list();
  let cloneOk = true;
  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    let started = performance.now();
    snapshot = engine.list();
    snapshotTimes.push(performance.now() - started);

    started = performance.now();
    JSON.stringify(snapshot);
    jsonTimes.push(performance.now() - started);

    started = performance.now();
    const cloned = structuredClone(snapshot);
    cloneTimes.push(performance.now() - started);
    // A clone that only kept the array length would be a silent lie: compare the last one whole.
    if (iteration === ITERATIONS - 1) cloneOk = JSON.stringify(cloned) === JSON.stringify(snapshot);
  }
  if (!cloneOk) throw new Error('structuredClone did not round-trip the snapshot');

  const snapshotBytes = byteLength(JSON.stringify(snapshot));

  const persistTimes: number[] = [];
  for (let iteration = 0; iteration < PERSIST_ITERATIONS; iteration += 1) {
    const started = performance.now();
    await engine.persistNow();
    persistTimes.push(performance.now() - started);
  }
  const info = await lstat(file);
  const persisted = JSON.parse(await readFile(file, 'utf8')) as PersistedQueueV2;
  const chunkBytes = persisted.rows.reduce(
    (total, row) => total + byteLength(JSON.stringify(row.chunkRanges)),
    0,
  );
  const chunkCounts = persisted.rows.map((row) =>
    row.chunkRanges.reduce((sum, [start, end]) => sum + (end - start + 1), 0),
  );
  const persistedChunks = chunkCounts.reduce((total, count) => total + count, 0);
  const bigRows = chunkCounts.filter((count) => count === BIG_CHUNKS).length;
  const stillDense = persisted.rows.some((row) => 'receivedChunks' in row);
  const ok =
    persisted.rows.length === size &&
    persistedChunks === expectedChunks &&
    bigRows > 0 &&
    persisted.version === 2 &&
    !stillDense;
  const check = ok
    ? `ok v${persisted.version} rows=${persisted.rows.length} chunks=${persistedChunks} big=${bigRows}`
    : `MISMATCH v${persisted.version} rows=${persisted.rows.length}/${size} ` +
      `chunks=${persistedChunks}/${expectedChunks} big=${bigRows} dense=${stillDense}`;
  if (!ok) throw new Error(`persistence round-trip ${check}`);

  await engine.close();

  return {
    rows: size,
    snapshotMs: median(snapshotTimes),
    snapshotBytes,
    jsonMs: median(jsonTimes),
    cloneMs: median(cloneTimes),
    cloneOk,
    chunkBytes,
    persistMs: median(persistTimes),
    denseBytes,
    persistBytes: info.size,
    check,
  };
}

interface TreeReport {
  ms: number;
  files: number;
  skipped: number;
  filesPerSecond: number;
  statCalls: number | null;
  readdirCalls: number | null;
  note: string;
}

/** A music-shaped tree: artist folders of numbered tracks, empty files, nothing to decode. */
async function buildTree(root: string): Promise<void> {
  const unsupportedEvery = Math.max(1, Math.floor((TREE.artists * TREE.tracksPerArtist) / TREE.unsupported));
  let written = 0;
  for (let artist = 1; artist <= TREE.artists; artist += 1) {
    const album = join(root, `Artist ${String(artist).padStart(3, '0')}`, 'Album 01');
    await mkdir(album, { recursive: true });
    for (let track = 1; track <= TREE.tracksPerArtist; track += 1) {
      written += 1;
      const extension =
        written % unsupportedEvery === 0 ? 'wma' : AUDIO_EXTENSIONS[track % AUDIO_EXTENSIONS.length]!;
      const name = `${String(track).padStart(2, '0')} ${WORDS[track % WORDS.length]} ${WORDS[artist % WORDS.length]}.${extension}`;
      await writeFile(join(album, name), '');
    }
    // Non-audio the walk must ignore, and a dot-directory it must never descend into.
    await writeFile(join(album, 'notes.txt'), '');
    await writeFile(join(album, 'cover.jpg'), '');
  }
  for (let hidden = 1; hidden <= TREE.hiddenDirs; hidden += 1) {
    const dir = join(root, `.hidden-${hidden}`);
    await mkdir(dir, { recursive: true });
    for (let file = 1; file <= TREE.hiddenFiles; file += 1) {
      await writeFile(join(dir, `${String(file).padStart(2, '0')} Hidden.flac`), '');
    }
  }
}

async function timeWalk(root: string): Promise<{ selection: AudioSelection; ms: number }> {
  const allowed = new Set(audioExtensions(DEFAULT_ALLOWED_CODECS));
  const started = performance.now();
  const selection = await collectAudioFiles([root], allowed);
  return { selection, ms: performance.now() - started };
}

interface SyscallCounts {
  stat: number;
  readdir: number;
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', (error) => done({ code: -1, stdout, stderr: `${stderr}${error.message}` }));
    child.on('close', (code) => done({ code: code ?? -1, stdout, stderr }));
  });
}

/** `strace -c` rows: `% time  seconds  usecs/call  calls  errors  syscall`, where `errors` may be blank. */
function parseStraceSummary(text: string): SyscallCounts {
  const counts: SyscallCounts = { stat: 0, readdir: 0 };
  const statNames = new Set(['stat', 'fstat', 'lstat', 'statx', 'newfstatat', 'fstatat64']);
  for (const line of text.split('\n')) {
    const tokens = line.trim().split(/\s+/);
    if (tokens.length < 5) continue;
    const name = tokens[tokens.length - 1]!;
    const calls = Number.parseInt(tokens[3]!.replace(/[^0-9]/g, ''), 10);
    if (!Number.isFinite(calls)) continue;
    if (statNames.has(name)) counts.stat += calls;
    else if (name === 'getdents64' || name === 'getdents') counts.readdir += calls;
  }
  return counts;
}

async function countSyscalls(tree: string): Promise<SyscallCounts | null> {
  const script = fileURLToPath(import.meta.url);
  const traced = ['--require', '--import'].some((flag) => process.execArgv.includes(flag));
  if (process.platform !== 'linux' || !traced) return null;
  const probe = await run('strace', ['-V'], process.env);
  if (probe.code !== 0) return null;

  const trace = async (scan: boolean): Promise<SyscallCounts | null> => {
    const output = join(tree, `strace-${scan ? 'walk' : 'idle'}.txt`);
    const result = await run(
      'strace',
      [
        '-f',
        '-c',
        '-e',
        'trace=newfstatat,statx,lstat,fstatat64,getdents64',
        '-o',
        output,
        process.execPath,
        ...process.execArgv,
        script,
      ],
      { ...process.env, BENCH_UPLOAD_TRACE: scan ? 'scan' : 'idle', BENCH_UPLOAD_TRACE_TREE: tree },
    );
    if (result.code !== 0) return null;
    return parseStraceSummary(await readFile(output, 'utf8'));
  };

  const idle = await trace(false);
  const walk = await trace(true);
  if (!idle || !walk) return null;
  // The delta removes module loading and startup, which both children pay identically.
  return {
    stat: Math.max(0, walk.stat - idle.stat),
    readdir: Math.max(0, walk.readdir - idle.readdir),
  };
}

async function measureTree(root: string): Promise<TreeReport> {
  const tree = join(root, 'walk');
  await mkdir(tree, { recursive: true });
  await buildTree(tree);

  const runs: number[] = [];
  let selection: AudioSelection = { files: [] as PathWithSize[], skipped: 0 };
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const result = await timeWalk(tree);
    runs.push(result.ms);
    selection = result.selection;
  }
  const ms = median(runs);
  const counts = await countSyscalls(tree);
  return {
    ms,
    files: selection.files.length,
    skipped: selection.skipped,
    filesPerSecond: ms > 0 ? (selection.files.length / ms) * 1000 : 0,
    statCalls: counts ? counts.stat : null,
    readdirCalls: counts ? counts.readdir : null,
    note: counts ? 'strace delta' : 'strace unavailable',
  };
}

function cell(left: string, width: number): string {
  return left.padEnd(width);
}

function number(value: number, digits = 1): string {
  return value.toFixed(digits);
}

function integer(value: number): string {
  return String(Math.round(value));
}

function printTable(reports: SizeReport[], walk: TreeReport): void {
  console.log(
    `bench-upload: node=${process.version} ${process.platform}/${process.arch} ` +
      `mix=${TYPICAL_CHUNKS} chunks (typical) / ${BIG_CHUNKS} at 2 GiB (1 row in ${BIG_EVERY})`,
  );
  console.log(
    [
      cell('rows', 6),
      cell('list ms', 9),
      cell('json ms', 9),
      cell('clone ms', 10),
      cell('list B', 10),
      cell('persist ms', 12),
      cell('dense B', 10),
      cell('disk B', 10),
      cell('saved', 8),
      'chunks B',
    ].join(''),
  );
  for (const report of reports) {
    const saved = report.denseBytes - report.persistBytes;
    console.log(
      [
        cell(String(report.rows), 6),
        cell(number(report.snapshotMs, 2), 9),
        cell(number(report.jsonMs, 2), 9),
        cell(number(report.cloneMs, 2), 10),
        cell(integer(report.snapshotBytes), 10),
        cell(number(report.persistMs, 2), 12),
        cell(integer(report.denseBytes), 10),
        cell(integer(report.persistBytes), 10),
        cell(`${number((saved / report.denseBytes) * 100, 1)}%`, 8),
        integer(report.chunkBytes),
      ].join(''),
    );
    console.log(
      `       round-trip ${report.check} clone=${report.cloneOk ? 'ok' : 'MISMATCH'}`,
    );
  }
  console.log(
    [
      cell('walk', 10),
      cell(`${number(walk.ms, 1)} ms`, 12),
      cell(`${integer(walk.filesPerSecond)} files/s`, 16),
      cell(`${walk.files} music files`, 20),
      `${walk.skipped} skipped by codec`,
    ].join(''),
  );
  console.log(
    [
      cell('', 10),
      cell(`tree ${TREE.artists}x${TREE.tracksPerArtist}`, 12),
      cell(`+${TREE.hiddenDirs} dot-dir`, 16),
      cell(`stat=${walk.statCalls ?? 'n/a'}`, 20),
      `readdir=${walk.readdirCalls ?? 'n/a'} (${walk.note})`,
    ].join(''),
  );
  console.log(
    '       list B = JSON.stringify(snapshot); dense B = the v1 file before the engine upgraded it, ' +
      'disk B = the v2 file it wrote, chunks B = the run-encoded chunkRanges in that file',
  );
}

interface Summary {
  bench: 'upload';
  node: string;
  platform: string;
  iterations: number;
  persistIterations: number;
  /** `uploads.json` v2 with run-encoded `chunkRanges` is in the tree, so the delta is measured. */
  compactChunksInTree: true;
  sizes: {
    rows: number;
    snapshotMs: number;
    snapshotBytes: number;
    jsonMs: number;
    cloneMs: number;
    persistMs: number;
    denseBytes: number;
    persistBytes: number;
    savedBytes: number;
    chunkBytes: number;
  }[];
  walk: {
    files: number;
    skipped: number;
    ms: number;
    filesPerSecond: number;
    statCalls: number | null;
    readdirCalls: number | null;
  };
}

async function main(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'berrydisco-bench-upload-'));
  try {
    const reports: SizeReport[] = [];
    for (const size of ROWS) reports.push(await measureSize(size, root));
    const walk = await measureTree(root);
    printTable(reports, walk);

    const summary: Summary = {
      bench: 'upload',
      node: process.version,
      platform: `${process.platform}/${process.arch}`,
      iterations: ITERATIONS,
      persistIterations: PERSIST_ITERATIONS,
      compactChunksInTree: true,
      sizes: reports.map((report) => ({
        rows: report.rows,
        snapshotMs: Number(report.snapshotMs.toFixed(3)),
        snapshotBytes: report.snapshotBytes,
        jsonMs: Number(report.jsonMs.toFixed(3)),
        cloneMs: Number(report.cloneMs.toFixed(3)),
        persistMs: Number(report.persistMs.toFixed(3)),
        denseBytes: report.denseBytes,
        persistBytes: report.persistBytes,
        savedBytes: report.denseBytes - report.persistBytes,
        chunkBytes: report.chunkBytes,
      })),
      walk: {
        files: walk.files,
        skipped: walk.skipped,
        ms: Number(walk.ms.toFixed(3)),
        filesPerSecond: Number(walk.filesPerSecond.toFixed(2)),
        statCalls: walk.statCalls,
        readdirCalls: walk.readdirCalls,
      },
    };
    console.log(JSON.stringify(summary));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// Only the traced child runs the walk: it exists so `strace -c` can isolate the walk from startup.
const traceMode = process.env.BENCH_UPLOAD_TRACE;
const traceTree = process.env.BENCH_UPLOAD_TRACE_TREE;
if ((traceMode === 'scan' || traceMode === 'idle') && traceTree) {
  const tree = resolve(traceTree);
  if (traceMode === 'scan') {
    const allowed = new Set(audioExtensions(DEFAULT_ALLOWED_CODECS));
    await collectAudioFiles([tree], allowed);
  }
} else {
  await main().catch((error: unknown) => {
    console.error(`bench-upload failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    process.exitCode = 1;
  });
}

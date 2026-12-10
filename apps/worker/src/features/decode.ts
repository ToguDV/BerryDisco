/**
 * Audio decoding for analysis: the library file → mono Float32 at `ANALYSIS_SAMPLE_RATE` via
 * the system ffmpeg (already the M4 transcode dependency, `docs/ops/DEPLOYMENT.md`). Only the
 * first `ANALYSIS_MAX_SECONDS` are decoded: features are a whole-track summary the budget in
 * ADR-0012 (1–3 s/track) cannot pay for on hour-long files, and the cap bounds the Float32
 * buffer a pathological file can make the worker allocate.
 */
import { spawn } from 'node:child_process';
import { ANALYSIS_SAMPLE_RATE } from './signal.js';

export const ANALYSIS_MAX_SECONDS = 300;

/**
 * Decodes `filePath` with `ffmpegBinary`. The binary comes from the validated config
 * (`config.ffmpegPath`, set via `FFMPEG_PATH`) threaded in by the caller — never from a
 * process-wide env var here, so there is one knob and the operator cannot set two.
 */
export async function decodeToPcm(filePath: string, ffmpegBinary = 'ffmpeg'): Promise<Float32Array> {
  const args = [
    '-v', 'error',
    '-i', filePath,
    '-ac', '1',
    '-ar', String(ANALYSIS_SAMPLE_RATE),
    '-t', String(ANALYSIS_MAX_SECONDS),
    '-f', 'f32le',
    '-',
  ];
  return new Promise<Float32Array>((resolve, reject) => {
    const child = spawn(ffmpegBinary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 4_000) stderr = stderr.slice(-4_000);
    });
    child.on('error', (error) => {
      reject(new Error(`ffmpeg could not be started (${ffmpegBinary}): ${error.message}`));
    });
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg failed to decode ${filePath}: ${stderr.trim() || `exit ${code}`}`));
        return;
      }
      const buffer = Buffer.concat(chunks);
      const usable = buffer.length - (buffer.length % 4);
      // AudioBuffer copy: `new Float32Array(buffer)` would view the pool, not the samples.
      const samples = new Float32Array(usable / 4);
      for (let i = 0; i < samples.length; i += 1) {
        samples[i] = buffer.readFloatLE(i * 4);
      }
      resolve(samples);
    });
  });
}

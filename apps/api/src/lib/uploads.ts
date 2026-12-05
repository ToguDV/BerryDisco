import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CHUNK_SIZE_BYTES } from '@berrydisco/contracts';
import { diskSpace } from '@berrydisco/fs';
import type { AppContext } from '../context.js';
import { errors } from './errors.js';

export const MIN_FREE_BYTES = 2 * 1024 * 1024 * 1024;
export const MIN_FREE_RATIO = 0.05;

export function uploadDirectory(ctx: AppContext, uploadId: string): string {
  return join(ctx.inboxRoot, uploadId);
}

export function chunkPath(ctx: AppContext, uploadId: string, index: number): string {
  return join(uploadDirectory(ctx, uploadId), `${index}.part`);
}

export async function ensureUploadDirectory(ctx: AppContext, uploadId: string): Promise<string> {
  const dir = uploadDirectory(ctx, uploadId);
  await mkdir(dir, { recursive: true, mode: 0o750 });
  return dir;
}

export async function removeUploadDirectory(ctx: AppContext, uploadId: string): Promise<void> {
  await rm(uploadDirectory(ctx, uploadId), { recursive: true, force: true });
}

export async function assertFreeSpace(ctx: AppContext): Promise<void> {
  const space = await diskSpace(ctx.config.dataDir);
  const ratio = space.totalBytes > 0 ? space.freeBytes / space.totalBytes : 1;
  if (space.freeBytes < MIN_FREE_BYTES || ratio < MIN_FREE_RATIO) {
    throw errors.conflict('The data volume does not have enough free space for this upload.', {
      reason: 'insufficient_storage',
      freeBytes: space.freeBytes,
      totalBytes: space.totalBytes,
      requiredFreeBytes: MIN_FREE_BYTES,
      requiredFreeRatio: MIN_FREE_RATIO,
    });
  }
}

export interface ParsedContentRange {
  start: number;
  end: number;
  total: number;
}

export function parseContentRange(header: string): ParsedContentRange {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header);
  if (!match) {
    throw errors.invalidRequest('Content-Range must be bytes <start>-<end>/<total>.', {
      reason: 'invalid_content_range',
    });
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (![start, end, total].every((value) => Number.isSafeInteger(value) && value >= 0)) {
    throw errors.invalidRequest('Content-Range values must be non-negative integers.', {
      reason: 'invalid_content_range',
    });
  }
  return { start, end, total };
}

export async function hashUploadChunks(
  ctx: AppContext,
  uploadId: string,
  chunkCount: number,
): Promise<string> {
  const hash = createHash('sha256');
  for (let index = 0; index < chunkCount; index += 1) {
    const stream = createReadStream(chunkPath(ctx, uploadId, index));
    for await (const chunk of stream) hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

export function expectedChunkCount(size: number): number {
  return Math.max(1, Math.ceil(size / CHUNK_SIZE_BYTES));
}

export async function streamToFile(
  ctx: AppContext,
  uploadId: string,
  source: AsyncIterable<Buffer | Uint8Array | string>,
  maxBytes: number,
): Promise<{ bytes: number; sha256: string }> {
  const { createWriteStream } = await import('node:fs');
  const dir = await ensureUploadDirectory(ctx, uploadId);
  const target = join(dir, '0.part');
  const hash = createHash('sha256');
  const out = createWriteStream(target, { flags: 'wx', mode: 0o640 });
  let bytes = 0;
  try {
    for await (const raw of source) {
      const chunk = typeof raw === 'string' ? Buffer.from(raw) : Buffer.from(raw);
      bytes += chunk.length;
      if (bytes > maxBytes) {
        throw errors.payloadTooLarge('The uploaded file exceeds limits.maxUploadBytes.', {
          maxUploadBytes: maxBytes,
        });
      }
      hash.update(chunk);
      if (!out.write(chunk)) {
        await new Promise<void>((resolve, reject) => {
          const onDrain = () => {
            out.off('error', onError);
            resolve();
          };
          const onError = (error: Error) => {
            out.off('drain', onDrain);
            reject(error);
          };
          out.once('drain', onDrain);
          out.once('error', onError);
        });
      }
    }
    await new Promise<void>((resolve, reject) => {
      const onFinish = () => {
        out.off('error', onError);
        resolve();
      };
      const onError = (error: Error) => {
        out.off('finish', onFinish);
        reject(error);
      };
      out.once('finish', onFinish);
      out.once('error', onError);
      out.end();
    });
  } catch (error) {
    out.destroy();
    await rm(target, { force: true });
    throw error;
  }
  return { bytes, sha256: hash.digest('hex') };
}

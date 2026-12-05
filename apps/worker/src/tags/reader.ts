import { open } from 'node:fs/promises';
import type { SourceReader } from './plan.js';

export interface PathReader extends SourceReader {
  close: () => Promise<void>;
}

/** Test helper: a `SourceReader` over a real file, the same shape the writer uses. */
export async function makeReaderForPath(path: string): Promise<PathReader> {
  const handle = await open(path, 'r');
  const { size } = await handle.stat();
  return {
    size,
    read: async (start: number, length: number): Promise<Buffer> => {
      const bounded = Math.max(0, Math.min(length, size - start));
      if (bounded === 0) return Buffer.alloc(0);
      const buffer = Buffer.alloc(bounded);
      const { bytesRead } = await handle.read(buffer, 0, bounded, start);
      return buffer.subarray(0, bytesRead);
    },
    close: async () => {
      await handle.close();
    },
  };
}

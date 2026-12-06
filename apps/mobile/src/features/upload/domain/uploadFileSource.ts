import type { LocalUploadCode } from '@/core/errors/apiFailure';

/**
 * Byte-level access to the user's file.
 *
 * The engine never copies or renames the file (ADR-0005): it reads the window for one chunk, and
 * computes the digest once. Both are the only reasons this port exists.
 */
export type UploadFileSource = {
  /** Current size on disk, or null when the file vanished. */
  length(path: string): Promise<number | null>;
  /**
   * Reads `length` bytes starting at `offset`. A short read means the file changed underneath
   * the upload, which is a failure, not a retry.
   */
  read(path: string, offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
  /** Lowercase hex SHA-256 of the whole file. */
  sha256(path: string): Promise<string>;
};

/**
 * Raised when the file on disk no longer matches the row.
 *
 * Kept out of the `ApiFailure` hierarchy on purpose: it is not a server answer, and the row's
 * copy needs a different sentence from "the server failed".
 */
export class UploadSourceFailure extends Error {
  constructor(
    message: string,
    /** Wire-shaped code persisted on the row, so a later screen renders one string per failure. */
    readonly code: LocalUploadCode = 'file_unreadable',
  ) {
    super(message);
    this.name = 'UploadSourceFailure';
  }
}

export function isUploadSourceFailure(error: unknown): error is UploadSourceFailure {
  return error instanceof UploadSourceFailure;
}

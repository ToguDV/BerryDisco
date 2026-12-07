import { File, FileMode } from 'expo-file-system';

import { Sha256 } from '../domain/sha256';
import { UploadSourceFailure, type UploadFileSource } from '../domain/uploadFileSource';

/** Read window for hashing: 1 MiB, small enough to yield and large enough not to thrash. */
const WINDOW_BYTES = 1 << 20;

/**
 * Reads the user's file from disk through `expo-file-system`.
 *
 * Two things matter for a 500 MB file on a phone: a chunk read opens the file at an offset
 * instead of buffering the whole thing, and the digest is computed window by window. Nothing is
 * copied, moved or renamed (ADR-0005).
 *
 * **Cost, stated plainly:** there is no worker (or `Isolate`) in this app yet, so the 1 MiB
 * windows are hashed on the JS thread. The loop awaits a macrotask between windows
 * (`yieldToUi`), which lets React Native flush an interaction between them, but a 500 MB file is
 * still a few seconds of CPU spread across the batch. On the Flutter client the equivalent ran
 * in `Isolate.run`; moving this to a native digest (or `expo-file-system`'s own
 * `file.digest('SHA-256')`, which is a native call) is the follow-up, and the pure incremental
 * hash stays as the fallback that the NIST vectors test.
 */
export class IoUploadFileSource implements UploadFileSource {
  constructor(
    private readonly windowBytes: number = WINDOW_BYTES,
    /** Injected so a test can observe the yields; production waits a macrotask. */
    private readonly yieldToUi: () => Promise<void> = macrotask,
  ) {}

  async length(path: string): Promise<number | null> {
    try {
      const file = new File(path);
      return file.exists ? file.size : null;
    } catch {
      return null;
    }
  }

  async read(path: string, offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    const file = new File(path);
    if (!file.exists) throw new UploadSourceFailure('The file is gone.', 'file_unreadable');
    let handle;
    try {
      handle = file.open(FileMode.ReadOnly);
    } catch {
      throw new UploadSourceFailure('The file is gone.', 'file_unreadable');
    }
    try {
      handle.offset = offset;
      const bytes = await handle.readBytes(length);
      if (bytes.length !== length) {
        // The file was truncated while it was being uploaded. Sending a short chunk would store
        // a corrupt window under a correct index.
        throw new UploadSourceFailure('The file shrank.', 'file_changed');
      }
      return bytes;
    } catch (error) {
      if (error instanceof UploadSourceFailure) throw error;
      throw new UploadSourceFailure('The file is gone.', 'file_unreadable');
    } finally {
      handle.close();
    }
  }

  async sha256(path: string): Promise<string> {
    const file = new File(path);
    if (!file.exists) throw new UploadSourceFailure('The file is gone.', 'file_unreadable');
    let handle;
    try {
      handle = file.open(FileMode.ReadOnly);
    } catch {
      throw new UploadSourceFailure('The file is gone.', 'file_unreadable');
    }
    const digest = new Sha256();
    try {
      for (;;) {
        const window = await handle.readBytes(this.windowBytes);
        if (window.length === 0) break;
        digest.update(window);
        // A 500 MB file is ~500 windows; without this the sheet cannot repaint a progress row
        // while it runs. It is a yield, not a worker: see the class comment.
        await this.yieldToUi();
      }
      return digest.digestHex();
    } catch {
      throw new UploadSourceFailure('The file is gone.', 'file_unreadable');
    } finally {
      handle.close();
    }
  }
}

/** A macrotask, so the JS thread can run pending renders between hash windows. */
function macrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

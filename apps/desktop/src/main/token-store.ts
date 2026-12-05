import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeStorage } from 'electron';

const REFRESH_FILE = 'refresh.bin';

/**
 * Refresh-token custody. The access token never leaves memory. The refresh token
 * is written only when the OS keyring is actually encrypting: on Linux Electron
 * reports `basic_text` when no secret service is available, and writing the token
 * there would be plaintext on disk, which the contract forbids.
 */
export class TokenStore {
  private memoryRefresh: string | null = null;
  private loaded = false;
  private available = false;

  constructor(private readonly directory: string) {}

  async init(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      this.available = await safeStorage.isAsyncEncryptionAvailable();
      if (this.available && process.platform === 'linux') {
        this.available = safeStorage.getSelectedStorageBackend() !== 'basic_text';
      }
    } catch {
      this.available = false;
    }
  }

  encryptionAvailable(): boolean {
    return this.available;
  }

  async load(): Promise<string | null> {
    if (this.loaded) return this.memoryRefresh;
    this.loaded = true;
    if (!this.available) return null;
    try {
      const encrypted = await readFile(join(this.directory, REFRESH_FILE));
      const decrypted = await safeStorage.decryptStringAsync(encrypted);
      this.memoryRefresh = decrypted.result;
      if (decrypted.shouldReEncrypt) {
        await this.save(decrypted.result);
      }
    } catch {
      this.memoryRefresh = null;
    }
    return this.memoryRefresh;
  }

  async save(refreshToken: string): Promise<void> {
    this.memoryRefresh = refreshToken;
    this.loaded = true;
    if (!this.available) return;
    try {
      const encrypted = await safeStorage.encryptStringAsync(refreshToken);
      await writeFile(join(this.directory, REFRESH_FILE), encrypted, { mode: 0o600 });
    } catch {
      // The session stays usable in memory; never fall back to a plaintext file.
    }
  }

  async clear(): Promise<void> {
    this.memoryRefresh = null;
    this.loaded = true;
    await rm(join(this.directory, REFRESH_FILE), { force: true });
  }

  get current(): string | null {
    return this.memoryRefresh;
  }
}

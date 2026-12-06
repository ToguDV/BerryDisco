import { parseServerOrigin, type ServerOrigin } from './serverOrigin';
import { secretStore, type SecretStore } from '../storage/secretStore';
import { sessionKeys } from '../storage/sessionKeys';

/**
 * The connected server, as one mutable value.
 *
 * The API client reads `get()` on every request, so a probe can point the client at a candidate
 * address *before* anything is persisted: `probe` sets it in memory, and only a successful
 * health check writes it to the keystore. A failed probe restores the previous origin, which is
 * why a typo never costs the user their working server.
 */
export class ServerOriginStore {
  private current: string | null = null;

  constructor(private readonly store: SecretStore = secretStore) {}

  get(): string | null {
    return this.current;
  }

  parsed(): ServerOrigin | null {
    return this.current ? { origin: this.current, apiBaseUrl: `${this.current}/api/v1` } : null;
  }

  /** Sets the in-memory value without touching storage. */
  setInMemory(origin: string | null): void {
    this.current = origin;
  }

  /** Reads the stored origin, dropping a value this build cannot parse. */
  async load(): Promise<string | null> {
    const stored = await this.store.read(sessionKeys.serverOrigin);
    if (!stored) {
      this.current = null;
      return null;
    }
    const parsed = parseServerOrigin(stored);
    if (!parsed) {
      await this.store.delete(sessionKeys.serverOrigin);
      this.current = null;
      return null;
    }
    this.current = parsed.origin;
    return this.current;
  }

  async persist(origin: string): Promise<void> {
    const parsed = parseServerOrigin(origin);
    if (!parsed) throw new Error(`Not a server origin: ${origin}`);
    this.current = parsed.origin;
    await this.store.write(sessionKeys.serverOrigin, parsed.origin);
  }

  /** Forgets the server and every token bound to it. */
  async clear(): Promise<void> {
    this.current = null;
    await this.store.delete(sessionKeys.serverOrigin);
    await this.store.delete(sessionKeys.refreshToken);
  }
}

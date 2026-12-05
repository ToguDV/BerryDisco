import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

export interface PersistedConfig {
  serverUrl: string | null;
}

const CONFIG_FILE = 'config.json';
const DEVICE_FILE = 'device.json';

interface DeviceFile {
  deviceId: string;
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, path);
}

export class ConfigStore {
  private config: PersistedConfig = { serverUrl: null };
  private deviceIdValue: string | null = null;

  constructor(private readonly directory: string) {}

  async init(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const config = await readJson<PersistedConfig>(join(this.directory, CONFIG_FILE));
    if (config && typeof config.serverUrl === 'string') {
      this.config = { serverUrl: config.serverUrl };
    }
    const device = await readJson<DeviceFile>(join(this.directory, DEVICE_FILE));
    if (device && typeof device.deviceId === 'string' && UUID_RE.test(device.deviceId)) {
      this.deviceIdValue = device.deviceId;
    }
  }

  get serverUrl(): string | null {
    return this.config.serverUrl;
  }

  get deviceId(): string {
    if (!this.deviceIdValue) throw new Error('ConfigStore.init() was not awaited');
    return this.deviceIdValue;
  }

  async ensureDeviceId(): Promise<string> {
    if (this.deviceIdValue) return this.deviceIdValue;
    this.deviceIdValue = randomUUID();
    await writeJson(join(this.directory, DEVICE_FILE), { deviceId: this.deviceIdValue });
    return this.deviceIdValue;
  }

  async setServerUrl(serverUrl: string): Promise<void> {
    this.config = { serverUrl };
    await writeJson(join(this.directory, CONFIG_FILE), this.config);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeServerUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error('empty_url');
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error('invalid_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('invalid_protocol');
  if (url.username || url.password) throw new Error('invalid_url');
  url.hash = '';
  url.search = '';
  let path = url.pathname.replace(/\/+$/, '');
  if (path === '/api/v1') path = '';
  else if (path.endsWith('/api/v1')) path = path.slice(0, -'/api/v1'.length);
  url.pathname = path || '/';
  return `${url.origin}${path === '/' ? '' : path}`;
}

export function isUnencryptedRemote(serverUrl: string): boolean {
  try {
    const url = new URL(serverUrl);
    if (url.protocol === 'https:') return false;
    const host = url.hostname;
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

import { NativeModules, Platform } from 'react-native';

import type { UploadKeepAlive } from '../domain/uploadKeepAlive';
import { NoopUploadKeepAlive } from './noopKeepAlive';

type NativeKeepAliveModule = {
  begin: (label: string) => Promise<void>;
  update: (label: string) => Promise<void>;
  end: () => Promise<void>;
};

/**
 * The Android keep-alive: delegates to the local Expo module
 * (`modules/upload-keepalive`, A17) whose foreground service shows the ongoing upload
 * notification. Off Android, or in a build without the module, it is the no-op — the queue's
 * durability never depended on this (SQLite rows survive a process kill either way).
 */
export class NativeUploadKeepAlive implements UploadKeepAlive {
  private readonly native: NativeKeepAliveModule | null =
    Platform.OS === 'android'
      ? ((NativeModules as { UploadKeepAlive?: NativeKeepAliveModule }).UploadKeepAlive ?? null)
      : null;
  private readonly fallback: UploadKeepAlive = new NoopUploadKeepAlive();

  async begin(label: string): Promise<void> {
    if (this.native) await this.native.begin(label);
    else await this.fallback.begin(label);
  }

  async update(label: string): Promise<void> {
    if (this.native) await this.native.update(label);
    else await this.fallback.update(label);
  }

  async end(): Promise<void> {
    if (this.native) await this.native.end();
    else await this.fallback.end();
  }
}

import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/**
 * The only persistence for secrets. On Android this is `expo-secure-store`, which wraps
 * AES-GCM keys in the Android Keystore; on web (the design harness only) it is `localStorage`,
 * which is not a shipped target and is documented as such.
 *
 * The interface exists so tests and the screenshot harness can inject `InMemorySecretStore`.
 */
export type SecretStore = {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
};

const isWeb = Platform.OS === 'web';

function webStorage(): Storage | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  return window.localStorage;
}

export class SecureKeystoreStore implements SecretStore {
  async read(key: string): Promise<string | null> {
    if (isWeb) return webStorage()?.getItem(key) ?? null;
    return SecureStore.getItemAsync(key);
  }

  async write(key: string, value: string): Promise<void> {
    if (isWeb) {
      webStorage()?.setItem(key, value);
      return;
    }
    await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK });
  }

  async delete(key: string): Promise<void> {
    if (isWeb) {
      webStorage()?.removeItem(key);
      return;
    }
    await SecureStore.deleteItemAsync(key);
  }
}

export class InMemorySecretStore implements SecretStore {
  readonly values = new Map<string, string>();

  async read(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async write(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
}

/** The process-wide store. Tests construct their own rather than importing this. */
export const secretStore: SecretStore = new SecureKeystoreStore();

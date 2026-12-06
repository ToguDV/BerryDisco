import { sessionKeys } from './sessionKeys';
import { secretStore, type SecretStore } from './secretStore';
import { uuidv7 } from '../uuid';

/**
 * A per-install device id, created once and reused. The server uses it to name the device and
 * to dedupe playback events on `(deviceId, eventId)`, so it must survive restarts.
 */
export async function deviceIdentity(store: SecretStore = secretStore): Promise<string> {
  const existing = await store.read(sessionKeys.deviceId);
  if (existing) return existing;
  const created = uuidv7();
  await store.write(sessionKeys.deviceId, created);
  return created;
}

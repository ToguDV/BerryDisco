/** The per-install id, resolved lazily at flush time so no screen waits on the keystore. */
export type DeviceId = () => Promise<string>;

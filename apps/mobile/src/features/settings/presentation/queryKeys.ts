/**
 * Cache key for the server description.
 *
 * Keyed by origin, as the port specifies: pointing the client at another server must not answer
 * from the previous one's cache, and signing in again on the same origin may reuse it.
 */
export const serverInfoKey = (origin: string | null) => ['server-info', origin] as const;

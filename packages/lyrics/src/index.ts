/**
 * Song lyrics: the guarded public-provider chain (LRCLIB → lyrics.ovh), LRC parsing, text
 * sanitisation, the Postgres cache helpers and the attempt retry policy (ADR-0032). Shared by
 * the API (cache read, on-demand enqueue, manual refresh) and the worker (`lyrics.fetch`).
 */
export * from './lrc.js';
export * from './present.js';
export * from './providers.js';
export * from './repository.js';
export * from './text.js';

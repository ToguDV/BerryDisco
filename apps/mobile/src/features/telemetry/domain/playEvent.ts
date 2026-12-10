/** One play, as the player reports it. */
export type PlayEventDraft = {
  trackId: string;
  /** Client wall clock, ISO-8601 UTC. The server stamps its own receive time as well. */
  startedAt: string;
  msPlayed: number;
  completed: boolean;
  /**
   * The playhead when the listen was reported, milliseconds. Additive on the wire and what
   * `GET /server/playback` hands another device to continue from; absent means "use `msPlayed`".
   */
  positionMs?: number;
};

/** A draft plus the two fields that make a retry safe. */
export type BufferedPlayEvent = {
  /** Generated once, when the event is recorded; a retried batch reuses it. */
  eventId: string;
  draft: PlayEventDraft;
  /** When the client buffered it, epoch ms. Drives the 30 s rule and the 7-day expiry. */
  recordedAt: number;
};

/**
 * Client platform that produced an event, exactly the enum
 * `components.schemas.PlaybackEvent.source` declares in `docs/api/openapi.yaml`.
 */
export type PlaybackSource = 'desktop' | 'android' | 'cli' | 'unknown';

/**
 * The buffered event as `components.schemas.PlaybackEvent` declares it. `source` belongs to the
 * event, not to the batch: `PlaybackEventBatch` is `{ events }` with `additionalProperties: false`.
 */
export type PlayEvent = {
  eventId: string;
  deviceId: string;
  trackId: string;
  startedAt: string;
  msPlayed: number;
  completed: boolean;
  /** The reported playhead, when the player knew one. */
  positionMs?: number;
  source: PlaybackSource;
};

export type PlayEventBatchResult = { accepted: number; duplicates: number };

/** The one endpoint of the telemetry feature. */
export interface PlayEventSender {
  send(input: { deviceId: string; events: PlayEvent[] }): Promise<PlayEventBatchResult>;
}

/** The sink the player writes to. It cannot invent an event id, so it cannot break dedupe. */
export interface TelemetrySink {
  record(draft: PlayEventDraft): void;
}

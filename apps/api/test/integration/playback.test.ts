import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, uploadFixture, type Harness } from '../helpers.js';

describe('playback telemetry', () => {
  let h: Harness;
  let token: string;
  let trackId: string;
  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    await uploadFixture(h.baseUrl, token, '01-test-track.flac');
    const tracks = await call<{ items: { id: string }[] }>(h.baseUrl, 'GET', '/tracks', { token });
    trackId = tracks.body.items[0]!.id;
  });
  afterAll(async () => {
    await h.close();
  });

  it('accepts a batch and dedupes on (deviceId, eventId)', async () => {
    const deviceId = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05';
    const eventId = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1ab1';
    const event = {
      eventId,
      deviceId,
      trackId,
      startedAt: '2026-12-05T09:58:12Z',
      msPlayed: 2000,
      completed: true,
      source: 'cli',
    };
    const first = await call<{ accepted: number; duplicates: number }>(
      h.baseUrl,
      'POST',
      '/playback/events',
      { token, body: { events: [event] } },
    );
    expect(first.status).toBe(202);
    expect(first.body).toEqual({ accepted: 1, duplicates: 0 });

    const replay = await call<{ accepted: number; duplicates: number }>(
      h.baseUrl,
      'POST',
      '/playback/events',
      { token, body: { events: [event] } },
    );
    expect(replay.body).toEqual({ accepted: 0, duplicates: 1 });

    const tracks = await call<{ items: { playCount: number; lastPlayedAt: string }[] }>(
      h.baseUrl,
      'GET',
      '/tracks',
      { token },
    );
    expect(tracks.body.items[0]!.playCount).toBe(1);
    expect(tracks.body.items[0]!.lastPlayedAt).toBe('2026-12-05T09:58:12.000Z');

    const stats = await call<{ playEventCount: number }>(h.baseUrl, 'GET', '/server/stats', {
      token,
    });
    expect(stats.body.playEventCount).toBe(1);
  });

  it('rejects an invalid batch', async () => {
    const response = await call(h.baseUrl, 'POST', '/playback/events', {
      token,
      body: {
        events: [
          {
            eventId: 'not-a-uuid',
            deviceId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05',
            trackId,
            startedAt: '2026-12-05T09:58:12Z',
            msPlayed: 1,
            completed: false,
            source: 'cli',
          },
        ],
      },
    });
    expect(response.status).toBe(422);
    expect((response.body as { error: { code: string } }).error.code).toBe('validation_failed');
  });
});

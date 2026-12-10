import { expect, test } from '@playwright/test';
import { launchApp, mediaSnapshot, recordMedia, signIn, waitForTracks } from '../support/app';
import { expectAccessible } from '../support/axe';
import { apiRequest, login, readLog, readStack } from '../support/stack';

interface RangeRequest {
  url: string;
  range: string;
  start: number;
}

test('seek: 70% keeps playing and the media route carries a byte Range', async () => {
  const state = readStack();
  const trackId = state.seeded?.trackId ?? '';
  const launched = await launchApp();
  try {
    const { page, app } = launched;
    await signIn(page, state);
    await waitForTracks(page);
    await recordMedia(page);

    const requests: RangeRequest[] = [];
    page.on('request', (request) => {
      if (!request.url().includes('/stream/')) return;
      const range = request.headers()['range'] ?? '';
      const match = /bytes=(\d+)-/.exec(range);
      requests.push({ url: request.url(), range, start: match ? Number(match[1]) : -1 });
    });

    const logOffset = (await readLog('api.log')).length;

    const table = page.getByRole('table', { name: 'All tracks' });
    await table.locator('tbody tr', { hasText: 'E2E Long Track' }).dblclick();
    await expect
      .poll(async () => (await mediaSnapshot(page)).duration, { timeout: 30_000 })
      .toBeGreaterThan(20);
    await expect
      .poll(async () => (await mediaSnapshot(page)).currentTime, { timeout: 30_000 })
      .toBeGreaterThan(0.5);

    // The player loads media through the loopback proxy with a Range header, so the API
    // answers 206 rather than 200. Chromium writes no test for that; this is the assertion.
    expect(requests.length).toBeGreaterThan(0);
    expect(requests[0]?.range).toBe('bytes=0-');
    const apiLog = (await readLog('api.log')).slice(logOffset);
    expect(apiLog).toContain('"statusCode":206');

    const before = await mediaSnapshot(page);
    const durationSeconds = before.duration;
    const eventsBefore = before.events.length;

    // Seek the way a user does: click the slider at 70% of its track.
    const slider = page.getByRole('slider', { name: 'Seek' });
    const box = await slider.boundingBox();
    expect(box).not.toBeNull();
    await slider.click({
      position: { x: Math.round((box?.width ?? 0) * 0.7), y: Math.round((box?.height ?? 0) / 2) },
    });

    await expect
      .poll(async () => (await mediaSnapshot(page)).events.slice(eventsBefore), { timeout: 30_000 })
      .toContain('seeked');

    const afterSeek = await mediaSnapshot(page);
    const seekedTo = afterSeek.currentTime;
    // Clicking at 70% of the slider lands near 70% of the duration (thumb width tolerance).
    expect(seekedTo).toBeGreaterThan(durationSeconds * 0.6);
    expect(seekedTo).toBeLessThan(durationSeconds * 0.8);
    expect(afterSeek.paused).toBe(false);
    await expectAccessible(page, 'player after seek');

    // Playback continues past the seek point instead of stalling at it.
    await expect
      .poll(async () => (await mediaSnapshot(page)).currentTime, { timeout: 30_000 })
      .toBeGreaterThan(seekedTo + 0.3);
    expect((await mediaSnapshot(page)).events).not.toContain('error');

    // The byte-range invariant through the proxy: a request starting mid-file must come back
    // as 206 with a matching Content-Range. The proxy used to drop the header and answer 200
    // with the whole file, which breaks seeking on large tracks and no Chromium test covers.
    const token = (await login(state)).accessToken;
    const track = await apiRequest<{ fileSizeBytes: number }>(state, `/tracks/${trackId}`, {
      token,
    });
    const offset = Math.floor(track.body.fileSizeBytes * 0.7);
    const mediaUrl = (await mediaSnapshot(page)).currentSrc;
    const ranged = await app.context().request.get(mediaUrl, {
      headers: { range: `bytes=${offset}-` },
      failOnStatusCode: false,
    });
    expect(ranged.status()).toBe(206);
    expect(ranged.headers()['content-range']).toBe(
      `bytes ${offset}-${track.body.fileSizeBytes - 1}/${track.body.fileSizeBytes}`,
    );
    expect(ranged.headers()['accept-ranges']).toBe('bytes');
  } finally {
    await launched.close();
  }
});

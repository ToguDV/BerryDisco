const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('berrydisco.server_origin', 'http://127.0.0.1:4173');
    localStorage.setItem('berrydisco.refresh_token', 'r');
    localStorage.setItem('berrydisco.device_id', '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0099');
  });
  const track = { id: 't1', title: 'One', albumId: 'al1', albumTitle: 'One', albumArtistId: 'ar1', albumArtistName: 'A', artists: [{ id: 'ar1', name: 'A' }], genreId: null, genreSlug: null, genreName: null, trackNo: 1, discNo: 1, year: 2024, durationMs: 372000, codec: 'flac', container: 'flac', bitrateKbps: 1411, bitrateMode: 'lossless', sampleRateHz: 44100, channels: 2, fileSizeBytes: 1, sha256: 'a'.repeat(64), metadataConfidence: 'high', playCount: 1, lastPlayedAt: null, addedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', hasCover: false };
  await page.route('**/api/v1/**', async (route) => {
    const u = new URL(route.request().url());
    const json = (b) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.pathname.endsWith('/auth/refresh')) return json({ accessToken: 'a', tokenType: 'Bearer', expiresIn: 900, refreshToken: 'r2', refreshExpiresIn: 1, user: { id: 'u1', email: 'o@x', displayName: 'Owner' } });
    if (u.pathname.endsWith('/auth/me')) return json({ id: 'u1', email: 'o@x', displayName: 'Owner' });
    if (u.pathname.endsWith('/server/info')) return json({ name: 'pi5.lan', version: '1', apiVersion: 'v1', capabilities: [] });
    if (u.pathname.endsWith('/server/stats')) return json({ trackCount: 3 });
    if (u.pathname.endsWith('/tracks')) return json({ items: [track, { ...track, id: 't2', title: 'Two' }, { ...track, id: 't3', title: 'Three' }], nextCursor: null });
    return json({ items: [], nextCursor: null });
  });
  await page.goto('http://127.0.0.1:4173/library');
  await page.waitForTimeout(2000);
  console.log(await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-testid^="track-row"]')].map((el) => { const r = el.getBoundingClientRect(); return { id: el.dataset.testid, h: Math.round(r.height), y: Math.round(r.y) }; });
    const badge = document.querySelector('[data-testid=library-badge]');
    return { rows, badge: badge ? Math.round(badge.getBoundingClientRect().height) : null };
  }));
  await browser.close();
})();

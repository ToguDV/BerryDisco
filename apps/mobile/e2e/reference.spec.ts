import { expect, test } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';

/**
 * Captures the Android reference frames from `design/mockup.html` with the same browser and
 * viewport as `design.spec.ts`, so the two sets of PNGs can be compared without a scaling
 * excuse. This is the "desired design" side of the visual check.
 *
 * Output: `e2e/screens/reference-01-connect.png` … `reference-04-upload.png`.
 */
test('reference frames — Android section of the mockup', async ({ page }) => {
  const url = pathToFileURL(resolve(process.cwd(), '../../design/mockup.html')).toString();
  await page.goto(url);
  // The specimen's section nav is sticky; a stitched element screenshot would paint it over the
  // frame. It is page chrome, not part of the screen being compared.
  await page.addStyleTag({ content: '.spec-nav{display:none !important}' });
  await expect(page.locator('#android h2').first()).toContainText('Android');
  const screens = page.locator('#android .screen');
  const count = await screens.count();
  expect(count).toBe(4);
  const names = ['reference-01-connect', 'reference-02-library', 'reference-03-now-playing', 'reference-04-upload'];
  for (let index = 0; index < count; index += 1) {
    const screen = screens.nth(index);
    await screen.scrollIntoViewIfNeeded();
    // Element screenshots stitch the page and mis-place this specimen's sticky chrome; a
    // viewport clip of the same box is exact once the element is at the top of the page.
    const box = await screen.boundingBox();
    if (!box) throw new Error(`reference frame ${index} has no box`);
    await page.screenshot({
      path: join(__dirname, 'screens', `${names[index]}.png`),
      clip: { x: box.x, y: box.y, width: box.width, height: box.height },
    });
  }
});

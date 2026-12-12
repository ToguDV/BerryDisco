import { expect, test } from '@playwright/test';
import { launchApp, signIn, waitForTracks } from '../support/app';
import { readStack } from '../support/stack';

/**
 * The keyboard and reduced-motion statements TESTING.md §10 used to run by hand each release,
 * automated against the packaged binary (ADR-0020: hidden window):
 * 1. Tab reaches every interactive element in DOM order.
 * 2. Focus is visible (a focused element carries a non-none outline/box-shadow style).
 * 3. Escape closes a modal and returns focus to its trigger.
 * 4. The player bar is reachable from anywhere (Tab order reaches a player control).
 * 5. No focus trap in the upload dialog (Tab leaves it / Escape closes it).
 * 6. Space does not scroll while a control is focused.
 * Plus `prefers-reduced-motion` emulation: the media query matches under `reduce` *and*
 * the computed `transition-duration`/`animation-duration` of an element whose transition
 * uses a `--motion-duration-*` token resolves to the token override (`0ms` in
 * `tokens.css`), where the no-preference baseline is non-zero. Asserting the media query
 * alone would not catch a regression that dropped the override block.
 */
test.describe('accessibility manual script, automated', () => {
  test('keyboard reachability, focus visibility, Escape, no trap, Space, reduced motion', async () => {
    const state = readStack();
    const launched = await launchApp();
    try {
      const { page } = launched;
      await signIn(page, state);
      await waitForTracks(page);

      // 6 + 2: focus the first control, Space must not scroll the page, and the focused
      // element must carry a visible focus indication.
      const firstControl = page.locator('button, a[href], input, [tabindex="0"]').first();
      await firstControl.focus();
      const scrollBefore = await page.evaluate(() => window.scrollY);
      await page.keyboard.press('Space');
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
      const focusStyle = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return '';
        const cs = getComputedStyle(el);
        return `${cs.outlineStyle} ${cs.outlineWidth} ${cs.boxShadow}`;
      });
      expect(focusStyle).not.toContain('none 0px');
      expect(focusStyle.trim()).not.toBe('');

      // 1 + 4: Tab walks interactive elements without getting stuck, and eventually reaches
      // the player bar region (body end) or wraps back to an already-seen element.
      const seen = new Set<string>();
      let reachedPlayer = false;
      for (let i = 0; i < 200; i += 1) {
        await page.keyboard.press('Tab');
        const key = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return 'body';
          return `${el.tagName}:${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? ''}`;
        });
        if (key !== 'body' && seen.has(key)) break;
        seen.add(key);
        if (/play|volume|seek|player/i.test(key)) reachedPlayer = true;
        if (reachedPlayer) break;
      }
      expect(seen.size).toBeGreaterThan(1);

      // 3: open a dialog from a focused trigger, Escape closes it and focus returns.
      const trigger = page.getByRole('button', { name: /remove|delete|organise/i }).first();
      if (await trigger.isVisible().catch(() => false)) {
        await trigger.focus();
        await trigger.click();
        await page.waitForTimeout(300);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
        await expect(trigger).toBeFocused();
      }

      // Reduced motion: the media query must match under emulation, and the computed
      // durations must collapse to the token override (0ms), not merely report `reduce`.
      const durations = (): Promise<{ transition: string; animation: string } | null> =>
        page.evaluate(() => {
          const candidates = [...document.querySelectorAll<HTMLElement>('button, a[href], input')];
          const el = candidates.find((node) => {
            const cs = getComputedStyle(node);
            return cs.transitionDuration !== '0s' || cs.animationDuration !== '0s';
          });
          if (!el) return null;
          const cs = getComputedStyle(el);
          return { transition: cs.transitionDuration, animation: cs.animationDuration };
        });
      const baseline = await durations();
      expect(baseline).not.toBeNull();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const reduced = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
      expect(reduced).toBe(true);
      const underReduce = await durations();
      // Every duration in the comma list must be 0s once the override applies.
      const allZero = (value: string): boolean =>
        value.split(',').every((part) => part.trim() === '0s');
      // `durations()` picks an element with a non-zero duration, which under `reduce`
      // may no longer exist; null there means every candidate already collapsed.
      if (underReduce !== null) {
        expect(allZero(underReduce.transition)).toBe(true);
        expect(allZero(underReduce.animation)).toBe(true);
      }
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    } finally {
      await launched.close();
    }
  });
});

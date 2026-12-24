import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { NodeResult, Result } from 'axe-core';

/**
 * The desktop accessibility gate (`docs/qa/TESTING.md` §9).
 *
 * Every journey ends on a stable screen and calls `expectAccessible`. The rule set is the four
 * tags §10 names — `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` (the last also covers
 * `label-content-name-mismatch`, WCAG 2.5.3) — and the failure threshold is the one §10
 * states: **zero critical or serious** violations. `moderate` and `minor` findings are attached to
 * the test as an annotation (so they show up in the HTML report and can be filed against an
 * issue) rather than failing the build, which is the same split the document describes.
 *
 * `@axe-core/playwright` injects axe through `page.evaluate`, not through a `<script>` element, so
 * the renderer's `script-src 'self'` CSP (`src/shared/csp.ts`) does not block it. Colour contrast
 * is computed from the live canvas, which is why this must run in the app rather than in jsdom.
 *
 * `setLegacyMode(true)` is mandatory here, not a preference: axe's default multi-frame path ends in
 * `axe.finishRun` on a new blank page, and Playwright's Electron context cannot open one — the run
 * dies with `browserContext.newPage: Protocol error (Target.createTarget): Not supported`. Legacy
 * mode runs `axe.run` inside the page and the only thing it gives up is cross-origin frame
 * analysis, of which this renderer has none: `default-src 'none'` and `frame-ancestors 'none'` mean
 * there is nothing to frame.
 */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const BLOCKING_IMPACTS = new Set(['critical', 'serious']);

export interface AccessibilityFinding {
  id: string;
  impact: string | null;
  help: string;
  targets: Array<NodeResult['target']>;
}

function describe(finding: Result): AccessibilityFinding {
  return {
    id: finding.id,
    impact: finding.impact ?? null,
    help: finding.help,
    targets: finding.nodes.map((node) => node.target),
  };
}

/** `impact` is optional in axe's types, so the check is a predicate rather than an inline filter. */
function isBlocking(violation: Result): boolean {
  return violation.impact !== undefined && violation.impact !== null && BLOCKING_IMPACTS.has(violation.impact);
}

/** Fails on a critical or serious violation; annotates the rest. `screen` names the state. */
export async function expectAccessible(page: Page, screen: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).setLegacyMode(true).analyze();

  const blocking = results.violations.filter(isBlocking).map(describe);
  const advisory = results.violations.filter((violation) => !isBlocking(violation)).map(describe);

  if (advisory.length > 0) {
    test.info().annotations.push({
      type: 'axe:advisory',
      description: `${screen}: ${JSON.stringify(advisory)}`,
    });
  }

  expect(blocking, `axe found critical or serious violations on "${screen}"`).toEqual([]);
}

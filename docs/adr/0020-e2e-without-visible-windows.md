# 0020 — Run the desktop E2E journeys without a visible window

- **Status:** Accepted (2026-12-07)
- **Date:** 2026-12-07
- **Affects:** `apps/desktop/src/main/index.ts`, `apps/desktop/e2e/support/app.ts`,
  `docs/qa/TESTING.md`, `.github/workflows/ci.yml`
- **Amends:** [0010](0010-testing-and-ci-gates.md). The E2E layer still runs the same twelve
  tests against the packaged binary; the window is no longer mapped on the machine running the
  suite.

## Context

`pnpm test:e2e:desktop` builds the unpacked Linux binary and Playwright launches it once per
test (`apps/desktop/e2e/support/app.ts`, `workers: 1`). The binary creates a 1280 × 800
`BrowserWindow` and shows it on `ready-to-show`, so every launch maps a real window on the display
of whatever machine runs the suite. On CI that display is `xvfb-run`'s virtual framebuffer and
nobody sees it; when the maintainer runs the same command on their workstation, the display is
their desktop and a window takes focus for each of the twelve launches. A window that is on
screen is also an input target: a stray click or a focus steal is an action the suite never
intended, and the failure is not necessarily a red test.

The host constraint is concrete. It runs X11 `:0`, has no `xvfb` or `xvfb-run` installed and
`sudo -n true` fails, so installing the CI dependency there is not an available answer. The
tests also assert media progression (`play`, `seek`), a seek by clicking a slider at a position,
and keyboard input in dialogs (`upload`, `tag-edit`, `delete`), so a hiding mechanism has to keep
layout, timers and Playwright's CDP input working; a window that never paints would trade one
problem for several.

## Options considered

Measured on this host: Electron 45.6.1, Linux 7.0.0-38-generic, X11 `:0`, the packaged binary,
and `wmctrl -l` / `xwininfo -root -tree` as the observation.

| Option | Pros | Cons |
| --- | --- | --- |
| A — `xvfb-run -a pnpm test:e2e:desktop` locally, as CI does | Exact parity with CI; no application code | `xvfb` and `xvfb-run` are not installed on this host and cannot be installed without a password; it adds a system package as a prerequisite for running the suite on any workstation |
| B — Electron `--headless` | One flag, no code | Measured: `berrydisco --headless` still mapped a 1280 × 800 `BerryDisco` window and `wmctrl -l` listed it (`0x06600004 0 togu BerryDisco`). Electron has no headless application mode; `--headless` belongs to Chromium's browser shell |
| C — Visible window, with "do not touch the keyboard" discipline | Zero code | Relies on a person not clicking or focusing anything for the length of the run; focus changes are real application events here (`blur` flushes telemetry in the main process), so normal desktop use becomes an untracked test input |
| D — Hidden window through a second test seam | No new dependency, same packaged binary and the same GTK/X11 path, no mapped window | An X11 window object still exists, unmapped; a display is still required, and OS focus/blur is never exercised |
| E — `--ozone-platform=headless` | Measured: no window in `wmctrl -l` and no window in `xwininfo -root -tree`; `requestAnimationFrame` ran 31 times in 500 ms and `fill` + `Tab` worked | A Chromium platform switch outside Electron's documented API that changes the rendering path under test from the shipped GTK/X11 one to Ozone's headless platform; launching without any `DISPLAY` was not measured |

Option D was measured with the seam in place and `BERRYDISCO_E2E_WINDOW=hidden`: `wmctrl -l`
stayed empty across the run, the page reported `visibilityState: visible` with `document.hasFocus()`
true, 71 `requestAnimationFrame` callbacks ran in 500 ms, and filling the server field and pressing
`Tab` completed in 24 ms. Both X11 windows the process owns (`BerryDisco` 1280 × 800 and a 10 × 10
helper) report `Map State: IsUnMapped`, which is why the window manager never lists them.

## Decision

The desktop E2E suite runs with the window hidden, through option D. The launcher sets
`BERRYDISCO_E2E_WINDOW=hidden` for every launch; `apps/desktop/src/main/index.ts` skips the
`ready-to-show` → `show()` call when it reads that value and sets `backgroundThrottling: false`
for that window. Throttling is part of the decision, not an optimization: Chromium backgrounded a
hidden page would pause `requestAnimationFrame` and throttle timers, which Playwright's
actionability checks and the media assertions depend on. The launcher also asserts that no window
reports `isVisible()` after the first page loads, so a seam that stops reaching the application
fails at the next launch instead of putting a window on the desk.

`BERRYDISCO_E2E_WINDOW=visible` is the escape hatch for watching a test while debugging; it is
not a supported user option. The seam has the same shape and the same status as
`BERRYDISCO_USER_DATA_DIR`.

**Trade-off accepted:** a test-only branch in the main process and an unmapped X11 window that
still needs a display, in exchange for a suite that can run on the maintainer's desktop without a
window, a focus steal or a click target. CI keeps `xvfb-run`, because the GTK window object still
needs an X server even when it is never shown. No test is skipped and no assertion is loosened.

## Consequences

**Positive**
- `pnpm test:e2e:desktop` can run on a working desktop; the twelve tests and the packaged
  binary are unchanged.
- CI needs no change: `xvfb-run -a pnpm test:e2e:desktop` still supplies the display the GTK
  window object needs, and the launcher sets the same hidden mode there.
- The hidden page keeps painting and scheduling, so the media and slider tests observe the
  same renderer as before.

**Negative / accepted costs**
- The suite still requires a display; this ADR does not make Electron run without one.
- OS-level focus, `blur` and minimize/restore are not exercised by the suite. The `blur` telemetry
  flush in `apps/desktop/src/main/index.ts` and the `visibilitychange` flush in
  `apps/desktop/src/renderer/src/components/PlayerBar.tsx` have no E2E coverage (they had none
  before).
- `BERRYDISCO_E2E_WINDOW` is read by the packaged binary. A user who sets it gets a window that
  never opens; like the user-data seam, it is a test hook and not a documented option.
- The launcher's `isVisible()` check is a tripwire for a seam that does not arrive. The proof that
  no window is mapped is external (`wmctrl`, `xwininfo`), not the application's own report.
- **A window that is never composited is slower to test.** Measured on this host, same binary and
  same commit: the `play` journey takes 2.0 s with `BERRYDISCO_E2E_WINDOW=visible` and 9.7 s with
  the window hidden, and the whole suite went from 46 s to 2.6 min. Option E is not faster (10.8 s
  for the same journey), so the cost is the renderer running without a composited window — media
  progression and `app.close()` (4 s per launch, against 61 ms when the window was shown) — not
  the seam. A faster suite would need one app instance shared by several journeys, which is an
  architectural change to the harness and its own ADR.

**Follow-up work**
- If a test ever needs OS focus or window visibility, run it explicitly with
  `BERRYDISCO_E2E_WINDOW=visible` and record it in `docs/qa/TESTING.md` §7.3, rather than making
  the default hidden mode a claim it does not keep.
- If the suite must run without any display, measure option E without `DISPLAY` before adopting
  it; do not assume the flag is supported because it starts under X.

## Revisit if

Electron ships a supported headless application mode, a test starts depending on focus, blur or
window visibility, or the hidden window is seen to stall timers or media on a supported Electron
version. A hang that only appears in the hidden mode is evidence that
`backgroundThrottling: false` is no longer sufficient, not a reason to show the window by default.

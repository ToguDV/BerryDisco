# 0017 — Virtualised upload list in the desktop renderer

- **Status:** Accepted
- **Date:** 2026-12-08
- **Affects:** `apps/desktop`

## Context

Dropping a folder of hundreds of songs into the desktop client made the upload drawer crawl. The
engine emitted a new snapshot every 180 ms (5.5 per second) while bytes moved, and the renderer
treated each snapshot as a new page:

1. Every row was in the DOM. `UploadDrawer` mapped `rows` inline, one `<li>` per file with 15–19
   nodes inside it, so a 1039-file selection was ~15k–19k nodes, all re-created on every emit.
   The renderer has no `memo()` and no React Compiler (`electron.vite.config.ts` registers
   `react()` only).
2. Ten O(n) passes per snapshot: five `filter`/`reduce` calls building the counts, two more in
   `lib/upload-copy.ts`, one in `useUploads.tsx`, plus the render.
3. One context carried rows *and* actions, so every consumer re-rendered 5.5 times a second
   behind the scrim: the whole route tree, the topbar, and the sidebar with up to 200 playlist
   links.
4. Every snapshot was a brand-new array of brand-new row objects, so no memo could bail out by
   identity — and `rows = query.data ?? []` allocated an empty array per render on top of that.
5. `.upload-bar i` transitioned `width`: a layout property, re-laid-out once per tick per row.

The requirement is a drawer that stays smooth at 1000+ rows, keeps the existing row markup and
copy (`design/DESIGN.md` §5.3), keeps the footer's counts correct for the whole selection, and
adds as little code as possible.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. Hand-rolled windowing (render the slice for `scrollTop / 84`, fixed row height) | No dependency; ~40 lines | Rows are not a fixed height: an error line turns a 76 px row into 98 px, so a fixed height either clips the error or reserves space for all rows. Scroll anchoring on removal, `scrollTop` clamping, focus rescue and re-measure are the expensive part, and they are exactly what the library already does. |
| B. `react-window` / `@tanstack/react-window` | Small, mature, popular | Neither measures variable heights without `VariableSizeList` + a hand-maintained size cache; the cache is the rows-are-fixed assumption again, and keeping it in sync with streamed progress means a second source of truth for row geometry. |
| C. Render everything, add `memo()` only | No dependency, smallest diff | Rejected: the floor is the DOM, not reconciliation. 15k–19k nodes stay in the document and the browser still pays layout for each progress tick, even if React skips the component. |
| **D. `@tanstack/react-virtual` with `measureElement`** | Measures real heights after render, so the error line and any future row content are free; `getItemKey` keeps scroll position stable when rows are removed; one dependency, 3.14, no peer beyond React | Rows must keep stable ids, and a focused control can be unmounted by scrolling, which needs an explicit focus rule (§ Decision 4). |

## Decision

The drawer's `<ul class="upload-list">` is virtualised with `@tanstack/react-virtual`
(`useVirtualizer`) **always** — for two rows as well as for two thousand. A 200-row threshold
(DESIGN.md's earlier wording) would mean two code paths, one of which is only exercised by the
users who already have the slow case; the e2e journeys with two and three rows prove the small
path renders through the same code.

1. **Structure.** `.drawer-body` is the scroll container (`ref`), the `<ul>` is a spacer of
   `getTotalSize()` height, each `<li data-index data-row-id>` is absolutely positioned by
   `translateY(item.start)` and measured with `measureElement`. `estimateSize: () => 84`
   (76 px row + the 8 px `space.2` gap), `overscan: 8`, `getItemKey: (index) => rows[index].id`.
   The gap is `padding-bottom: var(--space-2)` on the `<li>`, so it is inside the measured height
   and no second place writes spacing down.
2. **Row identity.** `UploadRowItem` is `memo` with an explicit comparator over the fields it
   renders (`id`, `status`, `filename`, `sizeBytes`, `receivedBytes`, `progress`, `errorCode`,
   `trackId`, `trackTitle`, `existingTrackId`) plus the four handlers, which the drawer keeps
   stable with `useCallback`. Identity is useless here: the engine rebuilds every row object on
   every emit and recomputes `retryAfterMs`.
3. **Context split.** Actions (stable), rows (drawer only), summary numbers (one pass), and
   `activeCount` as a primitive for the topbar and sidebar badges. `App.tsx` builds the route
   tree once and the sidebar keeps its playlist links behind a memo boundary.
4. **Focus.** A focused Cancel/Retry button unmounts when its row leaves the window, so focus is
   returned to the list container (`tabIndex={-1}`) when the active element disappears with the
   row. There is no per-row live region; the footer remains the single summary.
5. **Progress.** `scaleX()` on a `width: 100%` fill with `transform-origin: left`, so a tick
   composites instead of re-laying-out the row. Duration stays `motion.duration.instant`.

## Consequences

- One new runtime dependency in `apps/desktop` (`@tanstack/react-virtual`), which brings
  `@tanstack/virtual-core`. It is renderer-only; the main process and the IPC contract are
  unchanged.
- Rows need a stable `id` and must render their own height. `UploadRow.id` is already the server's
  id and a row never moves once created (`design/DESIGN.md` §5.3 point 2), so this is a property
  the list already had; it is now load-bearing.
- The drawer's DOM holds the rows in view, so anything that inspects every row (the footer, the
  bulk actions, tests that count rows) must read `rows`, never the DOM. The e2e journeys count
  `listitem`s for two and three file selections, which is inside one window.
- A row's measured height is read after paint. If a row's content changes height without
  `measureElement` seeing a new `data-index`, the list drifts — the error line is the only such
  case today and it is measured on the same element.

## What this does not solve

- The engine still builds a new array of new row objects per emit
  (`useUploads.tsx` / the main process). The comparator absorbs it, but the allocation and the
  O(n) walk in the main process remain.
- The footer still reads every row (it must: its counts are for the whole selection). It is one
  pass, but it is O(n) per snapshot by definition.
- Progress still arrives at 5.5 snapshots per second for the whole queue. The client does not
  coalesce them further; on a very large selection the win is bounded by that frequency, not by
  the DOM.
- Only the list and the tracks table are virtualised. Every other long surface (the albums
  grid, the queue panel, the artist and genre lists) still renders whole; the tracks table
  adopted this decision later, with spacer rows rather than a grid rewrite because
  `table-layout: fixed`, the sticky `thead` and the responsive column rules are worth keeping.

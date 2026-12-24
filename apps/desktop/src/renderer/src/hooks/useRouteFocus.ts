import { useEffect, useRef, useState, type RefObject } from 'react';
import { documentTitle, routeTitleForPath } from '../lib/route-title';

export interface RouteFocusOptions {
  pathname: string;
  /** The scroll container (`.app-main`). */
  scrollRef: RefObject<HTMLElement | null>;
  /** The route content container (`<main>`). */
  contentRef: RefObject<HTMLElement | null>;
}

/**
 * Route change focus + announcement (`design/DESIGN.md` §6.2):
 * - scroll resets instantly to the top (never smooth),
 * - focus moves to the route's `<h1>` (or `<main>` while a detail page loads), with
 *   `preventScroll` so the scroll reset stays authoritative,
 * - `document.title` and a polite live region announce the new screen once.
 *
 * Async detail headings update the title when they arrive; only navigation announces them.
 * The first render (and a hash change inside the current route) leaves focus where it is.
 */
export function useRouteFocus({
  pathname,
  scrollRef,
  contentRef,
}: RouteFocusOptions): string {
  const [announcement, setAnnouncement] = useState('');
  const previousPath = useRef<string | null>(null);
  const pendingNavigationPath = useRef<string | null>(null);

  useEffect(() => {
    const first = previousPath.current === null;
    const samePath = previousPath.current === pathname;
    previousPath.current = pathname;

    const scroller = scrollRef.current;
    const main = contentRef.current;
    const heading = (): HTMLElement | null =>
      main?.querySelector<HTMLElement>('h1') ?? null;

    const newNavigation = !first && !samePath;
    if (newNavigation) pendingNavigationPath.current = pathname;
    // StrictMode re-runs the same effect after cleanup: keep the pending async navigation
    // semantics so the heading is still focused and announced once when it arrives.
    const navigation = newNavigation || pendingNavigationPath.current === pathname;

    if (newNavigation && scroller) {
      // Explicit `auto` rather than relying on the compositor timing: route changes cut,
      // they never animate a smooth scroll from the old screen's offset.
      scroller.scrollTop = 0;
      if (typeof scroller.scrollTo === 'function') {
        scroller.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      }
    }

    const focusHeading = (target: HTMLElement): void => {
      try {
        target.focus({ preventScroll: true });
      } catch {
        target.focus();
      }
    };

    const headingTitle = (target: HTMLElement | null): string =>
      target?.textContent?.trim() || routeTitleForPath(pathname);
    const currentHeading = heading();
    document.title = documentTitle(headingTitle(currentHeading));

    const observeHeading = (
      onReady: (found: HTMLElement) => void,
    ): (() => void) | undefined => {
      if (!main || typeof MutationObserver === 'undefined') return undefined;
      const observer = new MutationObserver(() => {
        const found = heading();
        if (!found) return;
        observer.disconnect();
        onReady(found);
      });
      observer.observe(main, { childList: true, subtree: true });
      return () => observer.disconnect();
    };

    if (!navigation) {
      // Deep links still get the final title once the detail heading renders, but focus and
      // the live region keep the initial-load/hash-change behaviour (no focus steal, no
      // announcement).
      if (!currentHeading) {
        return observeHeading((found) => {
          document.title = documentTitle(headingTitle(found));
        });
      }
      return;
    }

    if (currentHeading) {
      pendingNavigationPath.current = null;
      focusHeading(currentHeading);
      setAnnouncement(headingTitle(currentHeading));
      return;
    }

    if (main) focusHeading(main);

    const stopObserving = observeHeading((found) => {
      pendingNavigationPath.current = null;
      document.title = documentTitle(headingTitle(found));
      setAnnouncement(headingTitle(found));
      if (document.activeElement === main || document.activeElement === document.body) {
        focusHeading(found);
      }
    });
    if (!stopObserving) {
      pendingNavigationPath.current = null;
      // No observer available: announce the route fallback once rather than staying silent.
      setAnnouncement(routeTitleForPath(pathname));
    }
    return stopObserving;
  }, [contentRef, pathname, scrollRef]);

  return announcement;
}

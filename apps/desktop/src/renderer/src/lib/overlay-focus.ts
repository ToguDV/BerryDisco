import { useEffect, useRef, type RefObject } from 'react';

/**
 * Focus containment, background inertness and focus restoration for the shell's overlays
 * (`design/DESIGN.md` §6.2). Dialogs, drawers, Now Playing, the command palette and the
 * mobile sidebar all register here instead of each carrying a slightly different Tab trap.
 *
 * The stack matters: a confirmation opened from the track panel is the top layer, owns
 * Escape/Tab, and restores focus to its trigger; the panel underneath stays open and
 * background inertness returns to it when the dialog closes (`Modal` portals to body, other
 * overlays live inside `.app`, so inertness is computed relative to the top layer's branch).
 */

interface Layer {
  id: symbol;
  getContainer: () => HTMLElement | null;
  onEscapeRef: { current: ((event: KeyboardEvent) => void) | undefined };
  previousFocus: HTMLElement | null;
  restoreFocusRef: { current: (() => HTMLElement | null | undefined) | undefined };
  inertBackground: boolean;
}

export interface OverlayFocusOptions {
  active: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onEscape?: (event: KeyboardEvent) => void;
  /** Target focused on activation. Defaults to the first focusable descendant, then the container. */
  initialFocus?: () => HTMLElement | null | undefined;
  /** Fallback when the element that opened the layer is gone or not focusable on close. */
  restoreFocus?: () => HTMLElement | null | undefined;
  /** Set false for non-modal layers that should not inert their siblings. */
  inertBackground?: boolean;
}

const layers: Layer[] = [];
let listening = false;

/** Elements this manager set `inert`/`aria-hidden` on, with what they had before. */
const inerted = new Map<
  HTMLElement,
  { inert: boolean; ariaHidden: string | null }
>();

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function isUsableFocusable(element: HTMLElement): boolean {
  if (element.hasAttribute('disabled')) return false;
  if (element.getAttribute('aria-hidden') === 'true') return false;
  if (element.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
  return true;
}

export function focusableWithin(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isUsableFocusable,
  );
}

function focusElement(element: HTMLElement | null | undefined): boolean {
  if (!element || !element.isConnected) return false;
  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
  return document.activeElement === element;
}

function topLayer(): Layer | undefined {
  return layers[layers.length - 1];
}

function clearInert(): void {
  for (const [element, previous] of inerted) {
    if (previous.inert) element.setAttribute('inert', '');
    else element.removeAttribute('inert');
    if (previous.ariaHidden === null) element.removeAttribute('aria-hidden');
    else element.setAttribute('aria-hidden', previous.ariaHidden);
  }
  inerted.clear();
}

function inertElement(element: HTMLElement): void {
  if (!inerted.has(element)) {
    inerted.set(element, {
      inert: element.hasAttribute('inert'),
      ariaHidden: element.getAttribute('aria-hidden'),
    });
  }
  element.setAttribute('inert', '');
  element.setAttribute('aria-hidden', 'true');
}

/**
 * Mark every branch outside the top layer inert: siblings along the ancestor chain up to
 * `<body>`. For a non-portalled overlay inside `.app` that leaves the overlay and its scrim
 * active and makes the shell/dock inert; for a portalled modal it makes `.app` itself inert.
 */
function applyBackgroundInert(layer: Layer | undefined): void {
  clearInert();
  if (!layer || !layer.inertBackground) return;
  const container = layer.getContainer();
  if (!container) return;
  let branch: Element = container;
  while (branch.parentElement) {
    const parent = branch.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === branch) continue;
      // A drawer's backdrop is a sibling passed next to the dialog, not background: it must
      // stay clickable so pointer users can dismiss the drawer by clicking the dimmed area.
      if (sibling instanceof HTMLElement && sibling.matches('.overlay-scrim')) continue;
      if (sibling instanceof HTMLElement) inertElement(sibling);
    }
    branch = parent;
    if (parent === document.body) break;
  }
}

function refreshBackground(): void {
  applyBackgroundInert(topLayer());
}

function focusInitial(layer: Layer): void {
  const container = layer.getContainer();
  if (!container) return;
  const first = focusableWithin(container)[0];
  if (first && focusElement(first)) return;
  focusElement(container);
}

function focusLayerInitial(layer: Layer, preferred?: HTMLElement | null): void {
  const container = layer.getContainer();
  if (!container) return;
  if (preferred && container.contains(preferred) && focusElement(preferred)) return;
  focusInitial(layer);
}

function onDocumentKeyDown(event: KeyboardEvent): void {
  const layer = topLayer();
  if (!layer) return;
  const container = layer.getContainer();
  if (!container) return;

  if (event.key === 'Escape') {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    layer.onEscapeRef.current?.(event);
    return;
  }

  if (event.key !== 'Tab') return;
  const focusable = focusableWithin(container);
  if (focusable.length === 0) {
    event.preventDefault();
    focusElement(container);
    return;
  }
  const active = document.activeElement;
  const index = active instanceof HTMLElement ? focusable.indexOf(active) : -1;
  if (event.shiftKey) {
    if (index <= 0) {
      event.preventDefault();
      focusElement(focusable[focusable.length - 1]);
    }
  } else if (index === -1 || index === focusable.length - 1) {
    event.preventDefault();
    focusElement(focusable[0]);
  }
}

function onDocumentFocusIn(event: FocusEvent): void {
  const layer = topLayer();
  if (!layer) return;
  const container = layer.getContainer();
  if (!container) return;
  const target = event.target;
  if (target instanceof Node && container.contains(target)) return;
  const focusable = focusableWithin(container);
  if (focusable.length > 0) focusElement(focusable[0]);
  else focusElement(container);
}

function startListening(): void {
  if (listening) return;
  listening = true;
  document.addEventListener('keydown', onDocumentKeyDown, true);
  document.addEventListener('focusin', onDocumentFocusIn, true);
}

function stopListening(): void {
  if (!listening) return;
  listening = false;
  document.removeEventListener('keydown', onDocumentKeyDown, true);
  document.removeEventListener('focusin', onDocumentFocusIn, true);
}

function removeLayer(layer: Layer): void {
  const index = layers.indexOf(layer);
  if (index < 0) return;
  const wasTop = index === layers.length - 1;
  layers.splice(index, 1);
  if (layers.length === 0) stopListening();
  clearInert();
  refreshBackground();
  if (!wasTop) return;
  const previous = layer.previousFocus;
  const fallback = layer.restoreFocusRef.current?.() ?? null;
  if (focusElement(previous)) return;
  if (focusElement(fallback)) return;
}

/** Test seam: drop any leftover stack/inert state between suites. */
export function resetOverlayFocusForTests(): void {
  layers.length = 0;
  stopListening();
  clearInert();
}

export function useOverlayFocus(options: OverlayFocusOptions): void {
  const { active, containerRef, inertBackground = true } = options;
  const onEscapeRef = useRef(options.onEscape);
  onEscapeRef.current = options.onEscape;
  const initialFocusRef = useRef(options.initialFocus);
  initialFocusRef.current = options.initialFocus;
  const restoreFocusRef = useRef(options.restoreFocus);
  restoreFocusRef.current = options.restoreFocus;

  useEffect(() => {
    if (!active) return;
    const current = containerRef.current;
    if (!current) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    const layer: Layer = {
      id: Symbol('overlay'),
      getContainer: () => containerRef.current,
      onEscapeRef,
      previousFocus,
      restoreFocusRef,
      inertBackground,
    };
    layers.push(layer);
    startListening();
    refreshBackground();
    const preferred = initialFocusRef.current?.() ?? null;
    focusLayerInitial(layer, preferred);
    return () => {
      removeLayer(layer);
    };
  }, [active, containerRef, inertBackground]);
}

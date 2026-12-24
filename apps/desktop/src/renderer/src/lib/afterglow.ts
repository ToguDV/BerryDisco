import { useEffect, useState } from 'react';
import { useUi } from '../store/ui';

export type Accent = 'berry' | 'iris' | 'aqua' | 'gold' | 'blue' | 'lime';

const ACCENT_TO_TOKEN: Record<Accent, string> = {
  berry: 'berry',
  iris: 'violet',
  aqua: 'teal',
  gold: 'gold',
  blue: 'blue',
  lime: 'lime',
};

const ACCENT_ORDER: readonly Accent[] = ['berry', 'iris', 'aqua', 'gold', 'blue', 'lime'];

/** Deterministic accent per entity id so a coverless library still reads as a wall of colour. */
export function accentForSeed(seed: string | null | undefined): Accent {
  if (!seed) return 'berry';
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return ACCENT_ORDER[hash % ACCENT_ORDER.length] ?? 'berry';
}

/** A token reference — never a literal colour — for a data-driven CSS custom property. */
export function accentToken(accent: Accent, shade: '300' | '400' | '500' | '600' = '500'): string {
  const group = ACCENT_TO_TOKEN[accent];
  return `var(--color-accent-${group}-${shade})`;
}

export function accentPair(seed: string | null | undefined): { a: string; b: string } {
  const accent = accentForSeed(seed);
  const secondary: Accent =
    accent === 'berry' ? 'iris' : accent === 'iris' ? 'blue' : accent === 'aqua' ? 'blue' : accent === 'gold' ? 'berry' : accent === 'blue' ? 'iris' : 'aqua';
  return { a: accentToken(accent, '500'), b: accentToken(secondary, '500') };
}

export function greetingLine(now: Date = new Date()): string {
  const hour = now.getHours();
  const greeting = hour >= 18 ? 'Good evening' : hour >= 12 ? 'Good afternoon' : 'Good morning';
  const weekday = now.toLocaleDateString('en-US', { weekday: 'long' });
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return `${greeting} · ${weekday} ${time}`;
}

export function relativeDaysLabel(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return 'never played';
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return 'never played';
  const days = Math.max(0, Math.floor((now.getTime() - then.getTime()) / 86_400_000));
  if (days <= 0) return 'today';
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

export function monthWindow(now: Date = new Date()): { from: string; to: string } {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const to = new Date(now.getTime());
  return { from: from.toISOString(), to: to.toISOString() };
}

export interface AmbientPalette {
  a: string;
  b: string;
}

/**
 * Optional artwork-derived ambient palette. A cover loaded through the loopback proxy may not
 * expose canvas pixels (cross-origin); the hook then returns null and CSS falls back to the
 * tokenised accent for the entity. No literal colour lives in this file.
 */
export function useAmbientPalette(src: string | null | undefined): AmbientPalette | null {
  const [palette, setPalette] = useState<AmbientPalette | null>(null);

  useEffect(() => {
    setPalette(null);
    if (!src || typeof Image === 'undefined' || typeof document === 'undefined') return;
    let cancelled = false;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(image, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        let ar = 0;
        let ag = 0;
        let ab = 0;
        let br = 0;
        let bg = 0;
        let bb = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i] ?? 0;
          const g = data[i + 1] ?? 0;
          const b = data[i + 2] ?? 0;
          if ((i / 4) % 2 === 0) {
            ar += r;
            ag += g;
            ab += b;
          } else {
            br += r;
            bg += g;
            bb += b;
          }
        }
        const samples = (data.length / 4) * 2;
        const a = `rgb(${Math.round(ar / samples)}, ${Math.round(ag / samples)}, ${Math.round(ab / samples)})`;
        const b = `rgb(${Math.round(br / samples)}, ${Math.round(bg / samples)}, ${Math.round(bb / samples)})`;
        setPalette({ a, b });
      } catch {
        setPalette(null);
      }
    };
    image.onerror = () => undefined;
    image.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);

  return palette;
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = (): void => setReduced(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

/** Sets the topbar breadcrumb for a detail route while the page owns it. */
export function usePageCrumb(title: string | null | undefined): void {
  const setCrumb = useUi((state) => state.setCrumb);
  useEffect(() => {
    setCrumb(title ?? null);
    return () => setCrumb(null);
  }, [title, setCrumb]);
}

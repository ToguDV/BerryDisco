import { create } from 'zustand';
import type { AutoUpdateState } from '@berrydisco/contracts';

/**
 * `panel` keeps the historic overlay union so keyboard/tests stay stable: `queue` is the
 * full-screen Now Playing overlay (with the queue on its right), `upload` the importer drawer
 * and `track` the track detail drawer.
 */
export type OverlayPanel = 'queue' | 'upload' | 'track' | null;
export type Density = 'comfortable' | 'compact';

export interface Toast {
  id: number;
  message: string;
  actionLabel?: string;
  action?: () => void;
  persistent: boolean;
  /** Overrides the default 6 s / 8 s-with-action dismissal when a surface promises a specific window. */
  durationMs?: number;
}

interface UiState {
  panel: OverlayPanel;
  detailTrackId: string | null;
  paletteOpen: boolean;
  helpOpen: boolean;
  density: Density;
  motionEnabled: boolean;
  sidebarOpen: boolean;
  crumb: string | null;
  toast: Toast | null;
  autoUpdate: AutoUpdateState | null;
  openQueue: () => void;
  openUpload: () => void;
  openTrack: (trackId: string) => void;
  toggleUpload: () => void;
  closePanel: () => void;
  openPalette: () => void;
  closePalette: () => void;
  togglePalette: () => void;
  openHelp: () => void;
  closeHelp: () => void;
  toggleHelp: () => void;
  setDensity: (density: Density) => void;
  setMotionEnabled: (enabled: boolean) => void;
  toggleSidebar: () => void;
  closeSidebar: () => void;
  setCrumb: (crumb: string | null) => void;
  showToast: (
    message: string,
    options?: { persistent?: boolean; actionLabel?: string; action?: () => void; durationMs?: number },
  ) => void;
  dismissToast: () => void;
  setAutoUpdate: (state: AutoUpdateState) => void;
}

let toastId = 0;

export const useUi = create<UiState>((set, get) => ({
  panel: null,
  detailTrackId: null,
  paletteOpen: false,
  helpOpen: false,
  density: 'comfortable',
  motionEnabled: true,
  sidebarOpen: false,
  crumb: null,
  toast: null,
  autoUpdate: null,

  openQueue: () =>
    set({
      panel: get().panel === 'queue' ? null : 'queue',
      paletteOpen: false,
      detailTrackId: null,
    }),
  openUpload: () => set({ panel: 'upload', paletteOpen: false, detailTrackId: null }),
  toggleUpload: () =>
    set({
      panel: get().panel === 'upload' ? null : 'upload',
      paletteOpen: false,
      detailTrackId: null,
    }),
  openTrack: (trackId) => set({ panel: 'track', paletteOpen: false, detailTrackId: trackId }),
  closePanel: () => set({ panel: null, detailTrackId: null }),

  openPalette: () => set({ paletteOpen: true }),
  closePalette: () => set({ paletteOpen: false }),
  togglePalette: () => set({ paletteOpen: !get().paletteOpen }),
  openHelp: () => set({ helpOpen: true }),
  closeHelp: () => set({ helpOpen: false }),
  toggleHelp: () => set({ helpOpen: !get().helpOpen }),
  setDensity: (density) => set({ density }),
  setMotionEnabled: (motionEnabled) => set({ motionEnabled }),
  toggleSidebar: () => set({ sidebarOpen: !get().sidebarOpen }),
  closeSidebar: () => set({ sidebarOpen: false }),
  setCrumb: (crumb) => set({ crumb }),

  showToast: (message, options) => {
    toastId += 1;
    set({
      toast: {
        id: toastId,
        message,
        persistent: options?.persistent ?? false,
        actionLabel: options?.actionLabel,
        action: options?.action,
        durationMs: options?.durationMs,
      },
    });
  },

  dismissToast: () => set({ toast: null }),

  setAutoUpdate: (state) => set({ autoUpdate: state }),
}));

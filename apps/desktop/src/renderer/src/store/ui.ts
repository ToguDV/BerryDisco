import { create } from 'zustand';
import type { AutoUpdateState } from '@berrydisco/contracts';

export type OverlayPanel = 'queue' | 'upload' | 'track' | null;

export interface Toast {
  id: number;
  message: string;
  actionLabel?: string;
  action?: () => void;
  persistent: boolean;
}

interface UiState {
  panel: OverlayPanel;
  detailTrackId: string | null;
  toast: Toast | null;
  autoUpdate: AutoUpdateState | null;
  openQueue: () => void;
  openUpload: () => void;
  openTrack: (trackId: string) => void;
  toggleUpload: () => void;
  closePanel: () => void;
  showToast: (message: string, options?: { persistent?: boolean; actionLabel?: string; action?: () => void }) => void;
  dismissToast: () => void;
  setAutoUpdate: (state: AutoUpdateState) => void;
}

let toastId = 0;

export const useUi = create<UiState>((set, get) => ({
  panel: null,
  detailTrackId: null,
  toast: null,
  autoUpdate: null,

  openQueue: () => set({ panel: get().panel === 'queue' ? null : 'queue', detailTrackId: null }),
  openUpload: () => set({ panel: 'upload', detailTrackId: null }),
  toggleUpload: () => set({ panel: get().panel === 'upload' ? null : 'upload', detailTrackId: null }),
  openTrack: (trackId) => set({ panel: 'track', detailTrackId: trackId }),
  closePanel: () => set({ panel: null, detailTrackId: null }),

  showToast: (message, options) => {
    toastId += 1;
    set({
      toast: {
        id: toastId,
        message,
        persistent: options?.persistent ?? false,
        actionLabel: options?.actionLabel,
        action: options?.action,
      },
    });
  },

  dismissToast: () => set({ toast: null }),

  setAutoUpdate: (state) => set({ autoUpdate: state }),
}));

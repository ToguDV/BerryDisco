import { useEffect, useRef, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Upload } from 'lucide-react';
import { useFileDrop, UploadsProvider } from './hooks/useUploads';
import { useUploadSkips } from './hooks/useUploadSkips';
import {
  isFormControlTarget,
  letterShortcutForEvent,
  mediaShortcutForEvent,
  shortcutForEvent,
} from './lib/keyboard';
import { useRouteFocus } from './hooks/useRouteFocus';
import { accentForSeed } from './lib/afterglow';
import { useAutoUpdateSync, useSessionState } from './lib/session';
import { currentTrack, usePlayer } from './store/player';
import { useUi } from './store/ui';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { PlayerBar } from './components/PlayerBar';
import { NowPlaying } from './components/NowPlaying';
import { UploadDrawer } from './components/UploadDrawer';
import { TrackDetailPanel } from './components/TrackDetailPanel';
import { CommandPalette } from './components/CommandPalette';
import { ShortcutsHelp } from './components/ShortcutsHelp';
import { ResumePrompt } from './components/ResumePrompt';
import { EmptyState, ToastHost } from './components/ui';
import { GateScreen } from './pages/GateScreen';
import { HomePage } from './pages/HomePage';
import { TracksPage } from './pages/TracksPage';
import { AlbumsPage } from './pages/AlbumsPage';
import { AlbumPage } from './pages/AlbumPage';
import { ArtistsPage } from './pages/ArtistsPage';
import { ArtistPage } from './pages/ArtistPage';
import { GenresPage } from './pages/GenresPage';
import { GenrePage } from './pages/GenrePage';
import { PlaylistsPage } from './pages/PlaylistsPage';
import { PlaylistPage } from './pages/PlaylistPage';
import { NeedsReviewPage } from './pages/NeedsReviewPage';
import { SearchPage } from './pages/SearchPage';
import { StatsPage } from './pages/StatsPage';
import { OrganisePage } from './pages/OrganisePage';
import { ForYouPage } from './pages/ForYouPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { SettingsPage } from './pages/SettingsPage';

function hasMediaSession(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaSession);
}

/**
 * Global shell shortcuts (`design/DESIGN.md` §6.1), exported so the modal guard, modifier
 * guards and media-key fallback are testable without mounting every route.
 */
export function useShellShortcuts(): void {
  useEffect(() => {
    const focusSearch = (): void => {
      const searchInput = document.querySelector<HTMLInputElement>(
        '[data-search-input]:not([disabled]), .search-big input:not([disabled]), .search-inline input:not([disabled])',
      );
      if (searchInput) {
        searchInput.focus();
        searchInput.select();
        return;
      }
      document.querySelector<HTMLElement>('.tb-search')?.click();
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      const media = mediaShortcutForEvent(event);
      if (media !== null) {
        // MediaSession handlers in PlayerBar are the authoritative hardware-key path; a
        // Chromium/Windows key press can also deliver a DOM keydown, which must not run the
        // transport a second time. Keep the DOM path as the fallback where MediaSession is
        // absent, including while a modal is open.
        if (hasMediaSession()) return;
        event.preventDefault();
        const player = usePlayer.getState();
        if (media === 'toggle') player.toggle();
        else if (media === 'next') player.next();
        else if (media === 'previous') player.previous();
        else player.setPlaying(false);
        return;
      }

      if (event.defaultPrevented) return;
      const ui = useUi.getState();
      const modalOpen = Boolean(document.querySelector('.modal-scrim'));
      const commandModifier = event.metaKey || event.ctrlKey;
      const typing = isFormControlTarget(event.target);
      const helpChord =
        (event.key === '?' || (event.key === '/' && event.shiftKey)) &&
        !typing &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.repeat &&
        !event.isComposing;

      // Command palette (⌘K / Ctrl+K) is a shell action; a modal dialog owns the keyboard while open.
      if (
        commandModifier &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        if (!modalOpen) {
          event.preventDefault();
          ui.togglePalette();
        }
        return;
      }

      // The help sheet is itself a modal; `?` closes it while it is the top layer, without
      // opening help over any other dialog.
      if (
        helpChord &&
        ui.helpOpen &&
        document.querySelectorAll('.modal-scrim').length <= 1
      ) {
        event.preventDefault();
        ui.closeHelp();
        return;
      }

      // Escape is evaluated before the text-input guard: overlays must close from an input
      // or a range slider too. Registered layers handle this in capture and stop propagation;
      // this is the fallback when the hook is used without those components.
      if (
        event.key === 'Escape' &&
        !event.isComposing &&
        event.keyCode !== 229
      ) {
        if (modalOpen) return;
        if (ui.paletteOpen) {
          event.preventDefault();
          ui.closePalette();
          return;
        }
        if (ui.helpOpen) {
          event.preventDefault();
          ui.closeHelp();
          return;
        }
        if (ui.panel !== null) {
          event.preventDefault();
          ui.closePanel();
          return;
        }
        if (ui.sidebarOpen) {
          event.preventDefault();
          ui.closeSidebar();
          return;
        }
        return;
      }

      if (modalOpen) return;
      if (ui.paletteOpen) return;

      const plain = !event.altKey && !event.metaKey && !event.ctrlKey;

      // Keyboard help sheet (`?`, Shift+/ on US layouts).
      if (helpChord) {
        event.preventDefault();
        ui.toggleHelp();
        return;
      }

      // `/` focuses the route's search input and selects its existing query; on a route
      // without a search field it focuses the topbar search control (the palette).
      if (
        event.key === '/' &&
        !event.shiftKey &&
        plain &&
        !typing &&
        !event.repeat &&
        !event.isComposing
      ) {
        event.preventDefault();
        focusSearch();
        return;
      }

      // Space is play/pause everywhere except text-entry controls (including select and
      // contentEditable) and checkboxes/radios which own Space natively. Ranges are not text
      // inputs: the global shortcut still works from volume/seek sliders while their native
      // arrow/Home/End keys remain untouched below.
      const shortcut = shortcutForEvent(event);
      if (shortcut !== null) {
        event.preventDefault();
        const player = usePlayer.getState();
        if (shortcut === 'toggle') player.toggle();
        else if (shortcut === 'next') player.next();
        else if (shortcut === 'previous') player.previous();
        else player.setPlaying(false);
        return;
      }
      if (event.code === 'Space') {
        const repeating = shortcutForEvent({
          code: event.code,
          key: event.key,
          altKey: event.altKey,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          shiftKey: event.shiftKey,
          isComposing: event.isComposing,
          target: event.target,
          repeat: false,
        });
        if (repeating !== null) event.preventDefault();
        return;
      }

      const letter = letterShortcutForEvent(event);
      if (letter === 'queue') {
        event.preventDefault();
        ui.openQueue();
        return;
      }
      if (letter === 'upload') {
        event.preventDefault();
        ui.toggleUpload();
        return;
      }

      const player = usePlayer.getState();

      // M — mute/unmute, restoring the last non-zero volume.
      if (
        event.key.toLowerCase() === 'm' &&
        plain &&
        !event.shiftKey &&
        !typing &&
        !event.repeat &&
        !event.isComposing
      ) {
        event.preventDefault();
        player.toggleMute();
        return;
      }

      // Ctrl/Cmd+ArrowLeft/Right — previous/next track. Native text/range/select editing wins.
      if (
        commandModifier &&
        !event.altKey &&
        !event.shiftKey &&
        !typing &&
        !event.repeat &&
        !event.isComposing
      ) {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          player.previous();
          return;
        }
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          player.next();
          return;
        }
      }

      // Alt+ArrowUp/Down — volume ±5 %, Alt+Shift ±1 %. A focused queue row handles the
      // same chord first for reordering and stops propagation.
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !typing &&
        !event.repeat &&
        !event.isComposing &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown')
      ) {
        event.preventDefault();
        const step = event.shiftKey ? 0.01 : 0.05;
        player.setVolume(player.volume + (event.key === 'ArrowUp' ? step : -step));
        return;
      }

      // ArrowLeft/Right — seek -/+5 s, Shift -/+30 s. Native form controls keep their own
      // arrow keys, including the seek/volume range sliders and selects.
      if (
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !typing &&
        !event.repeat &&
        !event.isComposing &&
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
      ) {
        const track = currentTrack(player);
        if (!track) return;
        const duration = player.durationMs > 0 ? player.durationMs : track.durationMs;
        const delta = (event.shiftKey ? 30_000 : 5_000) * (event.key === 'ArrowRight' ? 1 : -1);
        const candidate = player.currentMs + delta;
        const nextMs =
          duration > 0 ? Math.max(0, Math.min(duration, candidate)) : Math.max(0, candidate);
        event.preventDefault();
        player.seek(nextMs);
        const audio = document.querySelector('audio');
        if (audio) audio.currentTime = nextMs / 1000;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

const ROUTES = (
  <Routes>
    <Route path="/" element={<HomePage />} />
    <Route path="/home" element={<Navigate to="/" replace />} />
    <Route path="/tracks" element={<TracksPage />} />
    <Route path="/albums" element={<AlbumsPage />} />
    <Route path="/albums/:albumId" element={<AlbumPage />} />
    <Route path="/artists" element={<ArtistsPage />} />
    <Route path="/artists/:artistId" element={<ArtistPage />} />
    <Route path="/genres" element={<GenresPage />} />
    <Route path="/genres/:genreId" element={<GenrePage />} />
    <Route path="/playlists" element={<PlaylistsPage />} />
    <Route path="/playlists/:playlistId" element={<PlaylistPage />} />
    <Route path="/needs-review" element={<NeedsReviewPage />} />
    <Route path="/search" element={<SearchPage />} />
    <Route path="/stats" element={<StatsPage />} />
    <Route path="/organise" element={<OrganisePage />} />
    <Route path="/for-you" element={<ForYouPage />} />
    <Route path="/downloads" element={<DownloadsPage />} />
    <Route path="/settings" element={<SettingsPage />} />
    <Route
      path="*"
      element={
        <EmptyState
          icon={<span className="t-title-lg">404</span>}
          title="Not found"
          action={
            <a href="#/tracks" className="b b-glass">
              All tracks
            </a>
          }
        />
      }
    />
  </Routes>
);

function Shell(): ReactNode {
  const drag = useFileDrop();
  const location = useLocation();
  const mainRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const current = usePlayer(currentTrack);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const motionEnabled = useUi((state) => state.motionEnabled);
  const density = useUi((state) => state.density);
  const panel = useUi((state) => state.panel);
  // Files the picker refused: one line per selection, never a failed row each.
  useUploadSkips();
  useAutoUpdateSync();
  useShellShortcuts();
  const routeAnnouncement = useRouteFocus({
    pathname: location.pathname,
    scrollRef: mainRef,
    contentRef,
  });

  useEffect(() => {
    document.documentElement.dataset.motion = motionEnabled ? 'on' : 'off';
  }, [motionEnabled]);

  useEffect(() => {
    const syncVisibility = (): void => {
      document.documentElement.dataset.windowHidden =
        document.visibilityState === 'hidden' ? 'true' : 'false';
    };
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => document.removeEventListener('visibilitychange', syncVisibility);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

  const accent = accentForSeed(current?.albumId ?? location.pathname);

  return (
    <div className="app" data-accent={accent} data-playing={isPlaying ? 'true' : 'false'}>
      <div className="app-amb amb-a" aria-hidden />
      <div className="app-amb amb-b" aria-hidden />
      <div className="app-shell">
        <Sidebar />
        <div className="app-main route-scroll" id="app-main" ref={mainRef}>
          <Topbar />
          <main className="screens" tabIndex={-1} ref={contentRef}>
            <div className="screen active" key={location.pathname}>
              {ROUTES}
            </div>
          </main>
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {routeAnnouncement}
          </div>
        </div>
      </div>
      <PlayerBar />
      <NowPlaying />
      <UploadDrawer />
      <TrackDetailPanel />
      <CommandPalette />
      <ShortcutsHelp />
      <ResumePrompt />
      {drag.dragging ? (
        <div className="drop-overlay" aria-hidden>
          <div className="drop-card">
            <Upload className="ic-xl" aria-hidden />
            <span className="t-title-md">Drop to add to your library</span>
            {drag.count > 0 ? <span className="t-numeric-md">{drag.count} files</span> : null}
          </div>
        </div>
      ) : null}
      {panel === 'queue' ? null : <ToastHost />}
    </div>
  );
}

export function App(): ReactNode {
  const session = useSessionState();

  if (!session) return <div className="boot" />;
  if (!session.signedIn) return <GateScreen />;

  return (
    <UploadsProvider>
      <Shell />
    </UploadsProvider>
  );
}

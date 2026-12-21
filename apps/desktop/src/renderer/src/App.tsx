import { useEffect, useMemo, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Upload } from 'lucide-react';
import { useFileDrop, UploadsProvider } from './hooks/useUploads';
import { useUploadSkips } from './hooks/useUploadSkips';
import {
  isTextInputTarget,
  letterShortcutForEvent,
  mediaShortcutForEvent,
  shortcutForEvent,
} from './lib/keyboard';
import { useAutoUpdateSync, useSessionState } from './lib/session';
import { usePlayer } from './store/player';
import { useUi } from './store/ui';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { PlayerBar } from './components/PlayerBar';
import { QueuePanel } from './components/QueuePanel';
import { UploadDrawer } from './components/UploadDrawer';
import { TrackDetailPanel } from './components/TrackDetailPanel';
import { ResumePrompt } from './components/ResumePrompt';
import { EmptyState, ToastHost } from './components/ui';
import { GateScreen } from './pages/GateScreen';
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
import { SettingsPage } from './pages/SettingsPage';

function hasMediaSession(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaSession);
}

/**
 * Global shell shortcuts (`design/DESIGN.md` §6.1), exported so the modal guard, modifier
 * guards and media-key fallback are testable without mounting every route.
 */
export function useShellShortcuts(): void {
  const toggle = usePlayer((state) => state.toggle);
  const setPlaying = usePlayer((state) => state.setPlaying);
  const next = usePlayer((state) => state.next);
  const previous = usePlayer((state) => state.previous);
  const toggleUpload = useUi((state) => state.toggleUpload);
  const openQueue = useUi((state) => state.openQueue);
  const closePanel = useUi((state) => state.closePanel);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const media = mediaShortcutForEvent(event);
      if (media !== null) {
        // MediaSession handlers in PlayerBar are the authoritative hardware-key path; a
        // Chromium/Windows key press can also deliver a DOM keydown, which must not run the
        // transport a second time. Keep the DOM path as the fallback where MediaSession is
        // absent, including while a modal is open.
        if (hasMediaSession()) return;
        event.preventDefault();
        if (media === 'toggle') toggle();
        else if (media === 'next') next();
        else if (media === 'previous') previous();
        else setPlaying(false);
        return;
      }
      if (document.querySelector('.modal-scrim')) return;
      const shortcut = shortcutForEvent(event);
      // Space must never activate a focused button or link; preventDefault even on a
      // repeated key so holding it cannot click the control under the caret.
      const spaceEligible =
        event.code === 'Space' &&
        !isTextInputTarget(event.target) &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.isComposing;
      if (spaceEligible || shortcut !== null) event.preventDefault();
      if (shortcut === 'toggle') {
        toggle();
        return;
      }
      if (shortcut === 'next') {
        next();
        return;
      }
      if (shortcut === 'previous') {
        previous();
        return;
      }
      if (shortcut === 'stop') {
        setPlaying(false);
        return;
      }
      const letter = letterShortcutForEvent(event);
      if (letter === 'queue') {
        openQueue();
        return;
      }
      if (letter === 'upload') {
        toggleUpload();
        return;
      }
      if (isTextInputTarget(event.target) || event.isComposing || event.altKey || event.metaKey) return;
      if (event.key === 'Escape') closePanel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closePanel, next, openQueue, previous, setPlaying, toggle, toggleUpload]);
}

function Shell(): ReactNode {
  const drag = useFileDrop();
  // Files the picker refused: one line per selection, never a failed row each.
  useUploadSkips();
  useAutoUpdateSync();
  useShellShortcuts();

  // Built once: a drawer opening, a queue panel or a toast must not re-create the route
  // tree. <Routes> subscribes to the router itself, so navigation still works.
  const routes = useMemo(
    () => (
      <Routes>
        <Route path="/" element={<Navigate to="/tracks" replace />} />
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
        <Route path="/settings" element={<SettingsPage />} />
        <Route
          path="*"
          element={
            <EmptyState
              icon={<span className="t-title-lg">404</span>}
              title="Not found"
              action={
                <a href="#/tracks" className="btn btn-secondary">
                  All tracks
                </a>
              }
            />
          }
        />
      </Routes>
    ),
    [],
  );

  return (
    <div className="app">
      <div className="shell">
        <Sidebar />
        <div className="main">
          <Topbar />
          <main className="route-scroll">{routes}</main>
        </div>
      </div>
      <PlayerBar />
      <ResumePrompt />
      <QueuePanel />
      <UploadDrawer />
      <TrackDetailPanel />
      {drag.dragging ? (
        <div className="drop-overlay" aria-hidden>
          <div className="drop-card">
            <Upload className="icon-xl" aria-hidden />
            <span className="t-title-md">Drop to add to your library</span>
            {drag.count > 0 ? <span className="t-numeric-md">{drag.count} files</span> : null}
          </div>
        </div>
      ) : null}
      <ToastHost />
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

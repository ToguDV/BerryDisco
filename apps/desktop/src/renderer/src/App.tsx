import { useEffect, useMemo, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Upload } from 'lucide-react';
import { useFileDrop, UploadsProvider } from './hooks/useUploads';
import { useUploadSkips } from './hooks/useUploadSkips';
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

function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    target.isContentEditable
  );
}

function Shell(): ReactNode {
  const drag = useFileDrop();
  // Files the picker refused: one line per selection, never a failed row each.
  useUploadSkips();
  useAutoUpdateSync();
  const toggle = usePlayer((state) => state.toggle);
  const toggleUpload = useUi((state) => state.toggleUpload);
  const openQueue = useUi((state) => state.openQueue);
  const closePanel = useUi((state) => state.closePanel);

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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isTextTarget(event.target) || event.altKey || event.metaKey) return;
      if (document.querySelector('.modal-scrim')) return;
      if (event.code === 'Space') {
        const target = event.target;
        if (target instanceof HTMLElement && target.closest('button, a')) return;
        event.preventDefault();
        toggle();
        return;
      }
      if (event.key === 'q' || event.key === 'Q') {
        openQueue();
        return;
      }
      if (event.key === 'u' || event.key === 'U') {
        toggleUpload();
        return;
      }
      if (event.key === 'Escape') closePanel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closePanel, openQueue, toggle, toggleUpload]);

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

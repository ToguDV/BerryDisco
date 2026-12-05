import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Diamond,
  Disc3,
  ListMusic,
  Mic2,
  Plus,
  Settings,
  Tags,
  Upload,
  ListVideo,
} from 'lucide-react';
import type { Collection, Playlist, ServerStats } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { formatCount, hostOf, plural } from '../lib/format';
import { useSessionState } from '../lib/session';
import { useUploads } from '../hooks/useUploads';
import { useUi } from '../store/ui';
import { PlaylistDialog } from './PlaylistDialog';
import { cx } from './ui';

function NavItem({
  to,
  icon,
  label,
  count,
  end = false,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  count?: number;
  end?: boolean;
}): ReactNode {
  return (
    <NavLink to={to} end={end} aria-label={label} className={({ isActive }) => cx('nav-item', isActive && 'is-active')}>
      <span className="nav-icon" aria-hidden>
        {icon}
      </span>
      <span className="nav-label">{label}</span>
      {count !== undefined && count > 0 ? <span className="nav-count t-numeric-md">{formatCount(count)}</span> : null}
    </NavLink>
  );
}

export function Sidebar(): ReactNode {
  const session = useSessionState();
  const signedIn = session?.signedIn === true;
  const uploads = useUploads();
  const toggleUpload = useUi((state) => state.toggleUpload);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);

  const stats = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => get<ServerStats>('/server/stats'),
    enabled: signedIn,
    staleTime: 60_000,
  });

  const playlists = useQuery({
    queryKey: ['playlists', 'sidebar'],
    queryFn: () => get<Page<Playlist>>(`/playlists${queryString({ limit: 200, sort: 'title' })}`),
    enabled: signedIn,
    staleTime: 60_000,
  });

  const collections = useQuery({
    queryKey: ['collections'],
    queryFn: () => get<Page<Collection>>(`/collections${queryString({ limit: 200, sort: 'title' })}`),
    enabled: signedIn,
    staleTime: 60_000,
  });

  const needsReview = collections.data?.items.find((collection) => collection.slug === 'needs-review');
  const online = stats.isSuccess;
  const trackCount = stats.data?.trackCount ?? 0;

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark" aria-hidden>
          <svg viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" />
            <circle cx="12" cy="12" r="2.2" fill="currentColor" />
            <path d="M12 4v2.4M20 12h-2.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </span>
        <span className="brand-name">BerryDisco</span>
      </div>

      <nav className="nav-group" aria-label="Browse">
        <span className="nav-heading t-label-xs">Browse</span>
        <NavItem to="/tracks" icon={<ListVideo className="icon" />} label="Tracks" count={trackCount} end />
        <NavItem to="/albums" icon={<Disc3 className="icon" />} label="Albums" count={stats.data?.albumCount} />
        <NavItem to="/artists" icon={<Mic2 className="icon" />} label="Artists" count={stats.data?.artistCount} />
        <NavItem to="/genres" icon={<Tags className="icon" />} label="Genres" count={stats.data?.genreCount} />
        <NavLink
          to="/playlists"
          aria-label="Playlists"
          className={({ isActive }) => cx('nav-item', 'collapsed-only', isActive && 'is-active')}
        >
          <span className="nav-icon" aria-hidden>
            <ListMusic className="icon" />
          </span>
          <span className="nav-label">Playlists</span>
        </NavLink>
        <NavItem
          to="/needs-review"
          icon={<Diamond className="icon" />}
          label="Needs review"
          count={needsReview?.trackCount}
        />
      </nav>

      <nav className="nav-group nav-playlists" aria-label="Playlists">
        <span className="nav-heading t-label-xs">Playlists</span>
        <div className="playlist-nav">
          {(playlists.data?.items ?? []).map((playlist) => (
            <NavItem
              key={playlist.id}
              to={`/playlists/${playlist.id}`}
              icon={playlist.isSmart ? <ListMusic className="icon" /> : <ListMusic className="icon" />}
              label={playlist.name}
            />
          ))}
          <button type="button" className="nav-item nav-add" onClick={() => setCreating(true)}>
            <span className="nav-icon" aria-hidden>
              <Plus className="icon" />
            </span>
            <span className="nav-label">New playlist</span>
          </button>
        </div>
      </nav>

      <div className="sidebar-spacer" />

      <button
        type="button"
        className={cx('nav-item', uploads.activeCount > 0 && 'has-activity')}
        onClick={toggleUpload}
      >
        <span className="nav-icon" aria-hidden>
          <Upload className="icon" />
        </span>
        <span className="nav-label">Upload</span>
        {uploads.activeCount > 0 ? (
          <span className="nav-count t-numeric-md">{formatCount(uploads.activeCount)}</span>
        ) : null}
      </button>
      <NavItem to="/settings" icon={<Settings className="icon" />} label="Settings" />

      <button type="button" className="library-badge" onClick={() => navigate('/settings')}>
        <span className={cx('status-dot', online ? 'is-online' : 'is-offline')} aria-hidden />
        <span className="library-text">
          <span className="library-host">
            {session?.serverInfo?.name ?? hostOf(session?.serverUrl ?? null)}
          </span>
          <span className="library-meta t-numeric-md">
            {session?.serverInfo ? `v${session.serverInfo.version} · ` : ''}
            {plural(trackCount, 'track')} · {online ? 'online' : 'offline'}
          </span>
        </span>
      </button>

      {creating ? (
        <PlaylistDialog
          onClose={() => setCreating(false)}
          onSaved={(playlist) => {
            setCreating(false);
            void playlists.refetch();
            navigate(`/playlists/${playlist.id}`);
          }}
        />
      ) : null}
    </aside>
  );
}

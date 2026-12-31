import { useEffect, useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink, useLocation } from 'react-router-dom';
import {
  ChartNoAxesColumn,
  Disc2,
  Download,
  FolderOpen,
  House,
  ListChecks,
  ListMusic,
  ListVideo,
  MicVocal,
  Search,
  Settings,
  Shapes,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { Collection, ServerStats } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { canOrganiseLibrary, canSearch, canUseSoulseek, canViewStats } from '../lib/capabilities';
import { formatCount } from '../lib/format';
import { hasRecommendations } from '../lib/recommendations';
import { useSessionState } from '../lib/session';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useUploadActiveCount } from '../hooks/useUploads';
import { useOverlayFocus } from '../lib/overlay-focus';
import { useUi } from '../store/ui';
import { cx } from './ui';

function NavItem({
  to,
  icon,
  label,
  count,
  end = false,
  badge,
  kbd,
  onClick,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  count?: number;
  end?: boolean;
  badge?: ReactNode;
  kbd?: ReactNode;
  onClick?: () => void;
}): ReactNode {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      className={({ isActive }) => cx('nav-item', isActive && 'is-active')}
    >
      <span className="nav-icon" aria-hidden>
        {icon}
      </span>
      <span className="nav-label">{label}</span>
      {kbd}
      {badge !== undefined && badge !== null ? badge : null}
      {count !== undefined && count > 0 ? (
        <span className="nav-count t-numeric-md">{formatCount(count)}</span>
      ) : null}
    </NavLink>
  );
}

export function Sidebar(): ReactNode {
  const session = useSessionState();
  const signedIn = session?.signedIn === true;
  const uploads = useUploadActiveCount();
  const toggleUpload = useUi((state) => state.toggleUpload);
  const sidebarOpen = useUi((state) => state.sidebarOpen);
  const closeSidebar = useUi((state) => state.closeSidebar);
  const location = useLocation();
  const mobile = useMediaQuery('(max-width: 1024px)');
  const sidebarRef = useRef<HTMLElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const previousPath = useRef(location.pathname);
  const previousMobile = useRef(mobile);

  useEffect(() => {
    if (previousPath.current === location.pathname) return;
    previousPath.current = location.pathname;
    if (useUi.getState().sidebarOpen) closeSidebar();
  }, [closeSidebar, location.pathname]);

  useEffect(() => {
    if (previousMobile.current && !mobile && useUi.getState().sidebarOpen) {
      closeSidebar();
    }
    previousMobile.current = mobile;
  }, [closeSidebar, mobile]);

  useOverlayFocus({
    active: mobile && sidebarOpen,
    containerRef: layerRef,
    onEscape: closeSidebar,
    initialFocus: () =>
      sidebarRef.current?.querySelector<HTMLElement>('.nav-item.is-active, .nav-item'),
    restoreFocus: () =>
      document.getElementById('sidebar-toggle') ??
      document.querySelector<HTMLElement>('.tb-menu'),
  });

  const stats = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => get<ServerStats>('/server/stats'),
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
  const info = session?.serverInfo;
  const recommendations = hasRecommendations(info);
  const soulseek = canUseSoulseek(info);

  return (
    <div className="sidebar-layer" ref={layerRef}>
      {sidebarOpen ? <div className="sidebar-scrim" onClick={closeSidebar} aria-hidden /> : null}
      <aside
        id="app-sidebar"
        className={cx('sidebar', sidebarOpen && 'open')}
        aria-label="Sidebar"
        aria-hidden={mobile && !sidebarOpen ? true : undefined}
        inert={mobile && !sidebarOpen ? true : undefined}
        role={mobile && sidebarOpen ? 'dialog' : undefined}
        aria-modal={mobile && sidebarOpen ? 'true' : undefined}
        ref={sidebarRef}
        tabIndex={-1}
      >
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="8.2" stroke="currentColor" strokeWidth="1.9" />
              <circle cx="12" cy="12" r="2.4" fill="currentColor" />
              <path d="M12 3.8v2.5M20.2 12h-2.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
            </svg>
          </span>
          <div>
            <div className="brand-name">BerryDisco</div>
            <div className="brand-sub">afterglow</div>
          </div>
        </div>

        <div className="sidebar-scroll">
          <nav aria-label="Browse">
            <NavItem to="/" end icon={<House className="ic" />} label="Home" onClick={closeSidebar} />
            {canSearch(info) ? (
              <NavItem
                to="/search"
                icon={<Search className="ic" />}
                label="Search"
                kbd={
                  <span className="nav-kbd" aria-hidden>
                    <span className="kbd">⌘</span>
                    <span className="kbd">K</span>
                  </span>
                }
                onClick={closeSidebar}
              />
            ) : null}

            <span className="nav-heading">Explore</span>
            <NavItem
              to="/albums"
              icon={<Disc2 className="ic" />}
              label="Albums"
              count={stats.data?.albumCount}
              onClick={closeSidebar}
            />
            <NavItem
              to="/artists"
              icon={<MicVocal className="ic" />}
              label="Artists"
              count={stats.data?.artistCount}
              onClick={closeSidebar}
            />
            <NavItem
              to="/genres"
              icon={<Shapes className="ic" />}
              label="Genres"
              count={stats.data?.genreCount}
              onClick={closeSidebar}
            />
            <NavItem
              to="/tracks"
              icon={<ListVideo className="ic" />}
              label="Tracks"
              count={stats.data?.trackCount}
              onClick={closeSidebar}
            />

            {soulseek ? (
              <>
                <span className="nav-heading">Acquire</span>
                <NavItem
                  to="/downloads"
                  icon={<Download className="ic" />}
                  label="Downloads"
                  onClick={closeSidebar}
                />
              </>
            ) : null}

            <span className="nav-heading">Your library</span>
            {recommendations ? (
              <NavItem to="/for-you" icon={<Sparkles className="ic" />} label="For You" onClick={closeSidebar} />
            ) : null}
            <NavItem
              to="/playlists"
              icon={<ListMusic className="ic" />}
              label="Playlists"
              onClick={closeSidebar}
            />
            {canViewStats(info) ? (
              <NavItem
                to="/stats"
                icon={<ChartNoAxesColumn className="ic" />}
                label="Stats"
                onClick={closeSidebar}
              />
            ) : null}
            <NavItem
              to="/needs-review"
              icon={<ListChecks className="ic" />}
              label="Needs review"
              badge={
                needsReview && needsReview.trackCount > 0 ? (
                  <span className="nav-badge">{formatCount(needsReview.trackCount)}</span>
                ) : undefined
              }
              onClick={closeSidebar}
            />
            {canOrganiseLibrary(info) ? (
              <NavItem
                to="/organise"
                icon={<FolderOpen className="ic" />}
                label="Organise"
                onClick={closeSidebar}
              />
            ) : null}
          </nav>
        </div>

        <div className="sidebar-foot">
          <button
            type="button"
            className={cx('nav-item', uploads > 0 && 'has-activity')}
            onClick={() => {
              closeSidebar();
              toggleUpload();
            }}
          >
            <span className="nav-icon" aria-hidden>
              <Upload className="ic" />
            </span>
            <span className="nav-label">Upload</span>
            {uploads > 0 ? <span className="nav-badge">{formatCount(uploads)}</span> : null}
          </button>
          <NavItem
            to="/settings"
            icon={<Settings className="ic" />}
            label="Settings"
            onClick={closeSidebar}
          />
        </div>
      </aside>
    </div>
  );
}

import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, Menu, Search, Upload } from 'lucide-react';
import { useUploadActiveCount } from '../hooks/useUploads';
import { DETAIL_PARENTS, ROUTE_TITLES } from '../lib/route-title';
import { useSessionState } from '../lib/session';
import { useUi } from '../store/ui';
import { IconButton, cx } from './ui';

export function Topbar(): ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const session = useSessionState();
  const uploads = useUploadActiveCount();
  const toggleUpload = useUi((state) => state.toggleUpload);
  const openPalette = useUi((state) => state.openPalette);
  const toggleSidebar = useUi((state) => state.toggleSidebar);
  const sidebarOpen = useUi((state) => state.sidebarOpen);
  const panel = useUi((state) => state.panel);
  const crumb = useUi((state) => state.crumb);

  const detail = DETAIL_PARENTS.find(([pattern]) => pattern.test(location.pathname));
  const title = ROUTE_TITLES[location.pathname] ?? '';
  const parent = detail?.[1] ?? 'Library';
  const detailName = crumb || location.pathname.split('/').filter(Boolean).pop() || '';
  const avatarLetter = (() => {
    const source = session?.user?.displayName || session?.user?.email || 'T';
    return source.trim().slice(0, 1).toUpperCase() || 'T';
  })();
  const showPaletteButton = true;

  return (
    <header className="app-topbar">
      <IconButton
        id="sidebar-toggle"
        label="Toggle navigation"
        className="tb-menu"
        size="sm"
        aria-controls="app-sidebar"
        aria-expanded={sidebarOpen}
        onClick={toggleSidebar}
      >
        <Menu className="ic" aria-hidden />
      </IconButton>
      {detail ? (
        <button type="button" className="tb-back" aria-label="Back" onClick={() => navigate(-1)}>
          <ChevronLeft className="ic" aria-hidden />
        </button>
      ) : null}
      <nav className="tb-crumb" aria-label="Breadcrumb">
        {detail ? (
          <>
            {parent} / <b aria-current="page">{detailName}</b>
          </>
        ) : (
          <b aria-current="page">{title}</b>
        )}
      </nav>
      <div className="tb-spacer" />
      {showPaletteButton ? (
        <button
          type="button"
          className="tb-search"
          onClick={openPalette}
          title="Search library"
          aria-haspopup="dialog"
        >
          <Search className="ic" aria-hidden />
          <span>Search library…</span>
          <span className="kbd" aria-hidden>
            ⌘K
          </span>
        </button>
      ) : null}
      <button type="button" className="tb-upload" onClick={toggleUpload} aria-pressed={panel === 'upload'}>
        <Upload className="ic" aria-hidden />
        <span>Upload</span>
        {uploads > 0 ? <span className="count">{uploads}</span> : null}
      </button>
      <button
        type="button"
        className={cx('tb-avatar')}
        title="Account and settings"
        onClick={() => navigate('/settings')}
      >
        <span aria-hidden>{avatarLetter}</span>
        <span className="sr-only">Account and settings</span>
      </button>
    </header>
  );
}

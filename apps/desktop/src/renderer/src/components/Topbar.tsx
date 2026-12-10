import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, Upload } from 'lucide-react';
import { useUploadActiveCount } from '../hooks/useUploads';
import { useUi } from '../store/ui';
import { Button, IconButton } from './ui';

const TOP_LEVEL = new Set(['/tracks', '/albums', '/artists', '/genres', '/playlists', '/settings', '/needs-review', '/search', '/stats', '/organise']);

export function Topbar(): ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const uploads = useUploadActiveCount();
  const toggleUpload = useUi((state) => state.toggleUpload);
  const panel = useUi((state) => state.panel);
  const showBack = !TOP_LEVEL.has(location.pathname);

  return (
    <header className="topbar">
      {showBack ? (
        <IconButton label="Back" onClick={() => navigate(-1)}>
          <ChevronLeft className="icon" aria-hidden />
        </IconButton>
      ) : null}
      <div className="topbar-space" />
      <Button
        variant="primary"
        icon={<Upload className="icon" aria-hidden />}
        onClick={toggleUpload}
        aria-pressed={panel === 'upload'}
      >
        Upload{uploads > 0 ? ` ${uploads}` : ''}
      </Button>
    </header>
  );
}

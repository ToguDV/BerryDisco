import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, FolderTree, ShieldCheck, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { AutoUpdateState, ServerInfo, ServerStats } from '@berrydisco/contracts';
import { get } from '../lib/api';
import { canOrganiseLibrary } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { formatBytes, formatCount, formatDuration, hostOf, plural } from '../lib/format';
import { useSessionState } from '../lib/session';
import { useUi } from '../store/ui';
import { Badge, Button, ConfirmDialog, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

function autoUpdateLabel(state: AutoUpdateState | null): string {
  switch (state?.status) {
    case 'checking':
      return 'Checking';
    case 'available':
      return 'Available';
    case 'downloaded':
      return 'Downloaded';
    case 'error':
      return 'Failed';
    case 'off':
      return 'Off';
    case 'idle':
      return 'Current';
    default:
      // No state from main yet (or the bridge failed): do not claim 'Current' unproven.
      return 'Unknown';
  }
}

export function SettingsPage(): ReactNode {
  const session = useSessionState();
  const queryClient = useQueryClient();
  const showToast = useUi((state) => state.showToast);
  const [confirm, setConfirm] = useState<'device' | 'all' | null>(null);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoUpdate = useUi((state) => state.autoUpdate);

  const info = useQuery({
    queryKey: ['server-info'],
    queryFn: () => get<ServerInfo>('/server/info'),
    enabled: session?.signedIn === true,
    staleTime: 5 * 60_000,
    initialData: session?.serverInfo ?? undefined,
  });

  const stats = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => get<ServerStats>('/server/stats'),
    enabled: session?.signedIn === true,
    staleTime: 60_000,
  });

  const logout = async (allDevices: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    const result = await window.berry.session.logout({ allDevices });
    setBusy(false);
    if (!result.ok) {
      setError(errorMessage(result.error.code));
      return;
    }
    setConfirm(null);
    if (result.value.remoteError) showToast('Signed out locally');
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' });
  };

  const clearCache = async (): Promise<void> => {
    await window.berry.settings.clearCache();
    const current = queryClient.getQueryData(['session']);
    queryClient.clear();
    if (current) queryClient.setQueryData(['session'], current);
    showToast('Cache cleared');
  };

  return (
    <div className="route">
      <PageHeader title="Settings" />

      {error ? <ErrorBanner message={error} /> : null}

      <section className="section settings-section">
        <h2 className="t-title-sm">Server</h2>
        {info.isPending ? <SkeletonRows count={3} /> : null}
        {info.error ? (
          <ErrorBanner
            message={errorMessage(info.error instanceof Error ? info.error.message : null)}
            onRetry={() => void info.refetch()}
          />
        ) : null}
        {info.data ? (
          <>
            <dl className="settings-grid">
              <div>
                <dt className="t-label-xs">Name</dt>
                <dd>{info.data.name}</dd>
              </div>
              <div>
                <dt className="t-label-xs">Address</dt>
                <dd className="t-numeric-md">{hostOf(session?.serverUrl ?? null)}</dd>
              </div>
              <div>
                <dt className="t-label-xs">Version</dt>
                <dd className="t-numeric-md">
                  {info.data.version} · {info.data.apiVersion}
                </dd>
              </div>
              <div>
                <dt className="t-label-xs">Storage</dt>
                <dd className="t-numeric-md">
                  {stats.data ? formatBytes(stats.data.totalFileSizeBytes) : '—'}
                </dd>
              </div>
              <div>
                <dt className="t-label-xs">Tracks</dt>
                <dd className="t-numeric-md">{stats.data ? formatCount(stats.data.trackCount) : '—'}</dd>
              </div>
              <div>
                <dt className="t-label-xs">Library</dt>
                <dd className="t-numeric-md">
                  {stats.data
                    ? `${plural(stats.data.albumCount, 'album')} · ${plural(stats.data.artistCount, 'artist')}`
                    : '—'}
                </dd>
              </div>
              <div>
                <dt className="t-label-xs">Upload limit</dt>
                <dd className="t-numeric-md">{formatBytes(info.data.limits.maxUploadBytes)}</dd>
              </div>
              <div>
                <dt className="t-label-xs">Track limit</dt>
                <dd className="t-numeric-md">{formatDuration(info.data.limits.maxTrackDurationSec * 1000)}</dd>
              </div>
            </dl>
            <div className="capabilities">
              <span className="t-label-xs">Capabilities</span>
              <div className="capability-list">
                {info.data.capabilities.map((capability) => (
                  <Badge key={capability}>{capability}</Badge>
                ))}
              </div>
            </div>
            <div className="capabilities">
              <span className="t-label-xs">Codecs</span>
              <div className="capability-list">
                {info.data.limits.allowedCodecs.map((codec) => (
                  <Badge key={codec}>{codec.toUpperCase()}</Badge>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </section>

      <section className="section settings-section">
        <h2 className="t-title-sm">Session</h2>
        <dl className="settings-grid">
          <div>
            <dt className="t-label-xs">Token storage</dt>
            <dd className="session-storage">
              <ShieldCheck className="icon-sm" aria-hidden />
              {session?.encryptionAvailable ? 'Encrypted' : 'Memory only'}
            </dd>
          </div>
          <div>
            <dt className="t-label-xs">Device</dt>
            <dd className="t-numeric-md">{session?.deviceId ?? '—'}</dd>
          </div>
        </dl>
        <div className="settings-actions">
          <Button variant="secondary" icon={<LogOut className="icon" aria-hidden />} onClick={() => setConfirm('device')}>
            Sign out
          </Button>
          <Button variant="secondary" icon={<LogOut className="icon" aria-hidden />} onClick={() => setConfirm('all')}>
            Sign out all devices
          </Button>
        </div>
      </section>

      {canOrganiseLibrary(session?.serverInfo) || canOrganiseLibrary(info.data) ? (
        <section className="section settings-section">
          <h2 className="t-title-sm">Library</h2>
          <div className="settings-actions">
            <Button
              variant="secondary"
              icon={<FolderTree className="icon" aria-hidden />}
              onClick={() => navigate('/organise')}
            >
              Organise library
            </Button>
          </div>
        </section>
      ) : null}

      <section className="section settings-section">
        <h2 className="t-title-sm">Updates</h2>
        <dl className="settings-grid">
          <div>
            <dt className="t-label-xs">Status</dt>
            <dd>{autoUpdateLabel(autoUpdate)}</dd>
          </div>
          {autoUpdate?.version ? (
            <div>
              <dt className="t-label-xs">Version</dt>
              <dd className="t-numeric-md">{autoUpdate.version}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section className="section settings-section">
        <h2 className="t-title-sm">Cache</h2>
        <div className="settings-actions">
          <Button variant="secondary" icon={<Trash2 className="icon" aria-hidden />} onClick={() => void clearCache()}>
            Clear cache
          </Button>
        </div>
      </section>

      {confirm ? (
        <ConfirmDialog
          title={confirm === 'all' ? 'Sign out all devices' : 'Sign out'}
          body={
            confirm === 'all'
              ? 'Every device will need to sign in again.'
              : "You'll need your password to sign back in."
          }
          confirmLabel={confirm === 'all' ? 'Sign out all' : 'Sign out'}
          destructive
          busy={busy}
          onClose={() => setConfirm(null)}
          onConfirm={() => void logout(confirm === 'all')}
        />
      ) : null}
    </div>
  );
}

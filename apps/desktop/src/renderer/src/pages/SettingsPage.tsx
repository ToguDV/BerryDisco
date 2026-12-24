import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Database,
  FolderTree,
  Keyboard,
  LogOut,
  Palette,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { AutoUpdateState, ServerInfo, ServerStats } from '@berrydisco/contracts';
import { get } from '../lib/api';
import { canOrganiseLibrary } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { formatBytes, formatCount, formatDuration, hostOf } from '../lib/format';
import { useSessionState } from '../lib/session';
import { useUi } from '../store/ui';
import { Badge, Button, ConfirmDialog, ErrorBanner, PageHeader, SkeletonRows, cx } from '../components/ui';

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
  const autoUpdate = useUi((state) => state.autoUpdate);
  const density = useUi((state) => state.density);
  const setDensity = useUi((state) => state.setDensity);
  const motionEnabled = useUi((state) => state.motionEnabled);
  const setMotionEnabled = useUi((state) => state.setMotionEnabled);
  const openHelp = useUi((state) => state.openHelp);
  const [confirm, setConfirm] = useState<'device' | 'all' | null>(null);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep the shell-wide density attribute in step with the preference so the track
  // table's comfortable/compact row tokens follow the toggle immediately.
  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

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
    queryClient.removeQueries({
      predicate: (candidate) => candidate.queryKey[0] !== 'session',
    });
    showToast('Cache cleared');
  };

  const infoData = info.data;
  const statsData = stats.data;
  const showLibrary = canOrganiseLibrary(session?.serverInfo) || canOrganiseLibrary(infoData);
  const versionLabel = infoData?.version ?? session?.serverInfo?.version;

  return (
    <div className="route settings-page">
      <PageHeader
        title="Settings"
        eyebrow={
          <>
            <span className="num">SYSTEM</span>
            {versionLabel ? ` · ${versionLabel}` : ''}
          </>
        }
      />

      {error ? <ErrorBanner message={error} /> : null}

      <div className="settings-grid">
        <section className="set-card" aria-labelledby="settings-server">
          <h3 id="settings-server">
            <Server className="ic" aria-hidden /> Server
          </h3>
          {info.isPending ? <SkeletonRows count={4} /> : null}
          {info.error ? (
            <ErrorBanner
              message={errorMessage(info.error instanceof Error ? info.error.message : null)}
              onRetry={() => void info.refetch()}
            />
          ) : null}
          {infoData ? (
            <>
              <dl className="set-list">
                <div className="set-row">
                  <dt>Name</dt>
                  <dd>{infoData.name}</dd>
                </div>
                <div className="set-row">
                  <dt>Address</dt>
                  <dd className="t-numeric-sm">{hostOf(session?.serverUrl ?? null)}</dd>
                </div>
                <div className="set-row">
                  <dt>Version</dt>
                  <dd className="t-numeric-sm">
                    {infoData.version} · {infoData.apiVersion}
                  </dd>
                </div>
                <div className="set-row">
                  <dt>Storage</dt>
                  <dd className="t-numeric-sm">
                    {statsData ? formatBytes(statsData.totalFileSizeBytes) : '—'}
                  </dd>
                </div>
                <div className="set-row">
                  <dt>Tracks</dt>
                  <dd className="t-numeric-sm">
                    {statsData ? formatCount(statsData.trackCount) : '—'}
                  </dd>
                </div>
                <div className="set-row">
                  <dt>Albums</dt>
                  <dd className="t-numeric-sm">
                    {statsData ? formatCount(statsData.albumCount) : '—'}
                  </dd>
                </div>
                <div className="set-row">
                  <dt>Artists</dt>
                  <dd className="t-numeric-sm">
                    {statsData ? formatCount(statsData.artistCount) : '—'}
                  </dd>
                </div>
                <div className="set-row">
                  <dt>Upload limit</dt>
                  <dd className="t-numeric-sm">{formatBytes(infoData.limits.maxUploadBytes)}</dd>
                </div>
                <div className="set-row">
                  <dt>Track limit</dt>
                  <dd className="t-numeric-sm">
                    {formatDuration(infoData.limits.maxTrackDurationSec * 1000)}
                  </dd>
                </div>
              </dl>

              {stats.error ? (
                <ErrorBanner
                  message={errorMessage(stats.error instanceof Error ? stats.error.message : null)}
                  onRetry={() => void stats.refetch()}
                />
              ) : null}
              {stats.isPending ? <SkeletonRows count={2} /> : null}

              <div className="set-chips-block">
                <span className="t-label-xs">Capabilities</span>
                <div className="cap-chips">
                  {infoData.capabilities.length > 0 ? (
                    infoData.capabilities.map((capability) => (
                      <Badge key={capability}>{capability}</Badge>
                    ))
                  ) : (
                    <span className="t-numeric-sm dim">—</span>
                  )}
                </div>
              </div>
              <div className="set-chips-block">
                <span className="t-label-xs">Codecs</span>
                <div className="cap-chips">
                  {infoData.limits.allowedCodecs.length > 0 ? (
                    infoData.limits.allowedCodecs.map((codec) => (
                      <Badge key={codec}>{codec.toUpperCase()}</Badge>
                    ))
                  ) : (
                    <span className="t-numeric-sm dim">—</span>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </section>

        <section className="set-card" aria-labelledby="settings-account">
          <div className="set-card-head">
            <h3 id="settings-account">
              <UserRound className="ic" aria-hidden /> Account
            </h3>
            <span className="pill">Single user</span>
          </div>
          <dl className="set-list">
            <div className="set-row">
              <dt>Email</dt>
              <dd>{session?.user?.email ?? '—'}</dd>
            </div>
            <div className="set-row">
              <dt>Display name</dt>
              <dd>{session?.user?.displayName ?? '—'}</dd>
            </div>
            <div className="set-row">
              <dt>Token storage</dt>
              <dd className="session-storage">
                <ShieldCheck className="ic-sm" aria-hidden />
                {session?.encryptionAvailable ? 'Encrypted' : 'Memory only'}
              </dd>
            </div>
            <div className="set-row">
              <dt>Device</dt>
              <dd className="t-numeric-sm set-device-id">{session?.deviceId ?? '—'}</dd>
            </div>
          </dl>
          <div className="settings-actions set-actions">
            <Button
              variant="secondary"
              size="sm"
              icon={<LogOut className="ic" aria-hidden />}
              onClick={() => setConfirm('device')}
            >
              Sign out
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<LogOut className="ic" aria-hidden />}
              onClick={() => setConfirm('all')}
            >
              Sign out all devices
            </Button>
          </div>
        </section>

        {showLibrary ? (
          <section className="set-card" aria-labelledby="settings-library">
            <h3 id="settings-library">
              <FolderTree className="ic" aria-hidden /> Library
            </h3>
            <div className="set-row">
              <span>Library files</span>
              <Button
                variant="secondary"
                size="sm"
                icon={<FolderTree className="ic" aria-hidden />}
                onClick={() => navigate('/organise')}
              >
                Organise library
              </Button>
            </div>
          </section>
        ) : null}

        <section className="set-card" aria-labelledby="settings-appearance">
          <h3 id="settings-appearance">
            <Palette className="ic" aria-hidden /> Appearance
          </h3>
          <div className="set-row">
            <span>Theme</span>
            <span className="pill pill-accent">Afterglow</span>
          </div>
          <div className="set-row">
            <span id="settings-density-label">Row density</span>
            <div className="segmented" role="group" aria-labelledby="settings-density-label">
              <button
                type="button"
                className={cx('segmented-btn', density === 'comfortable' && 'on')}
                aria-pressed={density === 'comfortable'}
                onClick={() => setDensity('comfortable')}
              >
                Comfortable
              </button>
              <button
                type="button"
                className={cx('segmented-btn', density === 'compact' && 'on')}
                aria-pressed={density === 'compact'}
                onClick={() => setDensity('compact')}
              >
                Compact
              </button>
            </div>
          </div>
          <div className="set-row">
            <label className="switch-row" htmlFor="settings-motion">
              <span>Motion</span>
              <input
                id="settings-motion"
                type="checkbox"
                checked={motionEnabled}
                onChange={(event) => setMotionEnabled(event.target.checked)}
              />
              <span className="sw" aria-hidden />
            </label>
          </div>
        </section>

        <section className="set-card" aria-labelledby="settings-help">
          <h3 id="settings-help">
            <Keyboard className="ic" aria-hidden /> Help
          </h3>
          <div className="settings-actions set-actions">
            <Button variant="secondary" size="sm" onClick={openHelp}>
              Keyboard shortcuts
            </Button>
          </div>
        </section>

        <section className="set-card" aria-labelledby="settings-updates">
          <h3 id="settings-updates">
            <RefreshCw className="ic" aria-hidden /> Updates
          </h3>
          <dl className="set-list">
            <div className="set-row">
              <dt>Status</dt>
              <dd>{autoUpdateLabel(autoUpdate)}</dd>
            </div>
            {autoUpdate?.version ? (
              <div className="set-row">
                <dt>Version</dt>
                <dd className="t-numeric-sm">{autoUpdate.version}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="set-card" aria-labelledby="settings-cache">
          <h3 id="settings-cache">
            <Database className="ic" aria-hidden /> Cache
          </h3>
          <div className="settings-actions set-actions">
            <Button
              variant="secondary"
              size="sm"
              icon={<Trash2 className="ic" aria-hidden />}
              onClick={() => void clearCache()}
            >
              Clear cache
            </Button>
          </div>
        </section>
      </div>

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

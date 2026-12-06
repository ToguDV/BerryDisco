import type { ReactNode } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  FolderOpen,
  LoaderCircle,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { UploadRow, UploadStatus } from '@berrydisco/contracts';
import { useUploads } from '../hooks/useUploads';
import { formatBytes, formatPercent } from '../lib/format';
import { errorMessage } from '../lib/errors';
import { uploadFooter } from '../lib/upload-copy';
import { useUi } from '../store/ui';
import { EmptyState, IconButton, cx } from './ui';

const STATUS_LABEL: Record<UploadStatus, string> = {
  queued: 'Queued',
  hashing: 'Hashing',
  uploading: 'Uploading',
  importing: 'Importing',
  done: 'Imported',
  failed: 'Failed',
  duplicate: 'Already in library',
  cancelled: 'Cancelled',
};

const RETRYABLE = new Set([
  'network_unreachable',
  'auth_required',
  'upload_session_lost',
  'import_timeout',
  'import_failed',
  'checksum_mismatch',
  'file_changed',
  'internal_error',
  'insufficient_storage',
]);

function statusIcon(status: UploadStatus): ReactNode {
  switch (status) {
    case 'done':
      return <Check className="icon-sm" aria-hidden />;
    case 'failed':
      return <AlertTriangle className="icon-sm" aria-hidden />;
    case 'duplicate':
      return <Copy className="icon-sm" aria-hidden />;
    case 'cancelled':
      return <X className="icon-sm" aria-hidden />;
    case 'queued':
      return <Clock className="icon-sm" aria-hidden />;
    default:
      return <LoaderCircle className="icon-sm spin" aria-hidden />;
  }
}

function metaLine(row: UploadRow): string {
  const extension = row.filename.includes('.') ? row.filename.split('.').pop() ?? '' : '';
  const format = extension ? extension.toUpperCase() : 'Audio';
  if (row.status === 'hashing') {
    return `${format} · ${formatBytes(row.sizeBytes)} · ${formatPercent(row.progress)}`;
  }
  if (row.status === 'uploading') {
    return `${format} · ${formatBytes(row.receivedBytes)} / ${formatBytes(row.sizeBytes)} · ${formatPercent(row.progress)}`;
  }
  return `${format} · ${formatBytes(row.sizeBytes)}`;
}

export function UploadDrawer(): ReactNode {
  const panel = useUi((state) => state.panel);
  const close = useUi((state) => state.closePanel);
  const openTrack = useUi((state) => state.openTrack);
  const { rows, chooseFiles, chooseFolder, retry, cancel, cancelAll, remove, clearSettled, stoppedCount } =
    useUploads();

  if (panel !== 'upload') return null;

  const counts = {
    done: rows.filter((row) => row.status === 'done').length,
    active: rows.filter((row) =>
      row.status === 'queued' ||
      row.status === 'hashing' ||
      row.status === 'uploading' ||
      row.status === 'importing',
    ).length,
    failed: rows.filter((row) => row.status === 'failed').length,
  };
  const expectedBytes = rows.reduce((sum, row) => sum + row.sizeBytes, 0);
  const sentBytes = rows.reduce((sum, row) => sum + Math.min(row.receivedBytes, row.sizeBytes), 0);
  const aggregate = expectedBytes > 0 ? sentBytes / expectedBytes : 0;
  const retryableFailed = rows.filter(
    (row) => row.status === 'failed' && row.errorCode !== null && RETRYABLE.has(row.errorCode),
  );
  const footer = uploadFooter(rows, stoppedCount);

  const retryAll = (): void => {
    for (const row of retryableFailed) void retry(row.id);
  };

  return (
    <>
      <div className="overlay-scrim" onClick={close} />
      <section className="drawer upload-drawer" aria-label="Uploads">
        <header className="drawer-head">
          <h2 className="t-title-md">Uploads</h2>
          <div className="drawer-head-actions">
            <IconButton label="Clear finished" size="sm" onClick={() => void clearSettled()} disabled={rows.length === 0}>
              <Trash2 className="icon-sm" aria-hidden />
            </IconButton>
            <IconButton label="Close" size="sm" onClick={close}>
              <X className="icon" aria-hidden />
            </IconButton>
          </div>
        </header>

        <div className="upload-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void chooseFiles()}>
            <Upload className="icon" aria-hidden />
            <span>Choose files</span>
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => void chooseFolder()}>
            <FolderOpen className="icon" aria-hidden />
            <span>Choose folder</span>
          </button>
        </div>

        <div className="drawer-body">
          {rows.length === 0 ? (
            <EmptyState
              icon={<Upload className="icon-xl" aria-hidden />}
              title="Nothing queued"
              action={
                <button type="button" className="btn btn-secondary" onClick={() => void chooseFiles()}>
                  Choose files
                </button>
              }
            />
          ) : (
            <ul className="upload-list">
              {rows.map((row) => {
                const failed = row.status === 'failed';
                const openId = row.trackId ?? row.existingTrackId;
                return (
                  <li className={cx('upload-row', `status-${row.status}`)} key={row.id}>
                    <span className={cx('upload-status-icon', `status-${row.status}`)} title={row.errorCode ?? undefined}>
                      {statusIcon(row.status)}
                    </span>
                    <div className="upload-main">
                      <span className="upload-name" title={row.filename}>
                        {row.filename}
                      </span>
                      <span className="upload-meta t-numeric-md">
                        {row.status === 'done' && row.trackTitle ? row.trackTitle : metaLine(row)}
                      </span>
                      {failed && row.errorCode && row.errorCode !== 'rate_limited' ? (
                        <span className="upload-error">{errorMessage(row.errorCode)}</span>
                      ) : null}
                      <div className="upload-bar" aria-hidden>
                        <i
                          className={cx(
                            row.status === 'done' && 'is-done',
                            failed && 'is-error',
                            row.status === 'duplicate' && 'is-neutral',
                            row.status === 'importing' && 'is-indeterminate',
                          )}
                          style={{
                            width:
                              row.status === 'importing'
                                ? '35%'
                                : `${Math.round(Math.max(0, Math.min(1, row.progress)) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                    <div className="upload-row-actions">
                      <span className={cx('upload-state', `status-${row.status}`)}>{STATUS_LABEL[row.status]}</span>
                      {(row.status === 'queued' || row.status === 'hashing' || row.status === 'uploading') ? (
                        <IconButton label="Cancel upload" size="sm" onClick={() => void cancel(row.id)}>
                          <X className="icon-sm" aria-hidden />
                        </IconButton>
                      ) : null}
                      {failed && row.errorCode && RETRYABLE.has(row.errorCode) ? (
                        <IconButton label="Retry upload" size="sm" onClick={() => void retry(row.id)}>
                          <RotateCcw className="icon-sm" aria-hidden />
                        </IconButton>
                      ) : null}
                      {openId && (row.status === 'done' || row.status === 'duplicate') ? (
                        <button type="button" className="link-button" onClick={() => openTrack(openId)}>
                          Open
                        </button>
                      ) : null}
                      {row.status !== 'importing' && row.status !== 'uploading' && row.status !== 'hashing' ? (
                        <IconButton label="Remove from list" size="sm" onClick={() => void remove(row.id)}>
                          <Trash2 className="icon-sm" aria-hidden />
                        </IconButton>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="drawer-foot upload-foot">
          {footer.waiting ? (
            <span className="upload-paused t-numeric-md">{footer.waiting}</span>
          ) : footer.settled ? (
            <span className="upload-settled t-numeric-md">{footer.settled}</span>
          ) : (
            <span className="t-numeric-md">
              {formatPercent(aggregate)} · {counts.done} imported · {counts.active} uploading · {counts.failed} failed
            </span>
          )}
          <div className="upload-foot-actions">
            {retryableFailed.length > 0 ? (
              <button type="button" className="btn btn-secondary" onClick={retryAll}>
                Retry failed ({retryableFailed.length})
              </button>
            ) : null}
            {footer.stopVisible ? (
              <button type="button" className="btn btn-destructive" onClick={() => void cancelAll()}>
                {footer.stopLabel}
              </button>
            ) : null}
          </div>
        </footer>
      </section>
    </>
  );
}

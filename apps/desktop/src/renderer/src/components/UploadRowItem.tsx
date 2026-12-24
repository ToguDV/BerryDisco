import { memo, type ReactNode } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  LoaderCircle,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { UploadRow, UploadStatus } from '@berrydisco/contracts';
import { formatBytes, formatPercent } from '../lib/format';
import { errorMessage } from '../lib/errors';
import { RETRYABLE_ERROR_CODES } from '../lib/upload-summary';
import { IconButton, cx } from './ui';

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
    // Queued is a clock, not a spinner: a thousand waiting rows must not each run an
    // animation. Only the rows whose bytes are actually moving spin.
    case 'queued':
      return <Clock className="icon-sm" aria-hidden />;
    default:
      return <LoaderCircle className="icon-sm spin" aria-hidden />;
  }
}

function stateLabel(row: UploadRow): string {
  if (row.status === 'failed' && row.errorCode === 'file_damaged') return 'Damaged';
  return STATUS_LABEL[row.status];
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

/** The fill is a `scaleX`, so it never touches layout: no width transition, no reflow. */
function barScale(row: UploadRow): number {
  if (row.status === 'importing') return 0.35;
  return Math.max(0, Math.min(1, row.progress));
}

export interface UploadRowHandlers {
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
  onOpen: (id: string) => void;
}

export interface UploadRowItemProps extends UploadRowHandlers {
  row: UploadRow;
}

function UploadRowItemView({ row, onCancel, onRetry, onRemove, onOpen }: UploadRowItemProps): ReactNode {
  const failed = row.status === 'failed';
  const openId = row.trackId ?? row.existingTrackId;
  const busy = row.status === 'hashing' || row.status === 'uploading';
  const label = stateLabel(row);
  const progressValue = row.status === 'importing' ? undefined : Math.round(barScale(row) * 100);

  return (
    <div className={cx('upload-row', `status-${row.status}`)}>
      <span
        className={cx('upload-status-icon', `status-${row.status}`)}
        title={row.errorCode ?? undefined}
      >
        {statusIcon(row.status)}
      </span>
      <div className="upload-main">
        <div className="upload-top">
          <span className="upload-name" title={row.filename}>
            {row.filename}
          </span>
          <span className={cx('upload-state', `status-${row.status}`)}>{label}</span>
        </div>
        <span className="upload-meta t-numeric-sm">
          {row.status === 'done' && row.trackTitle ? row.trackTitle : metaLine(row)}
        </span>
        {failed && row.errorCode && row.errorCode !== 'rate_limited' ? (
          <span className="upload-error">{errorMessage(row.errorCode)}</span>
        ) : null}
        <div
          className="upload-bar"
          role="progressbar"
          aria-label={`${row.filename} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressValue}
          aria-valuetext={label}
        >
          <i
            className={cx(
              row.status === 'done' && 'is-done',
              failed && 'is-error',
              row.status === 'duplicate' && 'is-neutral',
              row.status === 'importing' && 'is-indeterminate',
            )}
            style={{ transform: `scaleX(${barScale(row)})` }}
          />
        </div>
      </div>
      <div className="upload-row-actions">
        {row.status === 'queued' || busy ? (
          <IconButton label="Cancel upload" size="sm" onClick={() => onCancel(row.id)}>
            <X className="icon-sm" aria-hidden />
          </IconButton>
        ) : null}
        {failed && row.errorCode && RETRYABLE_ERROR_CODES.has(row.errorCode) ? (
          <IconButton label="Retry upload" size="sm" onClick={() => onRetry(row.id)}>
            <RotateCcw className="icon-sm" aria-hidden />
          </IconButton>
        ) : null}
        {openId && (row.status === 'done' || row.status === 'duplicate') ? (
          <button type="button" className="link-button upload-open" onClick={() => onOpen(openId)}>
            Open
          </button>
        ) : null}
        {row.status !== 'importing' && !busy ? (
          <IconButton label="Remove from list" size="sm" onClick={() => onRemove(row.id)}>
            <Trash2 className="icon-sm" aria-hidden />
          </IconButton>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The engine rebuilds every row object on every emit and recomputes `retryAfterMs` per
 * row (`useUploads.tsx`), so shallow identity never holds: compare the fields the row
 * actually renders. `progress` only moves on the rows that are uploading, which is why
 * a scrolling list of settled rows costs nothing.
 */
function sameRow(prev: UploadRowItemProps, next: UploadRowItemProps): boolean {
  const a = prev.row;
  const b = next.row;
  return (
    a.id === b.id &&
    a.status === b.status &&
    a.filename === b.filename &&
    a.sizeBytes === b.sizeBytes &&
    a.receivedBytes === b.receivedBytes &&
    a.progress === b.progress &&
    a.errorCode === b.errorCode &&
    a.trackId === b.trackId &&
    a.trackTitle === b.trackTitle &&
    a.existingTrackId === b.existingTrackId &&
    prev.onCancel === next.onCancel &&
    prev.onRetry === next.onRetry &&
    prev.onRemove === next.onRemove &&
    prev.onOpen === next.onOpen
  );
}

export const UploadRowItem = memo(UploadRowItemView, sameRow);

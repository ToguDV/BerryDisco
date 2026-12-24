// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UploadRow } from '@berrydisco/contracts';
import { UploadRowItem } from './UploadRowItem';

function row(overrides: Partial<UploadRow> = {}): UploadRow {
  return {
    id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
    serverUrl: 'http://localhost:8080',
    path: '/music/a.flac',
    filename: 'a.flac',
    sizeBytes: 100,
    sha256: null,
    status: 'failed',
    errorCode: null,
    trackId: null,
    trackTitle: null,
    existingTrackId: null,
    bytesSent: 0,
    receivedBytes: 0,
    progress: 0,
    resets: 0,
    retryAfterMs: null,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
  };
}

const handlers = {
  onCancel: vi.fn(),
  onRetry: vi.fn(),
  onRemove: vi.fn(),
  onOpen: vi.fn(),
};

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  for (const handler of Object.values(handlers)) handler.mockClear();
});

describe('UploadRowItem statuses and actions', () => {
  it('shows uploading bytes, a real progressbar and cancel', () => {
    const rowId = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99';
    render(
      <UploadRowItem
        row={row({ status: 'uploading', progress: 0.5, receivedBytes: 50, sizeBytes: 100 })}
        {...handlers}
      />,
    );

    expect(screen.getByText('Uploading')).toBeTruthy();
    expect(screen.getByText('FLAC · 50 B / 100 B · 50%')).toBeTruthy();
    const progress = screen.getByRole('progressbar', { name: 'a.flac progress' });
    expect(progress.getAttribute('aria-valuenow')).toBe('50');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel upload' }));
    expect(handlers.onCancel).toHaveBeenCalledWith(rowId);
  });

  it('shows Failed with the one-line error, retry and remove for a retryable failure', () => {
    render(<UploadRowItem row={row({ status: 'failed', errorCode: 'network_unreachable' })} {...handlers} />);

    expect(screen.getByText('Failed')).toBeTruthy();
    expect(screen.getByText('No response from that address.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry upload' }));
    expect(handlers.onRetry).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove from list' })).toBeTruthy();
  });

  it('opens the existing track from a duplicate row', () => {
    render(
      <UploadRowItem
        row={row({ status: 'duplicate', existingTrackId: 'existing-track' })}
        {...handlers}
      />,
    );

    expect(screen.getByText('Already in library')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(handlers.onOpen).toHaveBeenCalledWith('existing-track');
  });
});

describe('UploadRowItem damaged rows', () => {
  it('labels a file_damaged row Damaged with the one-line error and no retry', () => {
    render(<UploadRowItem row={row({ errorCode: 'file_damaged' })} {...handlers} />);

    expect(screen.getByText('Damaged')).toBeTruthy();
    expect(screen.queryByText('Failed')).toBeNull();
    expect(screen.getByText('This file is damaged and could not be repaired.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry upload' })).toBeNull();
    expect(screen.getByTitle('file_damaged')).toBeTruthy();
  });
});

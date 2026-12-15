// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

describe('UploadRowItem damaged rows', () => {
  it('labels a file_damaged row Damaged with the one-line error and no retry', () => {
    const { container } = render(
      <UploadRowItem row={row({ errorCode: 'file_damaged' })} {...handlers} />,
    );

    expect(screen.getByText('Damaged')).toBeTruthy();
    expect(screen.queryByText('Failed')).toBeNull();
    expect(screen.getByText('This file is damaged and could not be repaired.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry upload' })).toBeNull();
    expect(container.querySelector('.upload-status-icon.status-failed svg')).not.toBeNull();
  });
});

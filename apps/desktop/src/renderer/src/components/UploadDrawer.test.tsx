// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UploadRow } from '@berrydisco/contracts';
import { summariseUploads } from '../lib/upload-summary';
import { useUi } from '../store/ui';

const holder = vi.hoisted(() => ({
  rows: [] as UploadRow[],
  clearSettled: vi.fn(async () => undefined),
}));

vi.mock('../hooks/useUploads', () => ({
  useUploads: () => ({
    rows: holder.rows,
    visibleRows: holder.rows,
    stoppedCount: 0,
    summary: summariseUploads(holder.rows),
    chooseFiles: vi.fn(),
    chooseFolder: vi.fn(),
    retry: vi.fn(),
    retryMany: vi.fn(),
    cancel: vi.fn(),
    cancelAll: vi.fn(),
    remove: vi.fn(),
    clearSettled: holder.clearSettled,
  }),
}));

vi.mock('./UploadRowItem', () => ({ UploadRowItem: () => null }));

if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

import { UploadDrawer } from './UploadDrawer';

function row(id: string, status: UploadRow['status']): UploadRow {
  return {
    id,
    serverUrl: 'http://localhost:8080',
    path: `/music/${id}.flac`,
    filename: `${id}.flac`,
    sizeBytes: 100,
    sha256: null,
    status,
    errorCode: status === 'failed' ? 'network_unreachable' : null,
    trackId: null,
    trackTitle: null,
    existingTrackId: null,
    bytesSent: 0,
    receivedBytes: status === 'done' ? 100 : 0,
    progress: status === 'done' ? 1 : 0,
    resets: 0,
    retryAfterMs: null,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
  };
}

beforeEach(() => {
  holder.clearSettled.mockClear();
  useUi.setState({ panel: 'upload' });
});

afterEach(() => {
  cleanup();
  useUi.setState({ panel: null });
});

describe('UploadDrawer dialog and Clear finished', () => {
  it('is a modal dialog with a name and leaves Clear finished disabled while only active rows exist', () => {
    holder.rows = [row('a', 'queued'), row('b', 'uploading'), row('c', 'importing')];
    render(<UploadDrawer />);

    expect(screen.getByRole('dialog', { name: 'Uploads' })).toBeTruthy();
    const clear = screen.getByRole('button', { name: 'Clear finished' }) as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
    fireEvent.click(clear);
    expect(holder.clearSettled).not.toHaveBeenCalled();
  });

  it('enables Clear finished as soon as a settled or failed row exists', () => {
    holder.rows = [row('a', 'uploading'), row('b', 'done')];
    render(<UploadDrawer />);

    const clear = screen.getByRole('button', { name: 'Clear finished' }) as HTMLButtonElement;
    expect(clear.disabled).toBe(false);
    fireEvent.click(clear);
    expect(holder.clearSettled).toHaveBeenCalledTimes(1);
  });

  it('focuses the dialog on open, closes on Escape and restores the topbar upload trigger', () => {
    holder.rows = [row('a', 'done')];
    render(
      <>
        <button type="button" className="tb-upload">
          Upload
        </button>
        <UploadDrawer />
      </>,
    );
    const trigger = document.querySelector<HTMLButtonElement>('.tb-upload')!;
    const dialog = screen.getByRole('dialog', { name: 'Uploads' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useUi.getState().panel).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps the backdrop active while only the background is inert so clicking the scrim closes', () => {
    holder.rows = [row('a', 'done')];
    render(
      <>
        <button type="button" className="tb-upload">
          Upload
        </button>
        <UploadDrawer />
      </>,
    );
    const trigger = document.querySelector<HTMLButtonElement>('.tb-upload')!;
    const scrim = document.querySelector<HTMLElement>('.overlay-scrim')!;
    expect(trigger.hasAttribute('inert')).toBe(true);
    expect(trigger.getAttribute('aria-hidden')).toBe('true');
    expect(scrim.hasAttribute('inert')).toBe(false);
    expect(scrim.getAttribute('aria-hidden')).toBeNull();

    fireEvent.click(scrim);
    expect(useUi.getState().panel).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.hasAttribute('inert')).toBe(false);
  });
});

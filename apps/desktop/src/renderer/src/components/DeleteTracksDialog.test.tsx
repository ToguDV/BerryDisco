// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteTracksDialog } from './DeleteTracksDialog';

const { mutate } = vi.hoisted(() => ({
  mutate: vi.fn<
    (
      input: { trackIds: readonly string[]; deleteFiles: boolean },
      options?: { onSuccess?: () => void },
    ) => void
  >(),
}));

vi.mock('../hooks/useDeleteTracks', () => ({
  useDeleteTracks: () => ({ isPending: false, error: null, mutate }),
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  mutate.mockClear();
});

describe('DeleteTracksDialog', () => {
  it('names the single track it would remove and says the file deletion is irreversible', () => {
    render(
      <DeleteTracksDialog trackIds={['a']} trackTitle="My Song" onClose={vi.fn()} />,
    );

    expect(screen.getByRole('heading', { name: 'Remove “My Song”?' })).toBeTruthy();
    expect(
      screen.getByText(
        'This removes 1 track from your library and deletes the audio file from the server. It cannot be undone.',
      ),
    ).toBeTruthy();
  });

  it('names a batch by count only, with plural copy that agrees with it', () => {
    render(<DeleteTracksDialog trackIds={['a', 'b', 'c']} onClose={vi.fn()} />);

    expect(screen.getByRole('heading', { name: 'Remove 3 tracks?' })).toBeTruthy();
    expect(
      screen.getByText(
        'This removes 3 tracks from your library and deletes the audio files from the server. It cannot be undone.',
      ),
    ).toBeTruthy();
  });

  it('makes the destructive action explicit: files are deleted by default and DELETE must be typed', () => {
    render(<DeleteTracksDialog trackIds={['a']} onClose={vi.fn()} />);

    const confirm = screen.getByRole('button', { name: 'Remove and delete files' });
    const checkbox = screen.getByLabelText('Also delete the audio files from the server');
    expect(checkbox).toBeInstanceOf(HTMLInputElement);
    expect((checkbox as HTMLInputElement).checked).toBe(true);
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    const typed = screen.getByLabelText(/Type DELETE to confirm/);
    fireEvent.change(typed, { target: { value: 'delete' } });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
  });

  it('does nothing on cancel: closes without calling the mutation', () => {
    const onClose = vi.fn();
    render(<DeleteTracksDialog trackIds={['a']} trackTitle="My Song" onClose={onClose} />);

    fireEvent.change(screen.getByLabelText(/Type DELETE to confirm/), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('unchecking the file box drops the typed gate, renames the action, and confirms with deleteFiles false', () => {
    const onClose = vi.fn();
    render(<DeleteTracksDialog trackIds={['a', 'b']} onClose={onClose} />);

    fireEvent.click(screen.getByLabelText('Also delete the audio files from the server'));

    expect(screen.queryByLabelText(/Type DELETE to confirm/)).toBeNull();
    expect(
      screen.getByText(
        'This removes 2 tracks from your library. The audio files stay on the server and a rescan adds them back.',
      ),
    ).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Remove from library' });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(confirm);
    expect(mutate).toHaveBeenCalledTimes(1);
    const [input, options] = mutate.mock.calls[0] ?? [];
    expect(input).toEqual({ trackIds: ['a', 'b'], deleteFiles: false });
    expect(typeof options?.onSuccess).toBe('function');
    options?.onSuccess?.();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('confirms with deleteFiles true once DELETE is typed', () => {
    render(<DeleteTracksDialog trackIds={['a']} trackTitle="My Song" onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText(/Type DELETE to confirm/), {
      target: { value: ' DELETE ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove and delete files' }));

    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]?.[0]).toEqual({ trackIds: ['a'], deleteFiles: true });
  });

  it('calls onDeleted only after a successful delete, never on Cancel', () => {
    const onClose = vi.fn();
    const onDeleted = vi.fn();
    mutate.mockImplementation((_input, options) => options?.onSuccess?.());
    render(
      <DeleteTracksDialog
        trackIds={['a']}
        trackTitle="My Song"
        onClose={onClose}
        onDeleted={onDeleted}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onDeleted).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
    onClose.mockClear();

    fireEvent.click(screen.getByLabelText('Also delete the audio files from the server'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove from library' }));
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

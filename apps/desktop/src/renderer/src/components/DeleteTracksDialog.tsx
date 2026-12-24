import { useState, type ReactNode } from 'react';
import { errorMessage } from '../lib/errors';
import { plural } from '../lib/format';
import { useDeleteTracks } from '../hooks/useDeleteTracks';
import { Button, ErrorBanner, Field, Modal } from './ui';

export interface DeleteTracksDialogProps {
  trackIds: readonly string[];
  /** Set for a single row; a batch names the count only, which is the whole copy budget. */
  trackTitle?: string;
  onClose: () => void;
  /** Called only after a successful delete, never on Cancel/Escape. */
  onDeleted?: () => void;
}

/**
 * The confirm dialog of `DESIGN.md` §6.3, for the one action that can destroy bytes.
 *
 * Two things are deliberate. The checkbox is checked by default because removal from the
 * library without the file coming back is what a user pressing Delete in a music player means
 * (`API.md` §8.2) — but the typed confirmation below it is what stops a mis-aimed keypress from
 * unlinking a file, and it is why there is no single-click path to `deleteFiles: true`.
 */
export function DeleteTracksDialog({
  trackIds,
  trackTitle,
  onClose,
  onDeleted,
}: DeleteTracksDialogProps): ReactNode {
  const [deleteFiles, setDeleteFiles] = useState(true);
  const [typed, setTyped] = useState('');
  const mutation = useDeleteTracks();

  const count = plural(trackIds.length, 'track');
  const confirmed = !deleteFiles || typed.trim().toUpperCase() === 'DELETE';
  const single = trackIds.length === 1;
  const title = single
    ? `Remove ${trackTitle ? `“${trackTitle}”` : 'this track'}?`
    : `Remove ${count}?`;

  // One sentence that agrees with its count (`DESIGN.md` §6.3): "the audio file stays … adds it
  // back" for one row, "the audio files stay … adds them back" for several. A plural sentence with
  // a singular subject reads as a bug, which is what the e2e journey caught.
  const body = deleteFiles
    ? `This removes ${count} from your library and deletes the audio ${single ? 'file' : 'files'} from the server. It cannot be undone.`
    : `This removes ${count} from your library. The audio ${single ? 'file stays' : 'files stay'} on the server and a rescan adds ${single ? 'it' : 'them'} back.`;

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            loading={mutation.isPending}
            disabled={!confirmed}
            onClick={() =>
              mutation.mutate(
                { trackIds, deleteFiles },
                {
                  onSuccess: () => {
                    onDeleted?.();
                    onClose();
                  },
                },
              )
            }
          >
            {deleteFiles ? 'Remove and delete files' : 'Remove from library'}
          </Button>
        </>
      }
    >
      <p className="confirm-body t-body-md">{body}</p>
      <label className="check-row">
        <input
          type="checkbox"
          checked={deleteFiles}
          onChange={(event) => setDeleteFiles(event.target.checked)}
        />
        <span className="t-body-md">Also delete the audio files from the server</span>
      </label>
      {deleteFiles ? (
        <Field label="Type DELETE to confirm">
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder="DELETE"
          />
        </Field>
      ) : null}
      {mutation.error ? (
        <ErrorBanner
          message={errorMessage(mutation.error instanceof Error ? mutation.error.message : null)}
        />
      ) : null}
    </Modal>
  );
}

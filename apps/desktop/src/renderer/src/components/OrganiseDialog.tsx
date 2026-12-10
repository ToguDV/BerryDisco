import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { plural } from '../lib/format';
import { errorMessage } from '../lib/errors';
import { canApplyOrganise, ORGANISE_CONFIRMATION, organiseApplyBody } from '../lib/organise';
import { request } from '../lib/api';
import { useUi } from '../store/ui';
import { Button, ErrorBanner, Field, Modal } from './ui';

/**
 * The typed confirmation for the one desktop action that moves the user's files
 * (DESIGN.md §6.4 pattern, as for deleting audio files). Opening this dialog, and
 * showing the dry-run plan behind it, moves nothing: `POST /library/organise/apply`
 * is called only from the confirm button, only with the typed word present.
 */
export function OrganiseDialog({
  moves,
  onClose,
}: {
  moves: number;
  onClose: () => void;
}): ReactNode {
  const [typed, setTyped] = useState('');
  const queryClient = useQueryClient();
  const showToast = useUi((state) => state.showToast);
  const confirmed = canApplyOrganise(typed, moves);

  const mutation = useMutation({
    mutationFn: () => request('POST', '/library/organise/apply', organiseApplyBody()),
    onSuccess: () => {
      showToast('Organise queued');
      void queryClient.invalidateQueries({ queryKey: ['organise-plan'] });
      onClose();
    },
  });

  return (
    <Modal
      title={`Organise ${plural(moves, 'track')}?`}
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
            onClick={() => mutation.mutate()}
          >
            Organise library
          </Button>
        </>
      }
    >
      <p className="confirm-body t-body-md">
        This moves {plural(moves, 'track')} to their canonical paths.
      </p>
      <Field label={`Type ${ORGANISE_CONFIRMATION} to confirm`}>
        <input
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder={ORGANISE_CONFIRMATION}
        />
      </Field>
      {mutation.error ? (
        <ErrorBanner
          message={errorMessage(mutation.error instanceof Error ? mutation.error.message : null)}
        />
      ) : null}
    </Modal>
  );
}

import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Playlist } from '@berrydisco/contracts';
import { newIdempotencyKey, request } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { RuleEditor, rulesToEditable, serializeRules } from './RuleEditor';
import { ErrorBanner, Field, Modal, Button } from './ui';
import { useUi } from '../store/ui';

interface PlaylistDialogProps {
  playlist?: Playlist;
  onClose: () => void;
  onSaved: (playlist: Playlist) => void;
}

export function PlaylistDialog({ playlist, onClose, onSaved }: PlaylistDialogProps): ReactNode {
  const queryClient = useQueryClient();
  const [name, setName] = useState(playlist?.name ?? '');
  const [isSmart, setIsSmart] = useState(playlist?.isSmart ?? false);
  const [rules, setRules] = useState(() => rulesToEditable(playlist?.rules));
  const [mode, setMode] = useState<'all' | 'any'>(playlist?.rules && 'any' in playlist.rules ? 'any' : 'all');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const showToast = useUi((state) => state.showToast);

  const submit = async (): Promise<void> => {
    setError(null);
    if (!name.trim()) {
      setError(errorMessage('validation_failed'));
      return;
    }
    setBusy(true);
    try {
      let body: Record<string, unknown>;
      if (isSmart) {
        body = playlist
          ? { name: name.trim(), rules: serializeRules(rules, mode) }
          : { name: name.trim(), isSmart: true, rules: serializeRules(rules, mode) };
      } else {
        body = { name: name.trim() };
      }
      const saved = playlist
        ? await request<Playlist>('PATCH', `/playlists/${playlist.id}`, body)
        : await request<Playlist>('POST', '/playlists', body, { idempotencyKey: newIdempotencyKey() });
      void queryClient.invalidateQueries({ queryKey: ['playlists'] });
      void queryClient.invalidateQueries({ queryKey: ['playlist', saved.id] });
      showToast(playlist ? 'Playlist saved' : 'Playlist created');
      onSaved(saved);
    } catch (submitError) {
      setError(errorMessage(submitError instanceof Error ? submitError.message : null));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={playlist ? 'Edit playlist' : 'New playlist'}
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {playlist ? 'Save changes' : 'Create playlist'}
          </Button>
        </>
      }
    >
      <form
        className="playlist-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label="Name">
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        {!playlist ? (
          <Field label="Type">
            <select
              value={isSmart ? 'smart' : 'manual'}
              onChange={(event) => setIsSmart(event.target.value === 'smart')}
            >
              <option value="manual">Manual</option>
              <option value="smart">Smart</option>
            </select>
          </Field>
        ) : null}
        {isSmart ? (
          <RuleEditor
            value={rules}
            mode={mode}
            onChange={(nextRules, nextMode) => {
              setRules(nextRules);
              setMode(nextMode);
            }}
          />
        ) : null}
        {error ? <ErrorBanner message={error} /> : null}
      </form>
    </Modal>
  );
}

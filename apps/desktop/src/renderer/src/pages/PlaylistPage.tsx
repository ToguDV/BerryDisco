import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronDown, ChevronUp, ListMusic, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import type { Playlist, PlaylistItem, SmartRule, SmartRules, Track } from '@berrydisco/contracts';
import { get, request, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDuration, plural } from '../lib/format';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { AddTracksDialog } from '../components/AddTracksDialog';
import { Artwork } from '../components/Artwork';
import { PlaylistDialog } from '../components/PlaylistDialog';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  IconButton,
  PageHeader,
  SkeletonRows,
} from '../components/ui';

async function loadAllItems(playlistId: string): Promise<PlaylistItem[]> {
  const items: PlaylistItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 100; page += 1) {
    const result: Page<PlaylistItem> = await get<Page<PlaylistItem>>(
      `/playlists/${playlistId}/items${queryString({ limit: 200, cursor: cursor || undefined })}`,
    );
    items.push(...result.items);
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return items;
}

function ruleValue(rule: SmartRule): string {
  if (Array.isArray(rule.value)) return rule.value.join(', ');
  return String(rule.value);
}

function RuleSummary({ rules }: { rules: SmartRules }): ReactNode {
  const list = 'all' in rules ? rules.all : rules.any;
  return (
    <div className="rule-summary">
      {list.map((rule, index) => (
        <span className="rule-chip t-numeric-md" key={index}>
          {rule.field} {rule.op} {ruleValue(rule)}
        </span>
      ))}
      <span className="rule-mode-mark t-label-xs">{'all' in rules ? 'ALL' : 'ANY'}</span>
    </div>
  );
}

export function PlaylistPage(): ReactNode {
  const { playlistId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const playQueue = usePlayer((state) => state.playQueue);
  const openTrack = useUi((state) => state.openTrack);
  const showToast = useUi((state) => state.showToast);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const playlist = useQuery({
    queryKey: ['playlist', playlistId],
    queryFn: () => get<Playlist>(`/playlists/${playlistId}`),
    enabled: Boolean(playlistId),
    retry: false,
  });

  const items = useQuery({
    queryKey: ['playlist-items', playlistId],
    queryFn: () => loadAllItems(playlistId),
    enabled: Boolean(playlistId),
    staleTime: 10_000,
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['playlist-items', playlistId] });
    void queryClient.invalidateQueries({ queryKey: ['playlist', playlistId] });
    void queryClient.invalidateQueries({ queryKey: ['playlists'] });
  };

  const reorder = useMutation({
    mutationFn: async ({ from, to }: { from: number; to: number }) => {
      const list = items.data ?? [];
      const order = list.map((item) => item.id);
      const [moved] = order.splice(from, 1);
      if (!moved) return;
      order.splice(to, 0, moved);
      return request('PATCH', `/playlists/${playlistId}/items`, { itemIds: order });
    },
    onSuccess: invalidate,
    onError: (error) => showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true }),
  });

  const removeItem = useMutation({
    mutationFn: (itemId: string) => request('DELETE', `/playlists/${playlistId}/items/${itemId}`),
    onSuccess: invalidate,
    onError: (error) => showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true }),
  });

  const removePlaylist = useMutation({
    mutationFn: () => request('DELETE', `/playlists/${playlistId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['playlists'] });
      showToast('Playlist deleted');
      navigate('/playlists');
    },
    onError: (error) => showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true }),
  });

  if (playlist.isPending) return <SkeletonRows count={10} />;
  if (playlist.error || !playlist.data) {
    return (
      <div className="route">
        <ErrorBanner message={errorMessage(playlist.error instanceof Error ? playlist.error.message : 'not_found')} />
        <Button variant="secondary" onClick={() => navigate('/playlists')}>
          Playlists
        </Button>
      </div>
    );
  }

  const value = playlist.data;
  const rows = items.data ?? [];
  const tracks = rows.map((item) => item.track).filter((track): track is Track => track !== null);

  const playAt = (index: number): void => {
    if (tracks.length === 0) return;
    const item = rows[index];
    if (!item?.track) return;
    const trackIndex = rows.slice(0, index).filter((entry) => entry.track !== null).length;
    playQueue(tracks, Math.max(0, trackIndex), value.name);
  };

  return (
    <div className="route">
      <PageHeader
        title={value.name}
        facts={
          <>
            {value.isSmart ? <Badge tone="berry">Smart</Badge> : null}
            <span className="t-numeric-md">{plural(value.itemCount, 'track')}</span>
            <span className="dim">·</span>
            <span className="t-numeric-md">{formatDuration(value.durationMs)}</span>
          </>
        }
        actions={
          <>
            <Button
              variant="primary"
              icon={<Play className="icon" aria-hidden />}
              disabled={tracks.length === 0}
              onClick={() => playQueue(tracks, 0, value.name)}
            >
              Play
            </Button>
            {!value.isSmart ? (
              <Button variant="secondary" icon={<Plus className="icon" aria-hidden />} onClick={() => setAdding(true)}>
                Add tracks
              </Button>
            ) : null}
            <IconButton label="Edit playlist" onClick={() => setEditing(true)}>
              <Pencil className="icon" aria-hidden />
            </IconButton>
            <IconButton label="Delete playlist" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="icon" aria-hidden />
            </IconButton>
          </>
        }
      />

      {value.isSmart && value.rules ? (
        <section className="section rules-section">
          <div className="section-head">
            <h2 className="t-title-sm">Rules</h2>
            <Button variant="ghost" onClick={() => setEditing(true)}>
              Edit rules
            </Button>
          </div>
          <RuleSummary rules={value.rules} />
        </section>
      ) : null}

      {items.error ? (
        <ErrorBanner
          message={errorMessage(items.error instanceof Error ? items.error.message : null)}
          onRetry={() => void items.refetch()}
        />
      ) : null}
      {items.isPending ? <SkeletonRows count={10} /> : null}

      {items.isSuccess && rows.length === 0 ? (
        <EmptyState
          icon={<ListMusic className="icon-xl" aria-hidden />}
          title={value.isSmart ? 'No matches' : 'Playlist empty'}
          action={
            value.isSmart ? (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Edit rules
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setAdding(true)}>
                Add tracks
              </Button>
            )
          }
        />
      ) : null}

      {rows.length > 0 ? (
        <table className="track-table playlist-table" aria-label={`${value.name} tracks`}>
          <colgroup>
            <col className="col-index" />
            <col className="col-title" />
            <col className="col-album" />
            <col className="col-duration" />
            <col className="col-actions" />
          </colgroup>
          <thead>
            <tr>
              <th className="col-index">#</th>
              <th>Title</th>
              <th>Album</th>
              <th className="col-duration">Time</th>
              <th className="col-actions">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item, index) => {
              const track = item.track;
              if (!track) return null;
              return (
                <tr
                  key={item.id}
                  tabIndex={0}
                  onDoubleClick={() => playAt(index)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      playAt(index);
                    }
                  }}
                >
                  <td className="col-index t-numeric-md index-number">{index + 1}</td>
                  <td>
                    <div className="track-cell">
                      <Artwork
                        title={track.title}
                        seed={track.albumId}
                        trackId={track.id}
                        hasCover={track.hasCover}
                        size="thumb"
                      />
                      <div className="track-main">
                        <button type="button" className="track-title" onClick={() => openTrack(track.id)}>
                          {track.title}
                        </button>
                        <span className="track-artist">
                          {track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="col-album">
                    <span className="cell-truncate">{track.albumTitle}</span>
                  </td>
                  <td className="col-duration t-numeric-md">{formatDuration(track.durationMs)}</td>
                  <td className="col-actions">
                    <div className="row-actions">
                      {!value.isSmart ? (
                        <>
                          <IconButton
                            label="Move up"
                            size="sm"
                            disabled={index === 0 || reorder.isPending}
                            onClick={() => reorder.mutate({ from: index, to: index - 1 })}
                          >
                            <ChevronUp className="icon-sm" aria-hidden />
                          </IconButton>
                          <IconButton
                            label="Move down"
                            size="sm"
                            disabled={index === rows.length - 1 || reorder.isPending}
                            onClick={() => reorder.mutate({ from: index, to: index + 1 })}
                          >
                            <ChevronDown className="icon-sm" aria-hidden />
                          </IconButton>
                          <IconButton
                            label="Remove track"
                            size="sm"
                            disabled={removeItem.isPending}
                            onClick={() => removeItem.mutate(item.id)}
                          >
                            <X className="icon-sm" aria-hidden />
                          </IconButton>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}

      {value.isSmart ? (
        <p className="t-numeric-md dim">
          {tracks.length} matching {tracks.length === 1 ? 'track' : 'tracks'}
        </p>
      ) : null}

      {adding ? (
        <AddTracksDialog
          playlistId={value.id}
          playlistName={value.name}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {editing ? (
        <PlaylistDialog
          playlist={value}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            invalidate();
          }}
        />
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          title="Delete playlist"
          body={`This removes ${value.name} and its ${plural(value.itemCount, 'track')}.`}
          confirmLabel="Delete playlist"
          destructive
          busy={removePlaylist.isPending}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => removePlaylist.mutate()}
        />
      ) : null}
    </div>
  );
}

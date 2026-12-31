import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ChevronDown,
  ChevronUp,
  ListMusic,
  Pause,
  Pencil,
  Play,
  Plus,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { Playlist, PlaylistItem, SmartRule, SmartRules, Track } from '@berrydisco/contracts';
import { get, request, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { invalidatePlaylistQueries } from '../lib/query-invalidation';
import { formatDuration, plural } from '../lib/format';
import { playPlaylist } from '../lib/playback';
import { nextRowIndex } from '../lib/roving';
import { accentForSeed, accentToken, usePageCrumb } from '../lib/afterglow';
import { artworkIndex } from '../lib/media';
import { currentTrack, usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { AddTracksDialog } from '../components/AddTracksDialog';
import { Artwork } from '../components/Artwork';
import { PlaylistDialog } from '../components/PlaylistDialog';
import { Button, ConfirmDialog, EmptyState, ErrorBanner, IconButton, SkeletonRows, cx } from '../components/ui';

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
    <div className="rule-chips rule-summary">
      {list.map((rule, index) => (
        <span className="rule-chip" key={index}>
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
  const playNext = usePlayer((state) => state.playNext);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const toggle = usePlayer((state) => state.toggle);
  const currentId = usePlayer((state) => currentTrack(state)?.id ?? null);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const openTrack = useUi((state) => state.openTrack);
  const showToast = useUi((state) => state.showToast);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shuffling, setShuffling] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const tableRef = useRef<HTMLTableElement>(null);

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
  usePageCrumb(playlist.data?.name);

  const rowCount = items.data?.length ?? 0;
  useEffect(() => {
    setActiveIndex((current) => {
      if (rowCount === 0) return 0;
      const next = Math.min(current, rowCount - 1);
      return next === current ? current : next;
    });
  }, [rowCount]);

  const accent = accentForSeed(playlist.data?.id ?? playlistId);
  const heroStyle = {
    ['--ambient-a' as string]: accentToken(accent, '500'),
    ['--ambient-b' as string]: accentToken(accent, '400'),
  } as CSSProperties;

  const invalidate = (): void => {
    invalidatePlaylistQueries(queryClient, playlistId);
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
      invalidatePlaylistQueries(queryClient);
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
  const coverIds = value.coverTrackIds.slice(0, 4);

  const playAt = (index: number): void => {
    if (tracks.length === 0) return;
    const item = rows[index];
    if (!item?.track) return;
    const trackIndex = rows.slice(0, index).filter((entry) => entry.track !== null).length;
    playQueue(tracks, Math.max(0, trackIndex), value.name);
  };

  const handleShuffle = async (): Promise<void> => {
    if (tracks.length === 0) return;
    setShuffling(true);
    try {
      const played = await playPlaylist(value.id, value.name, true);
      if (!played) showToast('Playlist empty');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    } finally {
      setShuffling(false);
    }
  };

  const activeRow = rows.length === 0 ? 0 : Math.min(activeIndex, rows.length - 1);
  const focusRow = (index: number): void => {
    setActiveIndex(index);
    const row = tableRef.current?.querySelector<HTMLElement>(
      `tr[data-playlist-row-index="${index}"]`,
    );
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: 'nearest' });
  };

  return (
    <div className="route">
      <div className="detail-hero playlist-hero" style={heroStyle}>
        <div
          className={cx('dh-bg', `artwork-${artworkIndex(value.id)}`)}
          aria-hidden
        />
        <div className="dh-scrim" aria-hidden />
        <div className="pl-cover-mosaic" aria-hidden>
          {coverIds.length > 0 ? (
            Array.from({ length: 4 }, (_, index) => {
              const trackId = coverIds[index % coverIds.length];
              if (!trackId) return null;
              return (
                <Artwork
                  key={`${trackId}-${index}`}
                  title={value.name}
                  seed={trackId}
                  trackId={trackId}
                  hasCover
                  size="fill"
                />
              );
            })
          ) : (
            <span className={`pl-cover-empty artwork-${artworkIndex(value.id)}`}>
              <ListMusic className="ic-xl" aria-hidden />
            </span>
          )}
        </div>
        <div className="dh-txt">
          <span className="eyebrow-sm">
            <span className="num">{value.isSmart ? 'SMART PLAYLIST' : 'PLAYLIST'}</span>
          </span>
          <h1 tabIndex={-1}>{value.name}</h1>
          <div className="dh-meta">
            <span className="t-numeric-md">{plural(value.itemCount, 'track')}</span>
            <span className="dot" aria-hidden />
            <span className="t-numeric-md">{formatDuration(value.durationMs)}</span>
          </div>
          {value.isSmart && value.rules ? <RuleSummary rules={value.rules} /> : null}
          <div className="dh-actions">
            <Button
              variant="primary"
              size="lg"
              icon={<Play className="ic-fill ic-sm" aria-hidden />}
              disabled={tracks.length === 0}
              onClick={() => playQueue(tracks, 0, value.name)}
            >
              Play
            </Button>
            <Button
              variant="secondary"
              icon={<Shuffle className="ic-sm" aria-hidden />}
              disabled={tracks.length === 0}
              loading={shuffling}
              onClick={() => void handleShuffle()}
            >
              Shuffle
            </Button>
            {!value.isSmart ? (
              <Button
                variant="secondary"
                icon={<Plus className="ic-sm" aria-hidden />}
                onClick={() => setAdding(true)}
              >
                Add tracks
              </Button>
            ) : (
              <Button
                variant="secondary"
                icon={<SlidersHorizontal className="ic-sm" aria-hidden />}
                onClick={() => setEditing(true)}
              >
                Edit rules
              </Button>
            )}
            <IconButton label="Edit playlist" onClick={() => setEditing(true)}>
              <Pencil className="icon" aria-hidden />
            </IconButton>
            <IconButton label="Delete playlist" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="icon" aria-hidden />
            </IconButton>
          </div>
        </div>
      </div>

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
        <section className="sec">
          <div className="sec-heading">
            <h2>Tracklist</h2>
            <span className="pill">{value.isSmart ? 'auto-updating' : 'manual order'}</span>
          </div>
          <table
            className="track-table playlist-table"
            aria-label={`${value.name} tracks`}
            ref={tableRef}
          >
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
                <th className="col-album">Album</th>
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
                const tabbable = index === activeRow;
                const isCurrent = currentId === track.id;
                const playing = isCurrent && isPlaying;
                const thumbnailLabel = playing ? `Pause ${track.title}` : `Play ${track.title}`;
                return (
                  <tr
                    key={item.id}
                    tabIndex={tabbable ? 0 : -1}
                    data-track-id={track.id}
                    data-playlist-row-index={index}
                    onDoubleClick={() => playAt(index)}
                    onFocus={() =>
                      setActiveIndex((current) => (current === index ? current : index))
                    }
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      const navigationKeys = new Set([
                        'ArrowUp',
                        'ArrowDown',
                        'Home',
                        'End',
                        'PageUp',
                        'PageDown',
                      ]);
                      if (
                        navigationKeys.has(event.key) &&
                        !event.altKey &&
                        !event.ctrlKey &&
                        !event.metaKey
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        const next = nextRowIndex(event.key, index, rows.length);
                        if (next !== null) focusRow(next);
                        return;
                      }
                      if (event.target !== event.currentTarget) return;
                      if (event.key !== 'Enter') return;
                      event.preventDefault();
                      if (event.shiftKey) playNext(track);
                      else if (event.ctrlKey || event.metaKey) addToQueue(track);
                      else playAt(index);
                    }}
                  >
                    <td className="col-index t-numeric-md index-number">{index + 1}</td>
                    <td>
                      <div className="track-cell">
                        <div className="track-art">
                          <Artwork
                            title={track.title}
                            seed={track.albumId}
                            trackId={track.id}
                            hasCover={track.hasCover}
                            size="thumb"
                          />
                          <button
                            type="button"
                            className="track-play"
                            aria-label={thumbnailLabel}
                            tabIndex={tabbable ? 0 : -1}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (event.detail > 1) return;
                              if (isCurrent) toggle();
                              else playAt(index);
                            }}
                            onDoubleClick={(event) => {
                              event.stopPropagation();
                              playAt(index);
                            }}
                          >
                            {playing ? (
                              <Pause className="icon-sm" aria-hidden />
                            ) : (
                              <Play className="icon-sm" aria-hidden />
                            )}
                          </button>
                        </div>
                        <div className="track-main">
                          <button
                            type="button"
                            className="track-title"
                            title={track.title}
                            tabIndex={tabbable ? 0 : -1}
                            onClick={() => openTrack(track.id)}
                          >
                            {track.title}
                          </button>
                          <span
                            className="track-artist"
                            title={
                              track.artists.map((artist) => artist.name).join(', ') ||
                              track.albumArtistName
                            }
                          >
                            {track.artists.map((artist) => artist.name).join(', ') ||
                              track.albumArtistName}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="col-album">
                      <span className="cell-truncate" title={track.albumTitle}>
                        {track.albumTitle}
                      </span>
                    </td>
                    <td className="col-duration t-numeric-md">{formatDuration(track.durationMs)}</td>
                    <td className="col-actions">
                      {!value.isSmart ? (
                        <div className="row-actions">
                          <IconButton
                            label="Move up"
                            size="sm"
                            tabIndex={tabbable ? 0 : -1}
                            disabled={index === 0 || reorder.isPending}
                            onClick={() => reorder.mutate({ from: index, to: index - 1 })}
                          >
                            <ChevronUp className="icon-sm" aria-hidden />
                          </IconButton>
                          <IconButton
                            label="Move down"
                            size="sm"
                            tabIndex={tabbable ? 0 : -1}
                            disabled={index === rows.length - 1 || reorder.isPending}
                            onClick={() => reorder.mutate({ from: index, to: index + 1 })}
                          >
                            <ChevronDown className="icon-sm" aria-hidden />
                          </IconButton>
                          <IconButton
                            label="Remove track"
                            size="sm"
                            tabIndex={tabbable ? 0 : -1}
                            disabled={removeItem.isPending}
                            onClick={() => removeItem.mutate(item.id)}
                          >
                            <X className="icon-sm" aria-hidden />
                          </IconButton>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}

      {value.isSmart ? (
        <p className="playlist-count t-numeric-sm dim">
          {tracks.length} matching {tracks.length === 1 ? 'track' : 'tracks'}
        </p>
      ) : null}

      {adding ? (
        <AddTracksDialog playlistId={value.id} playlistName={value.name} onClose={() => setAdding(false)} />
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

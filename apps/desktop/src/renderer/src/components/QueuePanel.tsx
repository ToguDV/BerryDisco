import type { ReactNode } from 'react';
import { ChevronDown, ChevronUp, Trash2, X } from 'lucide-react';
import { Artwork } from './Artwork';
import { EmptyState, IconButton, cx } from './ui';
import { currentTrack, usePlayer } from '../store/player';
import { reasonLabel } from '../lib/recommendations';
import { useUi } from '../store/ui';

export function QueuePanel(): ReactNode {
  const panel = useUi((state) => state.panel);
  const close = useUi((state) => state.closePanel);
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const active = usePlayer(currentTrack);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const move = usePlayer((state) => state.move);
  const removeAt = usePlayer((state) => state.removeAt);
  const clearQueue = usePlayer((state) => state.clearQueue);
  const reasons = usePlayer((state) => state.reasons);

  if (panel !== 'queue') return null;

  return (
    <>
      <div className="overlay-scrim" onClick={close} />
      <section className="drawer queue-panel" aria-label="Queue">
        <header className="drawer-head">
          <h2 className="t-title-md">Queue</h2>
          <div className="drawer-head-actions">
            <IconButton label="Clear queue" size="sm" onClick={clearQueue} disabled={queue.length === 0}>
              <Trash2 className="icon-sm" aria-hidden />
            </IconButton>
            <IconButton label="Close" size="sm" onClick={close}>
              <X className="icon" aria-hidden />
            </IconButton>
          </div>
        </header>
        <div className="drawer-body">
          {queue.length === 0 ? (
            <EmptyState icon={<span className="t-title-lg">—</span>} title="Nothing queued" />
          ) : (
            <ol className="queue-list">
              {queue.map((track, position) => {
                const reason = reasons[track.id];
                return (
                <li
                  key={`${track.id}-${position}`}
                  className={cx('queue-row', position === index && 'is-current', position === index && isPlaying && 'is-playing')}
                >
                  <span className="queue-index t-numeric-md">
                    {position === index && isPlaying ? (
                      // Same mark, same rule as the track table: a generic span cannot be named.
                      <span className="playing-mark" role="img" aria-label="Playing">
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      position + 1
                    )}
                  </span>
                  <Artwork
                    title={track.title}
                    seed={track.albumId}
                    trackId={track.id}
                    hasCover={track.hasCover}
                    size="thumb"
                    className="queue-art"
                  />
                  <span className="queue-main">
                    <span className="queue-title">{track.title}</span>
                    <span className="queue-artist">
                      {track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName}
                      {reason ? <span className="dim"> · {reasonLabel(reason)}</span> : null}
                    </span>
                  </span>
                  <span className="queue-actions">
                    <IconButton
                      label="Move up"
                      size="sm"
                      disabled={position === 0}
                      onClick={() => move(position, position - 1)}
                    >
                      <ChevronUp className="icon-sm" aria-hidden />
                    </IconButton>
                    <IconButton
                      label="Move down"
                      size="sm"
                      disabled={position === queue.length - 1}
                      onClick={() => move(position, position + 1)}
                    >
                      <ChevronDown className="icon-sm" aria-hidden />
                    </IconButton>
                    <IconButton label="Remove from queue" size="sm" onClick={() => removeAt(position)}>
                      <X className="icon-sm" aria-hidden />
                    </IconButton>
                  </span>
                </li>
                );
              })}
            </ol>
          )}
        </div>
        <footer className="drawer-foot t-numeric-md">
          {queue.length} queued{active ? ` · ${index + 1} of ${queue.length}` : ''}
        </footer>
      </section>
    </>
  );
}

import type { KeyboardEvent, ReactNode } from 'react';
import { Diamond, ListPlus, MoreHorizontal } from 'lucide-react';
import type { Track } from '@berrydisco/contracts';
import { usePlayer, currentTrack } from '../store/player';
import { useUi } from '../store/ui';
import { formatBitrate, formatDuration, formatSampleRate } from '../lib/format';
import { Artwork } from './Artwork';
import { IconButton, SkeletonRows, cx } from './ui';

interface TrackTableProps {
  tracks: Track[];
  contextLabel: string;
  label: string;
  loading?: boolean;
  showAlbum?: boolean;
}

export function TrackTable({
  tracks,
  contextLabel,
  label,
  loading = false,
  showAlbum = true,
}: TrackTableProps): ReactNode {
  const playQueue = usePlayer((state) => state.playQueue);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const playNext = usePlayer((state) => state.playNext);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const activeTrack = usePlayer(currentTrack);
  const openTrack = useUi((state) => state.openTrack);

  if (loading) return <SkeletonRows count={12} />;
  if (tracks.length === 0) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, track: Track, index: number): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) playNext(track);
      else if (event.ctrlKey || event.metaKey) addToQueue(track);
      else playQueue(tracks, index, contextLabel);
    }
  };

  return (
    <table className="track-table" aria-label={label}>
      <colgroup>
        <col className="col-index" />
        <col className="col-title" />
        {showAlbum ? <col className="col-album" /> : null}
        <col className="col-genre" />
        <col className="col-format" />
        <col className="col-bitrate" />
        <col className="col-duration" />
        <col className="col-actions" />
      </colgroup>
      <thead>
        <tr>
          <th className="col-index" scope="col">
            #
          </th>
          <th scope="col">Title</th>
          {showAlbum ? <th scope="col">Album</th> : null}
          <th className="col-genre" scope="col">
            Genre
          </th>
          <th className="col-format" scope="col">
            Format
          </th>
          <th className="col-bitrate" scope="col">
            Bitrate
          </th>
          <th className="col-duration" scope="col">
            Time
          </th>
          <th className="col-actions" scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {tracks.map((track, index) => {
          const playing = activeTrack?.id === track.id && isPlaying;
          const artists = track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName;
          return (
            <tr
              key={track.id}
              className={cx(playing && 'is-playing')}
              tabIndex={0}
              onDoubleClick={() => playQueue(tracks, index, contextLabel)}
              onKeyDown={(event) => onKeyDown(event, track, index)}
            >
              <td className="col-index">
                {playing ? (
                  <span className="playing-mark" aria-label="Playing">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : (
                  <span className="t-numeric-md index-number">{index + 1}</span>
                )}
              </td>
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
                    <button
                      type="button"
                      className="track-title"
                      onClick={() => openTrack(track.id)}
                    >
                      {track.title}
                    </button>
                    <span className="track-artist">
                      {artists}
                      {track.metadataConfidence === 'low' ? (
                        <Diamond className="icon-sm confidence-icon" aria-label="Needs review" />
                      ) : null}
                    </span>
                  </div>
                </div>
              </td>
              {showAlbum ? (
                <td className="col-album">
                  <span className="cell-truncate">{track.albumTitle}</span>
                </td>
              ) : null}
              <td className="col-genre">
                <span className="cell-truncate dim">{track.genreName ?? '—'}</span>
              </td>
              <td className="col-format t-numeric-md">
                {track.container.toUpperCase()} · {formatSampleRate(track.sampleRateHz)}
              </td>
              <td className="col-bitrate t-numeric-md">{formatBitrate(track.bitrateKbps)}</td>
              <td className="col-duration t-numeric-md">{formatDuration(track.durationMs)}</td>
              <td className="col-actions">
                <div className="row-actions">
                  <IconButton
                    label="Add to queue"
                    size="sm"
                    onClick={() => addToQueue(track)}
                  >
                    <ListPlus className="icon-sm" aria-hidden />
                  </IconButton>
                  <IconButton label="Track details" size="sm" onClick={() => openTrack(track.id)}>
                    <MoreHorizontal className="icon-sm" aria-hidden />
                  </IconButton>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

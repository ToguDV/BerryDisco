import { beforeEach, describe, expect, it } from 'vitest';
import type { Track } from '@berrydisco/contracts';
import {
  buildFullShuffleOrder,
  buildShuffleOrder,
  currentTrack,
  queueDisplayOrder,
  registerPlayerAudio,
  usePlayer,
} from './player';

function track(id: string, title = id, durationMs = 180_000): Track {
  return {
    id,
    title,
    albumId: 'album-1',
    albumTitle: 'Album',
    albumArtistId: 'artist-1',
    albumArtistName: 'Artist',
    artists: [{ id: 'artist-1', name: 'Artist' }],
    genreId: null,
    genreSlug: null,
    genreName: null,
    trackNo: 1,
    discNo: 1,
    year: 2026,
    durationMs,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 1000,
    bitrateMode: 'lossless',
    sampleRateHz: 44_100,
    channels: 2,
    fileSizeBytes: 1_000,
    sha256: `sha-${id}`,
    metadataConfidence: 'high',
    playCount: 0,
    lastPlayedAt: null,
    addedAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T00:00:00Z',
    hasCover: false,
    hasExternalCover: false,
    tagWriteStatus: 'none',
    tagWriteError: null,
  };
}

const ids = ['a', 'b', 'c', 'd'];
const queue = ids.map((id) => track(id));

function state(): ReturnType<typeof usePlayer.getState> {
  return usePlayer.getState();
}

beforeEach(() => {
  state().clearQueue();
  state().setShuffle(false);
  // cycleRepeat back to off regardless of the previous test's mode
  while (state().repeatMode !== 'off') state().cycleRepeat();
});

describe('buildShuffleOrder', () => {
  it('keeps the starting slot first and permutes the rest', () => {
    const order = buildShuffleOrder(4, 2, () => 0);
    expect(order[0]).toBe(2);
    expect([...order].sort((x, y) => x - y)).toEqual([0, 1, 2, 3]);
  });

  it('is the identity for a one-slot queue and empty for none', () => {
    expect(buildShuffleOrder(1, 0, () => 0.5)).toEqual([0]);
    expect(buildShuffleOrder(0, 0, () => 0.5)).toEqual([]);
  });

  it('builds a full permutation with no pinned first slot for shuffle-start', () => {
    expect(buildFullShuffleOrder(4, () => 0)).toEqual([1, 2, 3, 0]);
    expect([...buildFullShuffleOrder(5, () => 0.37)].sort((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4,
    ]);
    expect(buildFullShuffleOrder(0, () => 0)).toEqual([]);
  });
});

describe('linear playback (existing semantics)', () => {
  it('next/previous walk the queue and stop at the end with repeat off', () => {
    state().playQueue(queue, 0, 'ctx');
    state().next();
    expect(currentTrack(state())?.id).toBe('b');
    state().previous();
    expect(currentTrack(state())?.id).toBe('a');
    state().playQueue(queue, 3, 'ctx');
    state().next();
    expect(state().isPlaying).toBe(false);
    expect(currentTrack(state())?.id).toBe('d');
  });

  it('previous restarts the track past three seconds', () => {
    state().playQueue(queue, 1, 'ctx');
    state().setProgress(10_000, 180_000);
    state().previous();
    expect(currentTrack(state())?.id).toBe('b');
    expect(state().currentMs).toBe(0);
  });

  it('previous resets the registered audio element past three seconds instead of advancing', () => {
    const audio = { currentTime: 10 };
    registerPlayerAudio(audio);
    try {
      state().playQueue(queue, 1, 'ctx');
      state().setProgress(10_000, 180_000);
      state().previous();
      expect(audio.currentTime).toBe(0);
      expect(currentTrack(state())?.id).toBe('b');
      expect(state().currentMs).toBe(0);

      audio.currentTime = 2;
      state().setProgress(2_000, 180_000);
      state().previous();
      expect(currentTrack(state())?.id).toBe('a');
    } finally {
      registerPlayerAudio(null);
    }
  });
});

describe('repeat modes', () => {
  it('cycles off → all → one → off', () => {
    expect(state().repeatMode).toBe('off');
    state().cycleRepeat();
    expect(state().repeatMode).toBe('all');
    state().cycleRepeat();
    expect(state().repeatMode).toBe('one');
    state().cycleRepeat();
    expect(state().repeatMode).toBe('off');
  });

  it('repeat-one restarts the same track on trackEnded, but manual next still advances', () => {
    state().playQueue(queue, 1, 'ctx');
    state().cycleRepeat();
    state().cycleRepeat();
    state().trackEnded();
    expect(currentTrack(state())?.id).toBe('b');
    expect(state().currentMs).toBe(0);
    expect(state().isPlaying).toBe(true);
    state().next();
    expect(currentTrack(state())?.id).toBe('c');
  });

  it('repeat-all wraps manual next and automatic advance to the first track', () => {
    state().playQueue(queue, 3, 'ctx');
    state().cycleRepeat();
    state().next();
    expect(currentTrack(state())?.id).toBe('a');
    state().playQueue(queue, 3, 'ctx');
    state().trackEnded();
    expect(currentTrack(state())?.id).toBe('a');
    expect(state().isPlaying).toBe(true);
  });

  it('trackEnded with repeat off stops on the last track', () => {
    state().playQueue(queue, 3, 'ctx');
    state().trackEnded();
    expect(state().isPlaying).toBe(false);
    expect(currentTrack(state())?.id).toBe('d');
  });
});

describe('shuffle', () => {
  it('walks the permutation forwards and backwards with the current track first', () => {
    state().playQueue(queue, 1, 'ctx');
    // rng () => 0 makes Fisher–Yates deterministic: rest [0,2,3] → swaps → [2,3,0]
    state().setShuffle(true, () => 0);
    expect(state().shuffleOrder).toEqual([1, 2, 3, 0]);
    state().next();
    expect(currentTrack(state())?.id).toBe('c');
    state().next();
    expect(currentTrack(state())?.id).toBe('d');
    state().previous();
    expect(currentTrack(state())?.id).toBe('c');
    state().setShuffle(false);
    expect(state().shuffleOrder).toBeNull();
    state().next();
    expect(currentTrack(state())?.id).toBe('d');
  });

  it('keeps every queued slot exactly once across queue mutations', () => {
    state().playQueue(queue, 0, 'ctx');
    state().setShuffle(true, () => 0.25);
    state().addToQueue(track('e'));
    expect([...(state().shuffleOrder ?? [])].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4]);

    state().playNext(track('x'));
    expect([...(state().shuffleOrder ?? [])].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5]);
    // play-next sits immediately after the current slot in play order
    const order = state().shuffleOrder ?? [];
    expect(order[order.indexOf(0) + 1]).toBe(1);

    state().removeTracks(['b']);
    const afterRemoval = state().shuffleOrder ?? [];
    expect(afterRemoval).toHaveLength(5);
    expect([...afterRemoval].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4]);
  });

  it('remaps the permutation when the queue is reordered', () => {
    state().playQueue(queue, 0, 'ctx');
    state().setShuffle(true, () => 0);
    const before = state().shuffleOrder ?? [];
    const beforeIds = before.map((slot) => queue[slot]?.id);
    state().move(0, 2);
    const after = state().shuffleOrder ?? [];
    // the track sequence in play order is unchanged; only the slots moved
    expect(after.map((slot) => state().queue[slot]?.id)).toEqual(beforeIds);
    expect([...after].sort((x, y) => x - y)).toEqual([0, 1, 2, 3]);
  });

  it('repeat-all wraps within the shuffled order, not the queue', () => {
    state().playQueue(queue, 1, 'ctx');
    state().setShuffle(true, () => 0);
    state().cycleRepeat();
    state().next();
    state().next();
    state().next();
    expect(currentTrack(state())?.id).toBe('a');
    state().next();
    expect(currentTrack(state())?.id).toBe('b');
  });
});

describe('shuffle-start queues', () => {
  it('starts at the first slot of the full permutation instead of pinning source slot 0', () => {
    state().playQueue(queue, 0, 'ctx', { shuffleStart: true, rng: () => 0 });
    const order = state().shuffleOrder ?? [];
    expect(state().shuffle).toBe(true);
    expect(order).toEqual([1, 2, 3, 0]);
    expect(state().index).toBe(1);
    expect(currentTrack(state())?.id).toBe('b');
    state().next();
    expect(currentTrack(state())?.id).toBe('c');
    state().next();
    expect(currentTrack(state())?.id).toBe('d');
    state().next();
    expect(currentTrack(state())?.id).toBe('a');
  });
});

describe('pending seek (multi-device resume)', () => {
  it('playQueue carries startMs once; a manual seek or skip cancels it', () => {
    state().playQueue(queue, 0, 'ctx', { startMs: 42_000 });
    expect(state().pendingSeekMs).toBe(42_000);
    expect(state().currentMs).toBe(42_000);
    state().seek(1_000);
    expect(state().pendingSeekMs).toBeNull();

    state().playQueue(queue, 0, 'ctx', { startMs: 42_000 });
    state().next();
    expect(state().pendingSeekMs).toBeNull();
  });
});

describe('recommendation reasons in the queue', () => {
  it('stores reasons from playQueue options and prunes them with their tracks', () => {
    state().playQueue(queue, 0, 'Radio', {
      reasons: new Map([
        ['b', 'similar_to'],
        ['c', 'rediscover'],
      ]),
    });
    expect(state().reasons).toEqual({ b: 'similar_to', c: 'rediscover' });
    state().removeTracks(['b']);
    expect(state().reasons).toEqual({ c: 'rediscover' });
    state().playQueue(queue, 0, 'ctx');
    expect(state().reasons).toEqual({});
  });
});

describe('displayed queue reorder under shuffle', () => {
  it('reorders the displayed/shuffle order, not the hidden linear slots', () => {
    state().playQueue(queue, 0, 'ctx');
    state().setShuffle(true, () => 0);
    expect(state().shuffleOrder).toEqual([0, 2, 3, 1]);
    expect(queueDisplayOrder(state())).toEqual([0, 2, 3, 1]);

    // Move Delta (display position 2, queue slot 3) up one displayed row.
    state().moveDisplayed(2, 1);
    expect(queueDisplayOrder(state())).toEqual([0, 3, 2, 1]);
    expect(queueDisplayOrder(state()).map((slot) => state().queue[slot]?.id)).toEqual([
      'a',
      'd',
      'c',
      'b',
    ]);
    expect(state().shuffleOrder).toEqual([0, 3, 2, 1]);
    state().next();
    expect(currentTrack(state())?.id).toBe('d');

    // Moving Gamma down over Delta swaps the displayed rows and Next follows Delta.
    state().playQueue(queue, 0, 'ctx');
    state().setShuffle(true, () => 0);
    state().moveDisplayed(1, 2);
    expect(state().shuffleOrder).toEqual([0, 3, 2, 1]);
    expect(queueDisplayOrder(state()).map((slot) => state().queue[slot]?.id)).toEqual([
      'a',
      'd',
      'c',
      'b',
    ]);
    state().next();
    expect(currentTrack(state())?.id).toBe('d');
  });

  it('preserves raw linear move semantics when shuffle is off', () => {
    state().playQueue(queue, 0, 'ctx');
    state().moveDisplayed(0, 1);
    expect(state().queue.map((entry) => entry.id)).toEqual(['b', 'a', 'c', 'd']);
    expect(state().index).toBe(1);
    expect(queueDisplayOrder(state()).map((slot) => state().queue[slot]?.id)).toEqual([
      'a',
      'c',
      'd',
      'b',
    ]);
  });
});

describe('removing the current queue row under shuffle', () => {
  it('continues with the actual next row in shuffle play order', () => {
    state().playQueue(queue, 0, 'ctx');
    state().setShuffle(true, () => 0);
    expect(state().shuffleOrder).toEqual([0, 2, 3, 1]);
    expect(queueDisplayOrder(state()).map((slot) => state().queue[slot]?.id)).toEqual([
      'a',
      'c',
      'd',
      'b',
    ]);

    state().removeAt(0);
    expect(state().queue.map((track) => track.id)).toEqual(['b', 'c', 'd']);
    expect(currentTrack(state())?.id).toBe('c');
    expect(state().index).toBe(1);
    expect(state().isPlaying).toBe(true);
    state().next();
    expect(currentTrack(state())?.id).toBe('d');
  });

  it('stops at the end when the removed current row was last in shuffle order', () => {
    state().playQueue(queue, 0, 'ctx');
    state().setShuffle(true, () => 0);
    // Walk to the last slot of [0, 2, 3, 1] (track b, linear slot 1).
    state().next();
    state().next();
    state().next();
    expect(currentTrack(state())?.id).toBe('b');
    expect(state().index).toBe(1);

    state().removeAt(1);
    expect(state().queue.map((track) => track.id)).toEqual(['a', 'c', 'd']);
    expect(currentTrack(state())?.id).toBe('d');
    expect(state().index).toBe(2);
    expect(state().isPlaying).toBe(false);
  });

  it('removeTracks also follows the shuffle next row when the playing track is removed', () => {
    state().playQueue(queue, 0, 'ctx');
    state().setShuffle(true, () => 0);
    state().removeTracks(['a']);
    expect(state().queue.map((track) => track.id)).toEqual(['b', 'c', 'd']);
    expect(currentTrack(state())?.id).toBe('c');
    expect(state().shuffleOrder).toEqual([1, 2, 0]);
  });

  it('snapshot/restore round-trips queue order, current row and playback state', () => {
    state().playQueue(queue, 1, 'Album', {
      reasons: new Map([['b', 'similar_to']]),
    });
    state().setShuffle(true, () => 0);
    state().setProgress(42_000, 180_000);
    const snapshot = state().snapshotQueue();

    state().removeAt(1);
    expect(state().queue).toHaveLength(3);
    expect(currentTrack(state())?.id).toBe('c');

    state().restoreQueue(snapshot);
    expect(state().queue.map((track) => track.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(state().index).toBe(1);
    expect(currentTrack(state())?.id).toBe('b');
    expect(state().isPlaying).toBe(true);
    expect(state().currentMs).toBe(42_000);
    expect(state().pendingSeekMs).toBe(42_000);
    expect(state().shuffle).toBe(true);
    expect(state().shuffleOrder).toEqual(snapshot.shuffleOrder);
    expect(state().reasons).toEqual({ b: 'similar_to' });
    expect(state().contextLabel).toBe('Album');
  });
});

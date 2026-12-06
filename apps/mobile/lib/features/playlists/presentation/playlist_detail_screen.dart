import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/media/cover_reference.dart';
import '../../../design/tokens.g.dart';
import '../../../design/widgets/artwork_monogram.dart';
import '../../../design/widgets/berry_cover.dart';
import '../../../design/widgets/berry_empty_state.dart';
import '../../../design/widgets/berry_skeleton.dart';
import '../../../router.dart';
import '../../library/domain/entities.dart';
import '../../library/domain/format.dart';
import '../../library/presentation/widgets/failure_view.dart';
import '../../player/presentation/player_providers.dart';
import '../domain/playlist_entities.dart';
import 'playlists_providers.dart';
import 'widgets/playlist_prompts.dart';
import 'widgets/smart_rules_summary.dart';

/// Playlist detail (screen 8). Manual playlists are reorderable and editable;
/// smart playlists are evaluated on read by the server and expose their rules
/// instead of an order.
class PlaylistDetailScreen extends ConsumerWidget {
  const PlaylistDetailScreen({required this.playlistId, super.key});

  final String playlistId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detail = ref.watch(playlistDetailProvider(playlistId));
    final playlist = detail.value;
    return Scaffold(
      appBar: AppBar(
        title: Text(playlist?.name ?? 'Playlist'),
        actions: [
          if (playlist != null && !playlist.isSmart)
            IconButton(
              onPressed: () => context.push(Routes.playlistAdd(playlistId)),
              icon: const Icon(Icons.playlist_add),
              tooltip: 'Add tracks',
            ),
          if (playlist != null && playlist.isSmart)
            IconButton(
              onPressed: () => context.push(Routes.playlistRules(playlistId)),
              icon: const Icon(Icons.tune),
              tooltip: 'Edit rules',
            ),
          if (playlist != null) _PlaylistMenu(playlist: playlist),
        ],
      ),
      body: switch ((detail.hasError, playlist)) {
        (true, _) => FailureView(
          error: detail.error!,
          onRetry: () => ref.invalidate(playlistDetailProvider(playlistId)),
        ),
        (false, null) => const BerrySkeletonRows(),
        (false, final data?) => _PlaylistBody(playlist: data),
      },
    );
  }
}

class _PlaylistMenu extends ConsumerWidget {
  const _PlaylistMenu({required this.playlist});

  final PlaylistSummary playlist;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return PopupMenuButton<_PlaylistAction>(
      icon: const Icon(Icons.more_vert),
      color: BerryColor.surfaceOverlay,
      onSelected: (action) async {
        switch (action) {
          case _PlaylistAction.rename:
            final name = await promptPlaylistName(
              context,
              title: 'Rename playlist',
              initial: playlist.name,
            );
            if (name == null || !context.mounted) return;
            await ref.read(playlistCommandsProvider).rename(playlist.id, name);
          case _PlaylistAction.delete:
            final confirmed = await _confirmDelete(context, playlist);
            if (confirmed != true || !context.mounted) return;
            final done = await ref
                .read(playlistCommandsProvider)
                .delete(playlist.id);
            if (done && context.mounted) context.pop();
        }
      },
      itemBuilder: (context) => const [
        PopupMenuItem(value: _PlaylistAction.rename, child: Text('Rename')),
        PopupMenuItem(value: _PlaylistAction.delete, child: Text('Delete')),
      ],
    );
  }

  Future<bool?> _confirmDelete(BuildContext context, PlaylistSummary playlist) {
    return showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: BerryColor.surfaceRaised,
        title: Text('Delete ${playlist.name}?', style: BerryTypography.titleMd),
        content: Text(
          'This removes ${formatCount(playlist.itemCount)} items from the playlist.',
          style: BerryTypography.bodyMd,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Keep'),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(
              'Delete',
              style: BerryTypography.labelMd.copyWith(
                color: BerryColor.semanticDanger,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

enum _PlaylistAction { rename, delete }

class _PlaylistBody extends ConsumerWidget {
  const _PlaylistBody({required this.playlist});

  final PlaylistSummary playlist;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = playlistEntriesProvider(playlist.id);
    final entries = ref.watch(provider);
    final controller = ref.read(provider.notifier);
    final player = ref.read(playerControllerProvider.notifier);
    return entries.when(
      loading: () => const BerrySkeletonRows(),
      error: (error, _) => FailureView(
        error: error,
        onRetry: () => ref.read(provider.notifier).refresh(),
      ),
      data: (items) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (playlist.isSmart && playlist.rules != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                BerryLayout.mobileScreenGutter,
                BerrySpace.s2,
                BerryLayout.mobileScreenGutter,
                BerrySpace.s2,
              ),
              child: SmartRulesSummary(group: playlist.rules!),
            ),
          Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: BerryLayout.mobileScreenGutter,
              vertical: BerrySpace.s2,
            ),
            child: Row(
              children: [
                Text(
                  formatCount(playlist.itemCount),
                  style: BerryTypography.numericMd.copyWith(
                    color: BerryColor.textTertiary,
                  ),
                ),
                const SizedBox(width: BerrySpace.s1),
                Text(
                  playlist.itemCount == 1 ? 'track' : 'tracks',
                  style: BerryTypography.bodySm.copyWith(
                    color: BerryColor.textTertiary,
                  ),
                ),
                Text(
                  ' · ',
                  style: BerryTypography.bodySm.copyWith(
                    color: BerryColor.textTertiary,
                  ),
                ),
                Text(
                  formatDurationMs(playlist.durationMs),
                  style: BerryTypography.numericMd.copyWith(
                    color: BerryColor.textTertiary,
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: items.isEmpty
                ? BerryEmptyState(
                    icon: Icons.queue_music_outlined,
                    label: 'Playlist empty',
                    action: playlist.isSmart
                        ? null
                        : FilledButton(
                            onPressed: () =>
                                context.push(Routes.playlistAdd(playlist.id)),
                            child: const Text('Add tracks'),
                          ),
                  )
                : playlist.isSmart
                ? _ReadOnlyList(
                    entries: items,
                    onPlay: (index) => player.playQueue(
                      _tracks(items),
                      startIndex: _queueIndex(items, index),
                      context: playlist.name,
                    ),
                  )
                : _ReorderableList(
                    entries: items,
                    onPlay: (index) => player.playQueue(
                      _tracks(items),
                      startIndex: _queueIndex(items, index),
                      context: playlist.name,
                    ),
                    onReorder: controller.reorder,
                    onRemove: controller.remove,
                  ),
          ),
        ],
      ),
    );
  }

  /// The queue is the playlist itself, in playlist order, so next/previous stay
  /// inside it (`AC-19`). An entry whose track the server no longer hydrates is
  /// skipped, because there is nothing to stream.
  static List<Track> _tracks(List<PlaylistEntry> entries) => <Track>[
    for (final entry in entries)
      if (entry.track != null) entry.track!,
  ];

  /// Position of the tapped entry inside [_tracks], so a missing track earlier in
  /// the playlist cannot start the queue on the wrong row.
  static int _queueIndex(List<PlaylistEntry> entries, int entryIndex) {
    var index = 0;
    for (
      var position = 0;
      position < entryIndex && position < entries.length;
      position++
    ) {
      if (entries[position].track != null) index++;
    }
    return index;
  }
}

class _ReorderableList extends StatelessWidget {
  const _ReorderableList({
    required this.entries,
    required this.onPlay,
    required this.onReorder,
    required this.onRemove,
  });

  final List<PlaylistEntry> entries;
  final ValueChanged<int> onPlay;
  final void Function(int oldIndex, int newIndex) onReorder;
  final Future<void> Function(String itemId) onRemove;

  @override
  Widget build(BuildContext context) {
    return ReorderableListView.builder(
      buildDefaultDragHandles: false,
      itemCount: entries.length,
      onReorderItem: onReorder,
      itemBuilder: (context, index) {
        final entry = entries[index];
        return _EntryRow(
          key: ValueKey(entry.itemId),
          entry: entry,
          onTap: () => onPlay(index),
          onRemove: () => onRemove(entry.itemId),
          dragHandle: ReorderableDragStartListener(
            index: index,
            child: const Icon(
              Icons.drag_handle,
              size: BerrySize.iconMd,
              color: BerryColor.textTertiary,
            ),
          ),
        );
      },
    );
  }
}

class _ReadOnlyList extends StatelessWidget {
  const _ReadOnlyList({required this.entries, required this.onPlay});

  final List<PlaylistEntry> entries;
  final ValueChanged<int> onPlay;

  @override
  Widget build(BuildContext context) {
    return ListView.builder(
      itemCount: entries.length,
      itemBuilder: (context, index) {
        final entry = entries[index];
        return _EntryRow(
          key: ValueKey(entry.itemId),
          entry: entry,
          onTap: () => onPlay(index),
        );
      },
    );
  }
}

class _EntryRow extends StatelessWidget {
  const _EntryRow({
    required this.entry,
    required this.onTap,
    this.onRemove,
    this.dragHandle,
    super.key,
  });

  final PlaylistEntry entry;
  final VoidCallback onTap;

  /// Null on a smart playlist: its membership is computed, so removing an item
  /// would be a lie.
  final Future<void> Function()? onRemove;

  final Widget? dragHandle;

  @override
  Widget build(BuildContext context) {
    final track = entry.track;
    return InkWell(
      onTap: track == null ? null : onTap,
      child: SizedBox(
        height: BerryLayout.mobileRowHeight,
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: BerryLayout.mobileScreenGutter,
          ),
          child: Row(
            children: [
              if (track != null && track.hasCover)
                BerryCover(
                  reference: CoverReference.track(track.id),
                  label: track.albumTitle,
                  size: BerrySize.artworkRow,
                )
              else
                ArtworkMonogram(
                  label: track?.albumTitle ?? '?',
                  size: BerrySize.artworkRow,
                ),
              const SizedBox(width: BerrySpace.s3),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      track?.title ?? 'Missing track',
                      style: BerryTypography.titleSm,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: BerrySpace.px),
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            track?.artistLine ?? '',
                            style: BerryTypography.bodySm.copyWith(
                              color: BerryColor.textTertiary,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        Text(
                          ' · ',
                          style: BerryTypography.bodySm.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                        ),
                        Text(
                          formatDurationMs(track?.durationMs ?? 0),
                          style: BerryTypography.numericMd.copyWith(
                            color: BerryColor.textTertiary,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              if (onRemove != null)
                IconButton(
                  onPressed: onRemove,
                  icon: const Icon(Icons.remove_circle_outline),
                  iconSize: BerrySize.iconMd,
                  color: BerryColor.textTertiary,
                  tooltip: 'Remove',
                ),
              ?dragHandle,
            ],
          ),
        ),
      ),
    );
  }
}

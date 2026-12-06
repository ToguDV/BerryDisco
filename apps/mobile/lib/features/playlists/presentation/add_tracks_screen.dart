import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../design/tokens.g.dart';
import '../../../design/widgets/berry_empty_state.dart';
import '../../../design/widgets/berry_skeleton.dart';
import '../../library/domain/queries.dart';
import '../../library/presentation/library_providers.dart';
import '../../library/presentation/widgets/failure_view.dart';
import '../../library/presentation/widgets/track_row.dart';
import 'playlists_providers.dart';

/// Add tracks to a manual playlist: the library list, one tap per track.
///
/// Additive and idempotent per tap: `POST /playlists/{id}/items` appends, so the
/// screen keeps a set of the ids it has already sent in this visit and marks them,
/// instead of pretending the request was instant.
class AddTracksScreen extends ConsumerStatefulWidget {
  const AddTracksScreen({required this.playlistId, super.key});

  final String playlistId;

  @override
  ConsumerState<AddTracksScreen> createState() => _AddTracksScreenState();
}

class _AddTracksScreenState extends ConsumerState<AddTracksScreen> {
  static const TrackQuery _query = TrackQuery();

  final Set<String> _added = <String>{};

  @override
  Widget build(BuildContext context) {
    final list = ref.watch(trackListProvider(_query));
    return Scaffold(
      appBar: AppBar(title: const Text('Add tracks')),
      body: list.when(
        loading: () => const BerrySkeletonRows(),
        error: (error, _) => FailureView(
          error: error,
          onRetry: () => ref.read(trackListProvider(_query).notifier).refresh(),
        ),
        data: (data) {
          if (data.isEmpty) {
            return const BerryEmptyState(
              icon: Icons.library_music_outlined,
              label: 'Library empty',
            );
          }
          return ListView.builder(
            itemCount: data.items.length,
            itemBuilder: (context, index) {
              final track = data.items[index];
              final added = _added.contains(track.id);
              return Row(
                children: [
                  Expanded(
                    child: TrackRow(track: track, onTap: () => _add(track.id)),
                  ),
                  Padding(
                    padding: const EdgeInsets.only(right: BerrySpace.s2),
                    child: Icon(
                      added ? Icons.check : Icons.add,
                      size: BerrySize.iconMd,
                      color: added
                          ? BerryColor.semanticSuccess
                          : BerryColor.textSecondary,
                    ),
                  ),
                ],
              );
            },
          );
        },
      ),
    );
  }

  Future<void> _add(String trackId) async {
    if (_added.contains(trackId)) return;
    setState(() => _added.add(trackId));
    await ref
        .read(playlistEntriesProvider(widget.playlistId).notifier)
        .addTracks(<String>[trackId]);
    if (!mounted) return;
    // The server refused (for example a smart playlist): drop the check mark so
    // the row does not claim an item that does not exist.
    if (ref.read(playlistEntriesProvider(widget.playlistId)).hasError) {
      setState(() => _added.remove(trackId));
    }
  }
}

import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../../design/tokens.g.dart';
import '../../../../router.dart';
import '../playlists_providers.dart';

/// The two ways to start a playlist, offered as a sheet (`DESIGN.md` R2: create
/// actions may carry a label).
Future<void> showCreatePlaylistSheet(
  BuildContext context,
  WidgetRef ref,
) async {
  final kind = await showModalBottomSheet<_NewPlaylistKind>(
    context: context,
    backgroundColor: BerryColor.surfaceRaised,
    builder: (context) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(
            leading: const Icon(Icons.queue_music),
            title: const Text('Playlist'),
            onTap: () => Navigator.of(context).pop(_NewPlaylistKind.manual),
          ),
          ListTile(
            leading: const Icon(Icons.rule),
            title: const Text('Smart playlist'),
            onTap: () => Navigator.of(context).pop(_NewPlaylistKind.smart),
          ),
        ],
      ),
    ),
  );
  if (kind == null || !context.mounted) return;
  switch (kind) {
    case _NewPlaylistKind.manual:
      final name = await promptPlaylistName(context, title: 'New playlist');
      if (name == null || name.isEmpty || !context.mounted) return;
      final created = await ref
          .read(playlistCommandsProvider)
          .createManual(name);
      if (created == null || !context.mounted) return;
      unawaited(context.push(Routes.playlist(created.id)));
    case _NewPlaylistKind.smart:
      unawaited(context.push(Routes.newSmartPlaylist));
  }
}

/// Asks for a playlist name. Returns null when dismissed; an empty string is
/// rejected by the caller because the contract's `minLength` is 1.
Future<String?> promptPlaylistName(
  BuildContext context, {
  required String title,
  String initial = '',
}) {
  final controller = TextEditingController(text: initial);
  return showDialog<String>(
    context: context,
    builder: (context) => AlertDialog(
      backgroundColor: BerryColor.surfaceRaised,
      title: Text(title, style: BerryTypography.titleMd),
      content: TextField(
        controller: controller,
        autofocus: true,
        style: BerryTypography.bodyMd,
        textCapitalization: TextCapitalization.sentences,
        decoration: const InputDecoration(labelText: 'Name'),
        onSubmitted: (value) =>
            Navigator.of(context)
                .pop(value.trim().isEmpty ? null : value.trim()),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        TextButton(
          onPressed: () {
            final name = controller.text.trim();
            Navigator.of(context).pop(name.isEmpty ? null : name);
          },
          child: const Text('Save'),
        ),
      ],
    ),
  ).whenComplete(controller.dispose);
}

enum _NewPlaylistKind { manual, smart }

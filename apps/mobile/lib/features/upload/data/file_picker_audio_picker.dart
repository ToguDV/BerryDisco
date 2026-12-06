import 'package:file_picker/file_picker.dart';

import '../domain/audio_picker.dart';
import '../domain/upload_queue.dart';
import '../domain/upload_task.dart';

/// [AudioPicker] over `file_picker` (the Storage Access Framework on Android).
///
/// Multi-select, filtered by [allowedExtensions], which the caller reads from
/// `GET /server/info` → `limits.allowedCodecs` (`core/media/codec_allow_list.dart`). The
/// platform filter is advisory — the SAF document picker does not honour every extension
/// list — so everything it returns is handed back unfiltered and the caller splits it. Reading
/// container headers here would be a second decoder; the server decides (`ADR-0005`).
///
/// Android's picker reports a `content://` document; the plugin copies it into the app's cache
/// by default and that copy is the path handed to the queue, so the owner's file is read but
/// never moved (ADR-0005).
final class FilePickerAudioPicker implements AudioPicker {
  const FilePickerAudioPicker({required this.allowedExtensions});

  /// The extension list the dialog is filtered by, from the server's allow-list.
  final List<String> Function() allowedExtensions;

  @override
  Future<List<NewUpload>> pickAudioFiles() async {
    final List<PlatformFile> picked;
    try {
      picked = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: allowedExtensions(),
      );
    } on Object {
      // A dismissed or failed dialog is not a failure of the upload: nothing was
      // chosen, so nothing is queued and no error surface is created.
      return const <NewUpload>[];
    }
    final uploads = <NewUpload>[];
    for (final file in picked) {
      final path = file.path;
      if (path == null) continue;
      final size = file.lengthSync() ?? await file.length();
      if (size == null || size <= 0) continue;
      uploads.add(
        NewUpload(
          filePath: path,
          filename: file.name,
          sizeBytes: size,
          contentType: contentTypeForFilename(file.name),
        ),
      );
    }
    return uploads;
  }
}

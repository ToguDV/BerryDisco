import 'package:file_picker/file_picker.dart';

import '../domain/audio_picker.dart';
import '../domain/upload_queue.dart';
import '../domain/upload_task.dart';

/// [AudioPicker] over `file_picker` (the Storage Access Framework on Android).
///
/// Multi-select, filtered by the extensions the server accepts. Android's picker
/// reports a `content://` document; the plugin copies it into the app's cache by
/// default and that copy is the path handed to the queue, so the owner's file is
/// read but never moved (ADR-0005).
final class FilePickerAudioPicker implements AudioPicker {
  const FilePickerAudioPicker();

  @override
  Future<List<NewUpload>> pickAudioFiles() async {
    final List<PlatformFile> picked;
    try {
      picked = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: AudioPicker.extensions,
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

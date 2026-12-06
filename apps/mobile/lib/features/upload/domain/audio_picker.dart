import 'upload_queue.dart';

/// Device file picker, behind an interface.
///
/// The sheet asks for files and hands them to `UploadService.enqueue`; it never
/// opens a platform dialog itself, so the sheet's states are testable with a fake
/// picker and no device (`test/features/upload/upload_sheet_test.dart`).
abstract interface class AudioPicker {
  /// The eight extensions the server accepts (`docs/api/API.md` §7.3). Offering a
  /// file the server would reject with `unsupported_codec` is a failure the UI
  /// would have to explain; not offering it is a filter.
  static const List<String> extensions = <String>[
    'flac',
    'mp3',
    'm4a',
    'mp4',
    'aac',
    'ogg',
    'opus',
    'wav',
  ];

  /// Opens the picker and returns what was chosen, or an empty list when the
  /// dialog was dismissed. Never throws: a picker failure is a cancel.
  Future<List<NewUpload>> pickAudioFiles();
}

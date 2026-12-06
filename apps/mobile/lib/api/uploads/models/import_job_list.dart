// Hand-written in the swagger_parser output style: Dart and Flutter were not installed when
// `GET /imports?ids=` landed, so this file is the shape `dart run swagger_parser` emits for
// `ImportJobList`, written by hand. Regenerating replaces it with the real output.

import 'import_job.dart';

/// Batch answer for `GET /imports?ids=`. `items` holds the jobs that exist, in the order their ids were requested; a client maps them by `importId`, and an id that stays absent names no job this server knows.
class ImportJobList {
  const ImportJobList({required this.items, this.additionalProperties = const {}});

  factory ImportJobList.fromJson(Map<String, Object?> json) {
    return ImportJobList(
      items: (json["items"] as List<Object?>)
          .map((item) => ImportJob.fromJson(item as Map<String, Object?>))
          .toList(),
      additionalProperties: {
        for (final entry in json.entries)
          if (!_knownKeys.contains(entry.key)) entry.key: entry.value,
      },
    );
  }

  /// Import states, one per existing requested id.
  final List<ImportJob> items;

  static const _knownKeys = <String>{"items"};

  final Map<String, Object?> additionalProperties;

  Map<String, Object?> toJson() => {
    for (final entry in additionalProperties.entries)
      if (!_knownKeys.contains(entry.key)) entry.key: entry.value,
    "items": this.items.map((item) => item.toJson()).toList(),
  };
}

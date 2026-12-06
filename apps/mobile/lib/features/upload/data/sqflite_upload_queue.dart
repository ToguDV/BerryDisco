import 'dart:convert';

import 'package:sqflite/sqflite.dart';

import '../domain/upload_queue.dart';
import '../domain/upload_task.dart';

/// The upload queue in SQLite.
///
/// One row per file, one UPDATE per acknowledged chunk. The database file lives
/// in the app's own directory, so nothing about a queued upload depends on a
/// process being alive: a kill loses at most the chunk that was in flight, and
/// the resume path re-reads the truth from the server anyway.
///
/// Both the app (`sqflite`) and the tests (`sqflite_common_ffi`) drive this
/// class, so the SQL that runs in production is the SQL the resume test runs.
final class SqfliteUploadQueue implements UploadQueueStore {
  SqfliteUploadQueue({required this.factory, required this.path});

  final DatabaseFactory factory;
  final Future<String> Function() path;

  Future<Database>? _opening;
  Database? _database;

  static const int schemaVersion = 1;
  static const String table = 'upload_tasks';

  Future<Database> get _db => _opening ??= _open();

  Future<Database> _open() async {
    final db = await factory.openDatabase(
      await path(),
      options: OpenDatabaseOptions(
        version: schemaVersion,
        onConfigure: (db) async => db.execute('PRAGMA journal_mode = WAL'),
        onCreate: (db, version) async {
          await db.execute('''
            CREATE TABLE $table (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              file_path TEXT NOT NULL,
              filename TEXT NOT NULL,
              size_bytes INTEGER NOT NULL,
              open_key TEXT NOT NULL,
              stage TEXT NOT NULL,
              sha256 TEXT,
              content_type TEXT,
              upload_id TEXT,
              chunk_size_bytes INTEGER,
              chunk_count INTEGER,
              received_chunks TEXT NOT NULL DEFAULT '[]',
              bytes_acknowledged INTEGER NOT NULL DEFAULT 0,
              import_id TEXT,
              track_id TEXT,
              error_code TEXT,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            )
          ''');
          // One lookup per resume: "what is still open", oldest first.
          await db.execute(
            'CREATE INDEX ${table}_stage_created ON $table (stage, created_at)',
          );
        },
      ),
    );
    _database = db;
    return db;
  }

  @override
  Future<UploadTask> enqueue(
    NewUpload upload, {
    required String openKey,
    required DateTime now,
  }) async {
    final db = await _db;
    final existing = await db.query(
      table,
      where: 'file_path = ? AND stage NOT IN (?, ?, ?)',
      whereArgs: [
        upload.filePath,
        ...UploadStage.values
            .where((stage) => stage.isTerminal)
            .map((stage) => stage.name),
      ],
      orderBy: 'created_at ASC',
      limit: 1,
    );
    if (existing.isNotEmpty) return _fromRow(existing.first);

    final task = UploadTask(
      localId: 0,
      filePath: upload.filePath,
      filename: upload.filename,
      sizeBytes: upload.sizeBytes,
      openKey: openKey,
      stage: UploadStage.queued,
      contentType:
          upload.contentType ?? contentTypeForFilename(upload.filename),
      createdAt: now,
      updatedAt: now,
    );
    final id = await db.insert(table, _toRow(task));
    return task.copyWith(localId: id);
  }

  @override
  Future<List<UploadTask>> all() async {
    final db = await _db;
    final rows = await db.query(table, orderBy: 'created_at ASC, id ASC');
    return rows.map(_fromRow).toList(growable: false);
  }

  @override
  Future<List<UploadTask>> pending() async {
    final db = await _db;
    final rows = await db.query(
      table,
      where: 'stage NOT IN (?, ?, ?)',
      whereArgs: UploadStage.values
          .where((s) => s.isTerminal)
          .map((s) => s.name)
          .toList(),
      orderBy: 'created_at ASC, id ASC',
    );
    return rows.map(_fromRow).toList(growable: false);
  }

  @override
  Future<UploadTask> save(UploadTask task, {required DateTime now}) async {
    final db = await _db;
    final updated = task.copyWith(updatedAt: now);
    await db.update(
      table,
      _toRow(updated),
      where: 'id = ?',
      whereArgs: [task.localId],
    );
    return updated;
  }

  @override
  Future<UploadTask> saveChunk({
    required UploadTask task,
    required int index,
    required int chunkLength,
    required Set<int> receivedChunks,
    required DateTime now,
  }) async {
    final db = await _db;
    final updated = task.copyWith(
      receivedChunks: receivedChunks,
      bytesAcknowledged: task.bytesAcknowledged + chunkLength,
      stage: UploadStage.uploading,
      updatedAt: now,
    );
    // The index and the byte count move in one statement, so a kill cannot leave
    // a row that claims a chunk it never stored.
    await db.update(
      table,
      {
        'received_chunks': jsonEncode(_sortedChunks(updated.receivedChunks)),
        'bytes_acknowledged': updated.bytesAcknowledged,
        'stage': updated.stage.name,
        'updated_at': now.millisecondsSinceEpoch,
      },
      where: 'id = ?',
      whereArgs: [task.localId],
    );
    return updated;
  }

  @override
  Future<UploadTask> reset(UploadTask task, {required DateTime now}) async {
    final db = await _db;
    final updated = task.copyWith(
      stage: UploadStage.queued,
      clearRemote: true,
      clearError: true,
      clearTrack: true,
      updatedAt: now,
    );
    await db.update(
      table,
      _toRow(updated),
      where: 'id = ?',
      whereArgs: [task.localId],
    );
    return updated;
  }

  @override
  Future<void> remove(int localId) async {
    final db = await _db;
    await db.delete(table, where: 'id = ?', whereArgs: [localId]);
  }

  /// Closes the database. Tests call it; the app never does.
  Future<void> close() async {
    await _database?.close();
    _database = null;
    _opening = null;
  }

  static List<int> _sortedChunks(Set<int> chunks) => chunks.toList()..sort();

  Map<String, Object?> _toRow(UploadTask task) => {
    'file_path': task.filePath,
    'filename': task.filename,
    'size_bytes': task.sizeBytes,
    'open_key': task.openKey,
    'stage': task.stage.name,
    'sha256': task.sha256,
    'content_type': task.contentType,
    'upload_id': task.uploadId,
    'chunk_size_bytes': task.chunkSizeBytes,
    'chunk_count': task.chunkCount,
    'received_chunks': jsonEncode(_sortedChunks(task.receivedChunks)),
    'bytes_acknowledged': task.bytesAcknowledged,
    'import_id': task.importId,
    'track_id': task.trackId,
    'error_code': task.errorCode,
    'created_at': task.createdAt.millisecondsSinceEpoch,
    'updated_at': task.updatedAt.millisecondsSinceEpoch,
  };

  UploadTask _fromRow(Map<String, Object?> row) {
    final rawChunks = row['received_chunks'];
    return UploadTask(
      localId: row['id']! as int,
      filePath: row['file_path']! as String,
      filename: row['filename']! as String,
      sizeBytes: row['size_bytes']! as int,
      openKey: row['open_key']! as String,
      stage: uploadStageFromStorage(row['stage']! as String),
      createdAt: DateTime.fromMillisecondsSinceEpoch(
        row['created_at']! as int,
        isUtc: true,
      ),
      updatedAt: DateTime.fromMillisecondsSinceEpoch(
        row['updated_at']! as int,
        isUtc: true,
      ),
      sha256: row['sha256'] as String?,
      contentType: row['content_type'] as String?,
      uploadId: row['upload_id'] as String?,
      chunkSizeBytes: row['chunk_size_bytes'] as int?,
      chunkCount: row['chunk_count'] as int?,
      receivedChunks: rawChunks is String && rawChunks.isNotEmpty
          ? {
              for (final value in jsonDecode(rawChunks) as List<Object?>)
                if (value is int) value,
            }
          : const <int>{},
      bytesAcknowledged: row['bytes_acknowledged']! as int,
      importId: row['import_id'] as String?,
      trackId: row['track_id'] as String?,
      errorCode: row['error_code'] as String?,
    );
  }
}

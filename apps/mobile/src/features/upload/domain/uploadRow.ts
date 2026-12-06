import { uploadStageFromStorage, type UploadTask } from './uploadTask';

/** A persisted row, snake_case as Postgres and SQLite name things (AGENTS §5). */
export type UploadRow = {
  id: number;
  file_path: string;
  filename: string;
  size_bytes: number;
  open_key: string;
  stage: string;
  sha256: string | null;
  content_type: string | null;
  upload_id: string | null;
  chunk_size_bytes: number | null;
  chunk_count: number | null;
  /** JSON array of indexes, ascending. */
  received_chunks: string;
  bytes_acknowledged: number;
  import_id: string | null;
  track_id: string | null;
  error_code: string | null;
  created_at: number;
  updated_at: number;
};

const INTEGER = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback;

const TEXT_OR_NULL = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

/** Ascending, de-duplicated, integers only: a corrupt value loses the index, never the row. */
export function decodeChunks(raw: unknown): number[] {
  if (raw === null || raw === undefined || raw === '') return [];
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const out = new Set<number>();
  for (const entry of value) {
    if (typeof entry === 'number' && Number.isInteger(entry) && entry >= 0) out.add(entry);
  }
  return [...out].sort((a, b) => a - b);
}

export function encodeChunks(chunks: readonly number[]): string {
  const unique = new Set<number>();
  for (const chunk of chunks) {
    if (Number.isInteger(chunk) && chunk >= 0) unique.add(chunk);
  }
  return JSON.stringify([...unique].sort((a, b) => a - b));
}

/** The task as a row without its id: every write is an `INSERT` or an `UPDATE ... WHERE id = ?`. */
export function rowFromTask(task: UploadTask): Omit<UploadRow, 'id'> {
  return {
    file_path: task.filePath,
    filename: task.filename,
    size_bytes: task.sizeBytes,
    open_key: task.openKey,
    stage: task.stage,
    sha256: task.sha256,
    content_type: task.contentType,
    upload_id: task.uploadId,
    chunk_size_bytes: task.chunkSizeBytes,
    chunk_count: task.chunkCount,
    received_chunks: encodeChunks(task.receivedChunks),
    bytes_acknowledged: task.bytesAcknowledged,
    import_id: task.importId,
    track_id: task.trackId,
    error_code: task.errorCode,
    created_at: task.createdAt,
    updated_at: task.updatedAt,
  };
}

export function taskFromRow(row: UploadRow): UploadTask {
  return {
    localId: INTEGER(row.id, 0),
    filePath: typeof row.file_path === 'string' ? row.file_path : '',
    filename: typeof row.filename === 'string' ? row.filename : '',
    sizeBytes: INTEGER(row.size_bytes, 0),
    openKey: typeof row.open_key === 'string' ? row.open_key : '',
    stage: uploadStageFromStorage(typeof row.stage === 'string' ? row.stage : ''),
    createdAt: INTEGER(row.created_at, 0),
    updatedAt: INTEGER(row.updated_at, 0),
    sha256: TEXT_OR_NULL(row.sha256),
    contentType: TEXT_OR_NULL(row.content_type),
    uploadId: TEXT_OR_NULL(row.upload_id),
    chunkSizeBytes: typeof row.chunk_size_bytes === 'number' ? INTEGER(row.chunk_size_bytes, 0) : null,
    chunkCount: typeof row.chunk_count === 'number' ? INTEGER(row.chunk_count, 0) : null,
    receivedChunks: decodeChunks(row.received_chunks),
    bytesAcknowledged: INTEGER(row.bytes_acknowledged, 0),
    importId: TEXT_OR_NULL(row.import_id),
    trackId: TEXT_OR_NULL(row.track_id),
    errorCode: TEXT_OR_NULL(row.error_code),
  };
}

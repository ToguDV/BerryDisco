import { decodeChunks, encodeChunks, rowFromTask, taskFromRow, type UploadRow } from '@/features/upload/domain/uploadRow';
import type { UploadTask } from '@/features/upload/domain/uploadTask';

/**
 * The row↔task mapping is the only place a snake_case column becomes a camelCase field. It is a
 * pure function precisely so it can be tested without SQLite: the SQLite round trip cannot run
 * in this Node/Jest environment (no native module), so the mapping and the SQL are verified
 * separately — the mapping here, the statements on a device.
 */

const task: UploadTask = {
  localId: 7,
  filePath: '/music/01 Xtal.flac',
  filename: '01 Xtal.flac',
  sizeBytes: 30_015_488,
  openKey: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
  stage: 'uploading',
  createdAt: 1_796_464_800_000,
  updatedAt: 1_796_464_860_000,
  sha256: 'a'.repeat(64),
  contentType: 'audio/flac',
  uploadId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81',
  chunkSizeBytes: 8_388_608,
  chunkCount: 4,
  receivedChunks: [0, 2, 3],
  bytesAcknowledged: 25_165_824,
  importId: null,
  trackId: null,
  errorCode: null,
};

describe('upload row mapping', () => {
  it('round-trips a task through its row', () => {
    const row: UploadRow = { id: task.localId, ...rowFromTask(task) };
    expect(taskFromRow(row)).toEqual(task);
  });

  it('writes snake_case columns and epoch milliseconds', () => {
    const row = rowFromTask(task);
    expect(row.file_path).toBe('/music/01 Xtal.flac');
    expect(row.size_bytes).toBe(30_015_488);
    expect(row.chunk_size_bytes).toBe(8_388_608);
    expect(row.created_at).toBe(1_796_464_800_000);
    expect(row.received_chunks).toBe('[0,2,3]');
  });

  it('encodes the chunk list sorted and de-duplicated', () => {
    expect(encodeChunks([3, 0, 3, 1])).toBe('[0,1,3]');
    expect(decodeChunks('[3,0,1]')).toEqual([0, 1, 3]);
  });

  it('drops a corrupt chunk list instead of losing the row', () => {
    expect(decodeChunks('not json')).toEqual([]);
    expect(decodeChunks('{"a":1}')).toEqual([]);
    expect(decodeChunks('[0,"1",-2,1.5,2]')).toEqual([0, 2]);
    expect(decodeChunks(null)).toEqual([]);
    expect(decodeChunks(undefined)).toEqual([]);
  });

  it('tolerates a row written by a newer build', () => {
    const row: UploadRow = {
      id: 1,
      file_path: '/music/a.flac',
      filename: 'a.flac',
      size_bytes: 20,
      open_key: 'k',
      stage: 'teleporting',
      sha256: null,
      content_type: null,
      upload_id: null,
      chunk_size_bytes: null,
      chunk_count: null,
      received_chunks: '[]',
      bytes_acknowledged: 0,
      import_id: null,
      track_id: null,
      error_code: null,
      created_at: 1,
      updated_at: 2,
    };

    expect(taskFromRow(row).stage).toBe('queued');
  });
});

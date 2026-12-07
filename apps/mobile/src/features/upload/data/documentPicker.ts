import { getDocumentAsync, type DocumentPickerOptions, type DocumentPickerResult } from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';

import { uuidv7 } from '@/core/uuid';

import type { AudioPicker } from '../domain/audioPicker';
import { contentTypeForFilename, type NewUpload } from '../domain/uploadTask';

/** The picker's cache directory. One folder, so a clear of the cache drops every adopted file. */
const CACHE_FOLDER = 'uploads';

export type PickedDocument = {
  uri: string;
  name: string;
  size?: number | null;
};

export type AdoptedDocument = { path: string; sizeBytes: number };

export type DocumentPickerAudioPickerDeps = {
  /** Injected by a test; production opens the system dialog. */
  pick?: (options: DocumentPickerOptions) => Promise<DocumentPickerResult>;
  /** Injected by a test; production moves the picked file into the app cache. */
  adopt?: (document: PickedDocument) => Promise<AdoptedDocument | null>;
};

/**
 * `AudioPicker` over `expo-document-picker` (the Storage Access Framework on Android).
 *
 * Multi-select, then every asset is copied into the app's own cache and that copy is the path
 * handed to the queue: the owner's file is read but never moved (ADR-0005), and the queue keeps
 * a path that survives the SAF grant.
 *
 * **The dialog filter is a MIME filter, not an extension list.** The Flutter client passed
 * `allowedExtensions` because `file_picker` supports it; the SAF document picker picks by MIME,
 * and a provider that reports `.flac` as `application/octet-stream` would be hidden by a strict
 * list. So the dialog offers `audio/*` and the sheet splits the result against the server's
 * allow-list (`domain/codecAllowList.ts`): offering a file the server refuses is a count line,
 * hiding one is a bug. Reading container headers here would be a second decoder; the server
 * decides (ADR-0005).
 */
export class DocumentPickerAudioPicker implements AudioPicker {
  private readonly pick: (options: DocumentPickerOptions) => Promise<DocumentPickerResult>;
  private readonly adopt: (document: PickedDocument) => Promise<AdoptedDocument | null>;

  constructor(deps: DocumentPickerAudioPickerDeps = {}) {
    this.pick = deps.pick ?? getDocumentAsync;
    this.adopt = deps.adopt ?? adoptIntoCache;
  }

  async pickAudioFiles(): Promise<NewUpload[]> {
    let result: DocumentPickerResult;
    try {
      result = await this.pick({ type: 'audio/*', multiple: true, copyToCacheDirectory: true });
    } catch {
      // A dismissed or failed dialog is not a failure of the upload: nothing was chosen, so
      // nothing is queued and no error surface is created.
      return [];
    }
    if (result.canceled || !result.assets) return [];

    const uploads: NewUpload[] = [];
    for (const asset of result.assets) {
      const adopted = await this.adopt({
        uri: asset.uri,
        name: asset.name,
        size: asset.size ?? null,
      }).catch(() => null);
      if (!adopted) continue;
      if (adopted.sizeBytes <= 0) continue;
      uploads.push({
        filePath: adopted.path,
        filename: asset.name,
        sizeBytes: adopted.sizeBytes,
        contentType: contentTypeForFilename(asset.name),
      });
    }
    return uploads;
  }
}

/**
 * Moves the picked file into `cache/uploads/`.
 *
 * The dialog already copied the asset into the cache (`copyToCacheDirectory: true`), so this is
 * a rename inside the same volume, not a second copy of a 500 MB file. A move that fails on a
 * `content://` URI falls back to a copy, and a copy that fails returns null — the file is
 * skipped rather than queued with a path the reader cannot open.
 */
export async function adoptIntoCache(document: PickedDocument): Promise<AdoptedDocument | null> {
  const directory = new Directory(Paths.cache, CACHE_FOLDER);
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });

  const source = new File(document.uri);
  if (!source.exists) return null;
  const name = `${uuidv7()}-${document.name.replace(/[/\\]/g, '_')}`;
  const target = new File(directory, name);

  try {
    await source.move(target);
  } catch {
    try {
      await source.copy(target);
    } catch {
      return null;
    }
  }
  return { path: target.uri, sizeBytes: typeof target.size === 'number' ? target.size : 0 };
}

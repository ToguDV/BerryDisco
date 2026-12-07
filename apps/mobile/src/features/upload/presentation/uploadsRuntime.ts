import { api, tokenGate } from '@/core/services';
import { serverFailure } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';
import { uuidv7 } from '@/core/uuid';

import { ApiUploadGateway } from '../data/apiUploadGateway';
import { DocumentPickerAudioPicker } from '../data/documentPicker';
import { IoUploadFileSource } from '../data/ioUploadFileSource';
import { NoopUploadKeepAlive } from '../data/noopKeepAlive';
import { SqliteUploadQueue } from '../data/sqliteUploadQueue';
import { CodecAllowList } from '../domain/codecAllowList';
import { isServerCode, UploadEngine } from '../domain/uploadEngine';
import { createUploadsController, type UploadsController } from './uploadsController';

/**
 * The composition root for uploads: one controller per process, built on first use.
 *
 * It is deliberately not a module-level `new` chain: importing this file must not open SQLite or
 * the file system, so the sheet's tests can import the screen without a device. `uploadsController()`
 * is called from `app/upload.tsx`, which is the route the user opened.
 *
 * The codec allow-list stays on the reference set until a `/server/info` read adopts the
 * server's answer; the gateway already fetches that endpoint for `maxUploadBytes`, and wiring
 * the answer into `adopt()` belongs with the settings surface rather than a second read here.
 */
let singleton: UploadsController | null = null;

export const uploadCodecAllowList = new CodecAllowList();

export function uploadsController(): UploadsController {
  if (singleton) return singleton;

  const engine = new UploadEngine({
    gateway: new ApiUploadGateway({
      api,
      accessToken: () => tokenGate.accessToken,
      // The chunk `PUT` bypasses `ApiClient`, so the single rotation `API.md` §5 asks for on
      // `token_expired` is wired here; the gate keeps it single-flight across both paths.
      rotate: () => tokenGate.rotate(),
    }),
    queue: new SqliteUploadQueue(),
    files: new IoUploadFileSource(),
    // No foreground service in this build; see `data/noopKeepAlive.ts` for what that costs.
    keepAlive: new NoopUploadKeepAlive(),
    now: () => Date.now(),
    newId: () => uuidv7(),
    onFailure: (code) => {
      // A failed file has no row on screen if the sheet is closed, so its failure lands on the
      // one app-wide failure surface. Local file codes are the row's copy, not a server answer.
      if (isServerCode(code)) useFailureSurface.getState().show(serverFailure(0, code));
    },
  });

  singleton = createUploadsController({
    engine,
    picker: new DocumentPickerAudioPicker(),
    allowList: uploadCodecAllowList,
  });
  return singleton;
}

import { useEffect, useSyncExternalStore } from 'react';

import type { UploadsController, UploadsSummary } from './uploadsController';

/**
 * The queue as a hook: the rows the sheet draws, plus a drain on mount.
 *
 * `useSyncExternalStore` rather than a local copy of the rows, because the engine owns them and
 * a screen must never hold a second version of the queue (`ADR-0007`). The `pump` runs once per
 * controller, not once per render: a rebuild of the sheet must not start a second transfer, and
 * the controller's own guard makes a concurrent call a no-op anyway.
 *
 * Closing the sheet unmounts the subscriber; it does not stop the engine. Re-opening it pumps
 * again, which is the "resume where the queue is" behaviour the rows describe, and one `pump`
 * is a drain: it keeps going while the queue is still moving, so mounting the sheet is not what
 * keeps a folder import alive.
 */
export function useUploads(controller: UploadsController): UploadsSummary {
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  useEffect(() => {
    void controller.pump();
  }, [controller]);

  return snapshot;
}

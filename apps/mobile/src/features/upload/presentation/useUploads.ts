import { useEffect, useSyncExternalStore } from 'react';

import type { UploadsController, UploadsSummary } from './uploadsController';

/**
 * The queue as a hook: the rows the sheet draws, plus one pass on mount.
 *
 * `useSyncExternalStore` rather than a local copy of the rows, because the engine owns them and
 * a screen must never hold a second version of the queue (`ADR-0007`). The `pump` runs once per
 * controller, not once per render: a rebuild of the sheet must not start a second transfer, and
 * the controller's own guard makes a concurrent call a no-op anyway.
 *
 * Closing the sheet unmounts the subscriber; it does not stop the engine. Re-opening it pumps
 * again, which is exactly the "resume where the queue is" behaviour the rows describe.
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

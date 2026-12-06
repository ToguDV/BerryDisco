import { useRouter } from 'expo-router';

import { Sheet } from '@/design/components';

import { UploadSheet } from '@/features/upload/presentation/UploadSheet';
import { uploadsController } from '@/features/upload/presentation/uploadsRuntime';

/**
 * `/upload`: the upload sheet, presented as a transparent modal by the root layout.
 *
 * The route owns the two things the sheet must not: the frame (90 % sheet, handle, scrim) and
 * the way back. Closing it does not stop the queue — the rows are in SQLite and the controller is
 * process-wide — so Back is a navigation, not a cancellation.
 */
export default function UploadRoute() {
  const router = useRouter();
  const controller = uploadsController();
  const close = () => {
    // A cold start straight to `/upload` has no history to go back to; the sheet then lands on
    // the Library tab, which is where `DESIGN.md` §5.4 item 1 puts it.
    if (router.canGoBack()) router.back();
    else router.replace('/library');
  };

  return (
    <Sheet visible height="90%" onDismiss={close}>
      <UploadSheet controller={controller} onClose={close} />
    </Sheet>
  );
}

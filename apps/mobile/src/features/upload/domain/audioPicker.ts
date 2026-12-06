import type { NewUpload } from './uploadTask';

/**
 * Device file picker, behind an interface.
 *
 * The sheet asks for files and hands them to the controller; it never opens a platform dialog
 * itself, so the sheet's states are testable with a fake picker and no device
 * (`upload_sheet.test.tsx`).
 *
 * The accept-list is not a constant here: the implementation filters the dialog by the
 * extensions derived from `limits.allowedCodecs` (`domain/codecAllowList.ts`), and the sheet
 * splits the result, because offering a file the server would reject with `unsupported_codec`
 * is a failure the UI would have to explain, while not offering it is a filter.
 */
export type AudioPicker = {
  /**
   * Opens the picker and returns what was chosen, or an empty list when the dialog was
   * dismissed. Never throws: a picker failure is a cancel. The list is what the dialog
   * returned, not what is supported: the caller splits it (`splitAudioFiles`).
   */
  pickAudioFiles(): Promise<NewUpload[]>;
};

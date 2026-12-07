import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { isErrorCode, uploadFailureMessage } from '@/core/errors/apiFailure';
import { formatBytes, formatCount } from '@/features/library/domain/format';
import { BerryText } from '@/design/components/BerryText';
import { Button } from '@/design/components/Button';
import { Divider } from '@/design/components/Divider';
import { EmptyState } from '@/design/components/EmptyState';
import { IconButton } from '@/design/components/IconButton';
import { ProgressBar } from '@/design/components/ProgressBar';
import { theme } from '@/design/theme';
import { t } from '@/i18n';

import { splitAudioFiles } from '../domain/codecAllowList';
import { isTerminalStage, uploadProgress, type UploadTask } from '../domain/uploadTask';
import { useUploads } from './useUploads';
import type { UploadsController } from './uploadsController';

export type UploadSheetProps = {
  controller: UploadsController;
  /** Route back. The scrim does the same through `Sheet`'s `onDismiss`. */
  onClose?: () => void;
};

/**
 * The upload surface: one row per file the queue knows about.
 *
 * It reads the controller's snapshot and calls the controller's own `cancel`/`retry`/`cancelAll`;
 * it does not touch the engine, open a session or hold any transfer state. Everything it shows
 * is the queue's persisted state, so closing the sheet changes nothing about the upload.
 *
 * The rows are the Flutter sheet's (`upload_sheet.dart`): filename, one stage line with the size,
 * a progress bar unless the row is terminal, and Retry/Cancel. The copy is the same, to the
 * space before `%` (`DESIGN.md` §7).
 */
export function UploadSheet({ controller, onClose }: UploadSheetProps) {
  // One subscription, one pump on mount. See `useUploads` for why both live there.
  const snapshot = useUploads(controller);

  const [picking, setPicking] = useState(false);
  /**
   * Files the last pick refused because the server would not import them. One count line, not
   * one failed row each; cleared when the dialog opens again.
   */
  const [skipped, setSkipped] = useState(0);
  /**
   * How many rows the last stop removed, for one settled line. It is shown only while nothing is
   * stoppable again, so a queue that resumes elsewhere cannot sit under a stale receipt.
   */
  const [stopped, setStopped] = useState(0);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function pick(): Promise<void> {
    setPicking(true);
    setSkipped(0);
    setStopped(0);
    try {
      const files = await controller.pickFiles();
      if (!mounted.current) return;
      // The dialog filter is advisory, so the split happens here: only what the server allows is
      // queued, and the rest becomes one count (`DESIGN.md` §7).
      const split = splitAudioFiles(
        files,
        (file) => file.filename,
        controller.allowList.extensionSet,
      );
      if (split.skipped > 0) setSkipped(split.skipped);
      if (split.supported.length === 0) return;
      await controller.enqueue(split.supported);
    } finally {
      if (mounted.current) setPicking(false);
    }
  }

  /** "Stop all": one tap, no confirmation prose. The count in the label is the agreement. */
  async function stop(): Promise<void> {
    const count = await controller.cancelAll();
    if (mounted.current) setStopped(count);
  }

  const { tasks, working, stoppable } = snapshot;

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.title}>
          <BerryText variant="titleMd">{t('upload.title')}</BerryText>
        </View>
        <Button
          label={picking ? t('upload.choosing') : t('upload.chooseFiles')}
          size="md"
          disabled={picking}
          onPress={() => void pick()}
          testID="choose-files"
        />
        {onClose ? (
          <IconButton icon="x" label={t('common.close')} size="sm" onPress={onClose} />
        ) : null}
      </View>

      {skipped > 0 ? (
        <View style={styles.skippedRow}>
          <BerryText variant="bodySm" tone="tertiary">
            {skippedCopy(skipped)}
          </BerryText>
        </View>
      ) : null}

      {working ? (
        <View style={styles.aggregate}>
          <ProgressBar value={snapshot.progress} />
        </View>
      ) : null}

      {tasks.length === 0 ? (
        <View style={styles.emptySlot}>
          {/* No action: the header already carries the one filled button on this surface
              (DESIGN.md §1.1 — one primary action visible at a time). */}
          <EmptyState icon="upload" title={t('upload.empty')} />
        </View>
      ) : (
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
          {tasks.map((task, index) => (
            <View key={task.localId}>
              {index > 0 ? <Divider /> : null}
              <UploadRow
                task={task}
                onCancel={
                  isTerminalStage(task.stage) ? undefined : () => void controller.cancel(task.localId)
                }
                onRetry={task.stage === 'failed' ? () => void controller.retry(task.localId) : undefined}
              />
            </View>
          ))}
        </ScrollView>
      )}

      {stoppable > 0 || stopped > 0 ? (
        <View style={styles.footer}>
          <View style={styles.footerAction}>
            {stoppable > 0 ? (
              <Button
                label={stopCopy(stoppable)}
                variant="destructive"
                size="md"
                onPress={() => void stop()}
                testID="stop-all"
              />
            ) : (
              <BerryText variant="numericMd" tone="secondary" testID="stop-receipt">
                {stoppedCopy(stopped)}
              </BerryText>
            )}
          </View>
        </View>
      ) : null}
    </View>
  );
}

type UploadRowProps = {
  task: UploadTask;
  onCancel?: () => void;
  onRetry?: () => void;
};

/** One file's row: name, one stage line with the size, one bar, at most one action. */
function UploadRow({ task, onCancel, onRetry }: UploadRowProps) {
  const failed = task.stage === 'failed';
  return (
    <View style={styles.row}>
      <View style={styles.rowBody}>
        <BerryText variant="titleSm" truncated numberOfLines={1}>
          {task.filename}
        </BerryText>
        <View style={styles.metaRow}>
          <BerryText
            variant="bodySm"
            tone={failed ? 'danger' : 'tertiary'}
            truncated
            numberOfLines={1}
            style={styles.stage}
            testID={`stage-${task.localId}`}
          >
            {stageCopy(task)}
          </BerryText>
          <BerryText variant="bodySm" tone="tertiary">
            {' · '}
          </BerryText>
          <BerryText variant="numericMd" tone="tertiary">
            {formatBytes(task.sizeBytes)}
          </BerryText>
        </View>
        {isTerminalStage(task.stage) ? null : (
          <View style={styles.rowBar}>
            <ProgressBar
              // The server-side import has no honest percentage in this contract, so the bar is
              // indeterminate while it runs (`DESIGN.md` §5.3 item 6).
              value={task.stage === 'importing' ? undefined : uploadProgress(task)}
              tone={failed ? 'danger' : 'upload'}
              label={t('upload.progressLabel', { filename: task.filename })}
            />
          </View>
        )}
      </View>
      {onRetry ? (
        <IconButton icon="refresh-cw" label={t('common.retry')} size="sm" onPress={onRetry} />
      ) : null}
      {onCancel ? (
        <IconButton
          icon="x"
          label={t('common.cancel')}
          size="sm"
          tone="tertiary"
          onPress={onCancel}
        />
      ) : null}
    </View>
  );
}

/** Per-file stage text: the queue's own vocabulary, one line, no explanation (`DESIGN.md` §7). */
export function stageCopy(task: UploadTask): string {
  switch (task.stage) {
    case 'queued':
      return t('upload.stage.queued');
    case 'hashing':
      return t('upload.stage.checking');
    case 'uploading':
      return t('upload.stage.uploading', { percent: Math.round(uploadProgress(task) * 100) });
    case 'importing':
      return t('upload.stage.importing');
    case 'done':
      return t('upload.stage.done');
    case 'duplicate':
      return t('upload.stage.duplicate');
    case 'failed':
      return failureCopy(task.errorCode);
  }
}

/** The shared copy table, not a new sentence per row. */
function failureCopy(code: string | null): string {
  if (code === 'file_changed' || code === 'file_unreadable') return uploadFailureMessage(code);
  if (isErrorCode(code)) return uploadFailureMessage(code);
  return uploadFailureMessage('internal_error');
}

/** A count and a noun: no sentence, no explanation (`DESIGN.md` §1.1 R1, §7). */
export function skippedCopy(skipped: number): string {
  return t('upload.skipped', { count: formatCount(skipped), unit: fileUnit(skipped) });
}

/** Verb, count, object: the label is the whole confirmation (`DESIGN.md` §7). */
export function stopCopy(count: number): string {
  return t('upload.stop', { count: formatCount(count), unit: uploadUnit(count) });
}

/** The same count, past tense, and nothing else. */
export function stoppedCopy(count: number): string {
  return t('upload.stopped', { count: formatCount(count), unit: uploadUnit(count) });
}

/** `file` or `files`. */
function fileUnit(count: number): string {
  return count === 1 ? t('upload.counts.file') : t('upload.counts.files');
}

/** `upload` or `uploads`. */
function uploadUnit(count: number): string {
  return count === 1 ? t('upload.counts.upload') : t('upload.counts.uploads');
}

const styles = StyleSheet.create({
  root: { flexShrink: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingTop: theme.space[3],
    paddingBottom: theme.space[2],
    gap: theme.space[2],
  },
  title: { flex: 1 },
  skippedRow: {
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingBottom: theme.space[2],
  },
  aggregate: {
    paddingHorizontal: theme.layout.mobile.screenGutter,
  },
  emptySlot: {
    flexGrow: 1,
    minHeight: theme.space[12],
  },
  list: {
    flexGrow: 0,
    flexShrink: 1,
  },
  listContent: {
    paddingVertical: theme.space[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[2],
    gap: theme.space[2],
  },
  rowBody: { flex: 1, gap: theme.space[1] },
  metaRow: { flexDirection: 'row', alignItems: 'center' },
  stage: { flexShrink: 1 },
  rowBar: { marginTop: theme.space[1] },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingTop: theme.space[2],
    paddingBottom: theme.space[3],
  },
  footerAction: { alignItems: 'flex-end' },
});

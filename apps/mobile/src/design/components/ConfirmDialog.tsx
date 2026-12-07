import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';
import { Button } from './Button';

/**
 * The one modal surface the design system allows (`DESIGN_SYSTEM` §7.11): title, one line of
 * data, actions right-aligned with the safe action on the left.
 *
 * `DialogFrame` is exported because the playlist name dialog needs the same card with a field
 * instead of a confirm; the confirm itself is shared by every screen that has to confirm a
 * destructive action (`DESIGN.md` §6.4), which is why it lives here and not beside a playlist.
 *
 * Both are controlled: the screen owns visibility, so a parent re-render cannot close a dialog
 * the user is reading, and a failed action can leave it open with what was typed.
 */

export type DialogFrameProps = {
  visible: boolean;
  title: string;
  busy?: boolean;
  onCancel: () => void;
  children: ReactNode;
  testID?: string;
};

export function DialogFrame({
  visible,
  title,
  busy = false,
  onCancel,
  children,
  testID,
}: DialogFrameProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
      statusBarTranslucent
    >
      <View style={styles.root} testID={testID}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={styles.scrim}
          onPress={busy ? undefined : onCancel}
        />
        <View style={styles.card}>
          <BerryText variant="titleMd" numberOfLines={2}>
            {title}
          </BerryText>
          {children}
        </View>
      </View>
    </Modal>
  );
}

export type ConfirmDialogProps = {
  visible: boolean;
  title: string;
  /**
   * One line that names the consequence (`DESIGN.md` §6.4). For an action with a fixed cost —
   * signing out — that line is the cost, never a restatement of the title.
   */
  body: string;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
  cancelLabel?: string;
  confirmLabel?: string;
  /** The card, for the caller's test. */
  testID?: string;
  /** The destructive action, for the caller's test. */
  confirmTestID?: string;
};

export function ConfirmDialog({
  visible,
  title,
  body,
  onCancel,
  onConfirm,
  busy = false,
  cancelLabel = 'Keep',
  confirmLabel = 'Delete',
  testID = 'confirm-dialog',
  confirmTestID = 'confirm-action',
}: ConfirmDialogProps) {
  return (
    <DialogFrame visible={visible} title={title} busy={busy} onCancel={onCancel} testID={testID}>
      <BerryText variant="bodyMd" tone="secondary" style={styles.bodyText}>
        {body}
      </BerryText>
      <View style={styles.actions}>
        <Button label={cancelLabel} variant="ghost" size="md" onPress={onCancel} disabled={busy} />
        <Button
          label={confirmLabel}
          variant="destructive"
          size="md"
          busy={busy}
          onPress={onConfirm}
          testID={confirmTestID}
        />
      </View>
    </DialogFrame>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: theme.color.scrim.modal,
  },
  card: {
    width: '100%',
    // `DESIGN_SYSTEM` §7.11: a modal is 560 wide at most; on a phone the gutters decide.
    maxWidth: theme.layout.desktop.modalMaxWidth,
    marginHorizontal: theme.space[4],
    padding: theme.space[6],
    gap: theme.space[4],
    borderRadius: theme.radius.lg,
    borderWidth: theme.borderWidth.hairline,
    borderColor: theme.color.border.subtle,
    backgroundColor: theme.color.surface.overlay,
  },
  bodyText: { marginTop: theme.space[2] },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.space[2],
  },
});
